import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { AiError } from "./errors";
import type { AIProvider } from "./provider";
import type { AiProvenance } from "./provenance";

type Execution = { id: string; controller: AbortController; provider?: Promise<AIProvider>; done: Promise<void>; generation: number; codexGeneration: number; provenance: AiProvenance[] };
const globalState = globalThis as unknown as { dossierAiExecutions?: {
  storage: AsyncLocalStorage<Execution>; active: Set<Execution>; generation: number; codexGeneration: number; replacement?: Promise<void>;
} };
const state = globalState.dossierAiExecutions ??= { storage: new AsyncLocalStorage<Execution>(), active: new Set(), generation: 0, codexGeneration: 0 };
state.codexGeneration ??= 0;
export const currentAiExecution = () => state.storage.getStore();
/** Failure cleanup stays within the replacement barrier, but may reset a cancelled job's claim. */
export function withAiCleanup<T>(work: () => Promise<T>): Promise<T> { return state.storage.exit(work); }
export function assertAiExecution(): void {
  const execution = currentAiExecution();
  if (execution && (execution.controller.signal.aborted || execution.generation !== state.generation)) throw AiError.of("cancelled");
}
export function assertCodexExecution(): void {
  assertAiExecution();
  const execution = currentAiExecution();
  if (execution && execution.codexGeneration !== state.codexGeneration) throw AiError.of("cancelled");
}

export async function withAiExecution<T>(work: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  if (currentAiExecution()) { assertAiExecution(); return work(); }
  while (state.replacement) await state.replacement;
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener("abort", abort, { once: true });
  if (signal?.aborted) abort();
  let finish!: () => void;
  const execution: Execution = { id: randomUUID(), controller, generation: state.generation, codexGeneration: state.codexGeneration, provenance: [], done: new Promise(resolve => { finish = resolve; }) };
  state.active.add(execution);
  try {
    return await state.storage.run(execution, async () => { assertAiExecution(); const result = await work(); assertAiExecution(); return result; });
  } finally { signal?.removeEventListener("abort", abort); state.active.delete(execution); finish(); }
}

/** Single-instance write barrier: no work from the previous data set can outlive replacement. */
export async function replaceAiData<T>(work: () => Promise<T>): Promise<T> {
  while (state.replacement) await state.replacement;
  let release!: () => void;
  state.replacement = new Promise(resolve => { release = resolve; });
  state.generation++;
  for (const execution of state.active) execution.controller.abort();
  try { await Promise.all([...state.active].map(execution => execution.done)); return await work(); }
  finally { state.replacement = undefined; release(); }
}

/** Pause new work, invalidate Codex calls, and drain Codex writers without cancelling other providers. */
export async function disconnectAi<T>(work: () => Promise<T>): Promise<T> {
  while (state.replacement) await state.replacement;
  let release!: () => void;
  state.replacement = new Promise(resolve => { release = resolve; });
  state.codexGeneration++;
  try {
    const affected: Execution[] = [];
    for (const execution of state.active) {
      const provider = await execution.provider?.catch(() => null);
      if (provider?.kind === "CODEX") { execution.controller.abort(); affected.push(execution); }
    }
    await Promise.all(affected.map(execution => execution.done));
    return await work();
  } finally { state.replacement = undefined; release(); }
}
