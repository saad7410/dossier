import { z } from "zod";
import type { AIProvider } from "./provider";
import { currentAiExecution } from "./execution-context";

export const provenanceSchema = z.object({
  provider: z.string().max(30), model: z.string().max(200), promptVersion: z.string().max(100),
  executionId: z.string().max(100), generatedAt: z.iso.datetime(), runtimeVersion: z.string().max(50).optional(),
});
export type AiProvenance = z.infer<typeof provenanceSchema>;
export function taskProvenance(provider: AIProvider, promptVersion: string): { provenance?: AiProvenance } {
  if (provider.kind === "MOCK") return {};
  const execution = currentAiExecution();
  const provenance: AiProvenance = {
    provider: provider.kind, model: provider.model ?? "", promptVersion,
    executionId: execution?.id ?? "direct", generatedAt: new Date().toISOString(),
    ...(provider.kind === "CODEX" ? { runtimeVersion: "0.162.1" } : {}),
  };
  execution?.provenance.push(provenance);
  return { provenance };
}
export function executionProvenance() { return currentAiExecution()?.provenance ?? []; }
