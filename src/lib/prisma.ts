import "server-only";

import type { PrismaClient } from "@/generated/prisma/client";
import { createPrismaClient } from "@/lib/database";
import { env } from "@/lib/env";
import { assertAiExecution, currentAiExecution } from "@/lib/ai/execution-context";

// Reuse one client across hot reloads in development instead of opening a new
// connection pool on every change.
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

function client(): PrismaClient {
  globalForPrisma.prisma ??= createPrismaClient(env.DATABASE_URL);
  return globalForPrisma.prisma;
}

/**
 * The shared database client. It's created on first use rather than on
 * import, so `next build`, which imports every page, works without the
 * secrets that reading `env` requires.
 */
export const prisma: PrismaClient = new Proxy({} as PrismaClient, {
  get(_, key) {
    const target = client();
    const value = Reflect.get(target, key, target);
    if (!currentAiExecution()) return typeof value === "function" ? value.bind(target) : value;
    // Every write under an AI execution checks cancellation before reaching Prisma.
    if (key === "$transaction" && typeof value === "function") {
      return (first: unknown, ...rest: unknown[]) => {
        assertAiExecution();
        if (typeof first !== "function") return value.call(target, first, ...rest);
        return value.call(target, async (tx: object) => {
          const guarded = new Proxy(tx, { get(client, name) { const member = Reflect.get(client, name); return guardDelegate(member, String(name)); } });
          const result = await first(guarded);
          assertAiExecution();
          return result;
        }, ...rest);
      };
    }
    if (typeof value === "object" && value !== null && !String(key).startsWith("$")) return guardDelegate(value, String(key));
    return typeof value === "function" ? value.bind(target) : value;
  },
});

const PROVENANCE_MODELS = new Set(["application", "document", "documentVersion", "chatMessage", "agentCandidate", "postingScore", "emailMessage", "job"]);
function guardDelegate(value: unknown, model: string): unknown {
  if (typeof value !== "object" || value === null) return value;
  return new Proxy(value, { get(delegate, operation) {
    const method = Reflect.get(delegate, operation);
    if (typeof method !== "function") return method;
    return (...args: unknown[]) => {
      if (/^(create|update|upsert|delete)/.test(String(operation))) assertAiExecution();
      const provenance = currentAiExecution()?.provenance;
      if (provenance?.length && PROVENANCE_MODELS.has(model) && /^(create|update|upsert)/.test(String(operation))) {
        const options = { ...(args[0] as Record<string, unknown>) };
        const attach = (data: unknown): unknown => {
          if (Array.isArray(data)) return data.map(attach);
          if (!data || typeof data !== "object") return data;
          return { generationMetadata: provenance, ...data };
        };
        for (const field of ["data", "create", "update"]) if (options[field]) options[field] = attach(options[field]);
        args[0] = options;
      }
      return method.apply(delegate, args);
    };
  } });
}
