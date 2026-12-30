import { describe, it, expect } from "vitest";
import { withAiExecution, replaceAiData, assertAiExecution, currentAiExecution, disconnectAi, assertCodexExecution } from "./execution-context";
import type { AIProvider } from "./provider";

describe("AI execution barrier", () => {
  it("cancels old writers and waits for them before replacing data", async () => {
    const events: string[] = [];
    let entered!: () => void;
    const started = new Promise<void>(resolve => { entered = resolve; });
    const work = withAiExecution(async () => {
      const signal = currentAiExecution()!.controller.signal;
      entered();
      await new Promise<void>(resolve => signal.addEventListener("abort", () => resolve(), { once: true }));
      expect(() => assertAiExecution()).toThrow("Cancelled");
      events.push("old stopped");
    });
    const rejected = expect(work).rejects.toThrow("Cancelled");
    await started;
    await replaceAiData(async () => { events.push("replaced"); });
    await rejected;
    expect(events).toEqual(["old stopped", "replaced"]);
  });
  it("new operations cannot enter during replacement", async () => {
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    let started!: () => void;
    const entered = new Promise<void>(resolve => { started = resolve; });
    const replacement = replaceAiData(async () => { started(); await held; });
    await entered;
    let ran = false;
    const next = withAiExecution(async () => { ran = true; });
    await Promise.resolve(); expect(ran).toBe(false);
    release(); await replacement; await next;
    expect(ran).toBe(true);
  });
  it("nested work retains its provider snapshot and execution identity", async () => {
    await withAiExecution(async () => {
      const outer = currentAiExecution();
      await withAiExecution(async () => { expect(currentAiExecution()).toBe(outer); });
    });
    expect(currentAiExecution()).toBeUndefined();
  });
  it("explicit cancellation rejects a result even when a task ignores its signal", async () => {
    const controller = new AbortController();
    await expect(withAiExecution(async () => { controller.abort(); return "late"; }, controller.signal)).rejects.toThrow("Cancelled");
  });
  it("disconnecting Codex preserves other providers but rejects late Codex calls", async () => {
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    let entered!: () => void;
    const started = new Promise<void>(resolve => { entered = resolve; });
    const otherProvider = withAiExecution(async () => {
      currentAiExecution()!.provider = Promise.resolve({ kind: "OPENAI" } as AIProvider);
      entered(); await held;
      assertAiExecution();
      expect(() => assertCodexExecution()).toThrow("Cancelled");
      return "preserved";
    });
    await started;
    await disconnectAi(async () => {});
    release();
    await expect(otherProvider).resolves.toBe("preserved");
  });
});
