import "server-only";

import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { env } from "@/lib/env";
import { AiError, type AiErrorKind } from "./errors";

export type CodexStatus = { protocol: number; runtimeVersion: string; connected: boolean; connectionId: string | null; email?: string | null; plan?: string | null };
export type CodexLogin = { loginId: string; verificationUrl: string; userCode: string; expiresAt: number };
export type CodexModels = { models: { id: string; name: string; isDefault: boolean; efforts: string[]; defaultEffort?: string }[] };
export type CodexLimits = { windows: { usedPercent: number; resetsAt: number; minutes: number | null }[] };
const KINDS = new Set<AiErrorKind>(["auth", "model", "rate-limited", "busy", "timeout", "too-long", "cancelled", "config", "invalid-output", "cut-off", "provider", "unreachable"]);
const SAFE_MESSAGES: Partial<Record<AiErrorKind, string>> = {
  auth: "Connect or reconnect Codex in Settings → AI provider.",
  config: "Codex worker configuration is invalid. Check the worker setup and runtime version.",
  model: "This model is unavailable to your Codex account. Choose another model.",
};

export async function codexRequest<T>(operation: string, input: object = {}, signal?: AbortSignal): Promise<T> {
  const address = env.DOSSIER_CODEX_WORKER_URL;
  const secret = env.DOSSIER_CODEX_WORKER_SECRET_FILE
    ? (await readFile(env.DOSSIER_CODEX_WORKER_SECRET_FILE, "utf8")).trim()
    : env.DOSSIER_CODEX_WORKER_SECRET;
  if (!address || !secret || secret.length < 32) throw AiError.config("Configure the isolated Codex worker before connecting your account.");
  const url = new URL(address);
  if (url.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]", "codex-worker"].includes(url.hostname) || url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw AiError.config("The Codex worker must use loopback HTTP or the private codex-worker Compose service.");
  }
  if (!/^(status|health|models|limits|complete|cancel|logout|login\/(start|poll|cancel))$/.test(operation)) throw AiError.config("Unknown Codex worker operation.");
  let response: Response;
  try {
    response = await fetch(new URL(`/v1/${operation}`, url), {
      method: "POST", headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" },
      body: JSON.stringify(input), redirect: "error", cache: "no-store",
      signal: signal ?? AbortSignal.timeout(20000),
    });
  } catch {
    if (signal?.aborted) throw signal.reason;
    throw AiError.of("unreachable");
  }
  const reader = response.body?.getReader();
  if (!reader) throw AiError.of("provider");
  const chunks: Uint8Array[] = []; let size = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > 2 * 1024 * 1024) { await reader.cancel(); throw AiError.of("cut-off"); }
    chunks.push(value);
  }
  let result: T & { error?: { kind?: AiErrorKind } };
  try { result = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { throw AiError.of("provider"); }
  if (!response.ok || result.error) {
    const kind = result.error?.kind && KINDS.has(result.error.kind) ? result.error.kind : "provider";
    const message = SAFE_MESSAGES[kind];
    // Never surface even a worker's raw error text: it crosses a trust boundary.
    if (message) throw new AiError(kind, message);
    throw AiError.of(kind as Exclude<AiErrorKind, "model" | "config">);
  }
  return result;
}

export async function codexStatus(): Promise<CodexStatus> {
  const status = await codexRequest<CodexStatus>("status");
  if (status.protocol !== 1 || status.runtimeVersion !== "0.162.1") throw AiError.config("The Codex worker version does not match this Dossier installation.");
  return status;
}
export const codexRequestId = () => randomUUID();
