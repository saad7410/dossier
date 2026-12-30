import { describe, it, expect, vi, afterEach } from "vitest";
import { isAiConfigured, loadAiSettingsView } from "./config";
import { getAiProvider } from "./index";
import { withAiExecution } from "./execution-context";
import { codexStatus } from "./codex-client";
import { loadSettings } from "@/lib/settings-data";
vi.mock("@/lib/env", () => ({ env: {} }));
vi.mock("@/lib/settings-data", () => ({ loadSettings: vi.fn() }));
vi.mock("./codex-client", () => ({ codexStatus: vi.fn(), codexRequest: vi.fn() }));
afterEach(() => vi.resetAllMocks());
const selected = { provider: "CODEX", baseUrl: null, model: "model", apiKeyEnc: null, codexActivatedFor: "account" };
describe("Codex readiness and execution snapshots", () => {
  it("requires model, activation, and a live matching account", async () => {
    vi.mocked(loadSettings).mockResolvedValue(selected as Awaited<ReturnType<typeof loadSettings>>);
    vi.mocked(codexStatus).mockResolvedValue({ protocol: 1, runtimeVersion: "0.162.1", connected: true, connectionId: "account" });
    await expect(isAiConfigured()).resolves.toBe(true);
    await expect(loadAiSettingsView()).resolves.toMatchObject({ provider: "CODEX", keyState: "none", baseUrl: "" });
    vi.mocked(codexStatus).mockResolvedValue({ protocol: 1, runtimeVersion: "0.162.1", connected: true, connectionId: "other-account" });
    await expect(isAiConfigured()).resolves.toBe(false);
    vi.mocked(codexStatus).mockRejectedValue(new Error("offline"));
    await expect(isAiConfigured()).resolves.toBe(false);
    vi.mocked(loadSettings).mockResolvedValue({ ...selected, codexActivatedFor: null } as Awaited<ReturnType<typeof loadSettings>>);
    await expect(isAiConfigured()).resolves.toBe(false);
  });
  it("uses the same provider instance throughout an operation despite settings changes", async () => {
    vi.mocked(loadSettings).mockResolvedValue(selected as Awaited<ReturnType<typeof loadSettings>>);
    await withAiExecution(async () => {
      const first = await getAiProvider();
      expect(first.kind).toBe("CODEX");
      vi.mocked(loadSettings).mockResolvedValue({ ...selected, provider: "OPENAI", model: "changed" } as Awaited<ReturnType<typeof loadSettings>>);
      expect(await getAiProvider()).toBe(first);
    });
    expect((await getAiProvider()).kind).toBe("OPENAI");
  });
});
