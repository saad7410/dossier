import { describe, it, expect } from "vitest";
import { taskProvenance, executionProvenance, provenanceSchema } from "./provenance";
import { withAiExecution, withAiCleanup } from "./execution-context";
import type { AIProvider } from "./provider";
describe("generation provenance", () => {
  it("records provider and runtime separately from the existing prompt version", async () => {
    await withAiExecution(async () => {
      const { provenance } = taskProvenance({ kind: "CODEX", model: "model" } as AIProvider, "write-cover-letter@4");
      expect(provenanceSchema.parse(provenance)).toMatchObject({ provider: "CODEX", model: "model", promptVersion: "write-cover-letter@4", runtimeVersion: "0.162.1" });
      expect(executionProvenance()).toEqual([provenance]);
      expect(provenance).not.toHaveProperty("connectionId");
      await withAiCleanup(async () => { expect(executionProvenance()).toEqual([]); });
      expect(executionProvenance()).toEqual([provenance]);
    });
    expect(executionProvenance()).toEqual([]);
  });
  it("does not invent runtime provenance for other providers or fixture output", () => {
    expect(taskProvenance({ kind: "MOCK" } as AIProvider, "test@1")).toEqual({});
    const { provenance } = taskProvenance({ kind: "OPENAI", model: "model" } as AIProvider, "test@1");
    expect(provenance).toMatchObject({ provider: "OPENAI", executionId: "direct" });
    expect(provenance).not.toHaveProperty("runtimeVersion");
  });
});
