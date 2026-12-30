import { describe, it, expect, vi, afterEach } from "vitest";
import { CodexProvider } from "./providers/codex";
import { resolveAiConfig } from "./config";
import { providerCapabilities } from "./provider-options";
import { codexRequest, codexStatus } from "./codex-client";
import { z } from "zod";

vi.mock("./codex-client", () => ({ codexStatus: vi.fn(), codexRequest: vi.fn(), codexRequestId: () => "request" }));
vi.mock("@/lib/env", () => ({ env: {} }));
vi.mock("@/lib/prisma", () => ({ prisma: {} }));
afterEach(() => vi.resetAllMocks());
describe("Codex provider", () => {
  it("ignores API credentials and arbitrary endpoints", () => {
    const config = resolveAiConfig(null, { DOSSIER_AI_PROVIDER: "codex", DOSSIER_AI_KEY: "must-not-leak", DOSSIER_AI_URL: "https://evil.test", DOSSIER_AI_MODEL: "model" });
    expect(config).toMatchObject({ provider: "CODEX", apiKey: null, baseUrl: "", codexActivatedFor: null, timeoutMs: 300000 });
    expect(providerCapabilities("CODEX")).toMatchObject({ dataDestination: "hosted", authentication: "chatgpt", concurrency: 1, configurableEndpoint: false, outputTokenLimit: false });
  });
  it("requires activation and the exact connected account generation", async () => {
    const request = { task: "connection-check" as const, system: "Task", messages: [{ role: "user" as const, content: "Hello" }] };
    await expect(new CodexProvider("model", 1000, null).complete(request)).rejects.toThrow("activate");
    vi.mocked(codexStatus).mockResolvedValue({ protocol: 1, runtimeVersion: "0.162.1", connected: true, connectionId: "new" });
    await expect(new CodexProvider("model", 1000, "old").complete(request)).rejects.toThrow("connection changed");
    expect(codexRequest).not.toHaveBeenCalled();
  });
  it("preserves schema and conversation and returns validated JSON", async () => {
    vi.mocked(codexStatus).mockResolvedValue({ protocol: 1, runtimeVersion: "0.162.1", connected: true, connectionId: "account" });
    vi.mocked(codexRequest).mockResolvedValue({ text: '{"answer":"OK"}', cutOff: false });
    const messages = [{ role: "user" as const, content: "Question" }, { role: "assistant" as const, content: "Previous" }, { role: "user" as const, content: "Refine" }];
    const result = await new CodexProvider("model", 1000, "account").complete({ task: "connection-check", system: "Instructions", messages, schema: z.object({ answer: z.string(), serves: z.array(z.number()).nullable().optional() }), creativity: "FAITHFUL" });
    expect(result).toEqual({ answer: "OK" });
    expect(codexRequest).toHaveBeenCalledWith("complete", expect.objectContaining({ model: "model", system: "Instructions", messages, connectionId: "account", schema: expect.objectContaining({ type: "object", required: ["answer", "serves"], additionalProperties: false }) }), expect.any(AbortSignal));
    const body = vi.mocked(codexRequest).mock.calls[0][1]!;
    expect(body).not.toHaveProperty("temperature"); expect(body).not.toHaveProperty("apiKey");
  });
  it("never accepts a late answer after account replacement", async () => {
    vi.mocked(codexStatus).mockResolvedValueOnce({ protocol: 1, runtimeVersion: "0.162.1", connected: true, connectionId: "old" })
      .mockResolvedValue({ protocol: 1, runtimeVersion: "0.162.1", connected: true, connectionId: "new" });
    vi.mocked(codexRequest).mockResolvedValue({ text: "late", cutOff: false });
    await expect(new CodexProvider("model", 1000, "old").complete({ task: "connection-check", system: "Task", messages: [{ role: "user", content: "Hello" }] })).rejects.toThrow("connection changed");
  });
  it("discovers account models without activating or generating", async () => {
    vi.mocked(codexStatus).mockResolvedValue({ protocol: 1, runtimeVersion: "0.162.1", connected: true, connectionId: "account" });
    vi.mocked(codexRequest).mockResolvedValue({ models: [{ id: "model" }] });
    await expect(new CodexProvider(null, 1000, null).listModels()).resolves.toEqual(["model"]);
    expect(codexRequest).toHaveBeenCalledWith("models", {}, expect.any(AbortSignal));
    vi.mocked(codexStatus).mockResolvedValue({ protocol: 1, runtimeVersion: "0.162.1", connected: false, connectionId: null });
    await expect(new CodexProvider(null, 1000, null).listModels()).rejects.toThrow("Connect Codex");
  });
  it("rejects incomplete output instead of persisting partial answers", async () => {
    vi.mocked(codexStatus).mockResolvedValue({ protocol: 1, runtimeVersion: "0.162.1", connected: true, connectionId: "account" });
    vi.mocked(codexRequest).mockResolvedValue({ text: "partial", cutOff: true });
    await expect(new CodexProvider("model", 1000, "account").complete({ task: "connection-check", system: "Task", messages: [{ role: "user", content: "Hello" }] })).rejects.toThrow("expected shape");
  });
  it("propagates abort to the private worker cancellation operation", async () => {
    vi.mocked(codexStatus).mockResolvedValue({ protocol: 1, runtimeVersion: "0.162.1", connected: true, connectionId: "account" });
    let entered!: () => void;
    const started = new Promise<void>(resolve => { entered = resolve; });
    vi.mocked(codexRequest).mockImplementation(async (operation, _input, signal) => {
      if (operation === "cancel") return {};
      entered();
      return new Promise((_resolve, reject) => { signal!.addEventListener("abort", () => reject(signal!.reason), { once: true }); });
    });
    const abort = new AbortController();
    const result = new CodexProvider("model", 1000, "account").complete({ task: "connection-check", system: "Task", messages: [{ role: "user", content: "Hello" }], signal: abort.signal });
    const rejected = expect(result).rejects.toThrow("Cancelled");
    await started; abort.abort(); await rejected;
    expect(codexRequest).toHaveBeenCalledWith("cancel", { requestId: "request" });
  });
});
