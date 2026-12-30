import { describe, it, expect, vi, afterEach } from "vitest";
import { codexRequest, codexStatus } from "./codex-client";
const config = vi.hoisted(() => ({
  DOSSIER_CODEX_WORKER_URL: "http://127.0.0.1:4080", DOSSIER_CODEX_WORKER_SECRET: "s".repeat(32), DOSSIER_CODEX_WORKER_SECRET_FILE: undefined as string | undefined,
}));
vi.mock("@/lib/env", () => ({ env: config }));
afterEach(() => { config.DOSSIER_CODEX_WORKER_URL = "http://127.0.0.1:4080"; vi.unstubAllGlobals(); });
describe("private Codex worker client", () => {
  it("rejects public endpoints, credentials in URLs and arbitrary operations", async () => {
    const fetch = vi.fn(); vi.stubGlobal("fetch", fetch);
    for (const address of ["https://example.test", "http://localhost.evil.test", "http://user:pass@localhost", "http://localhost/redirect", "http://localhost?redirect=1"]) {
      config.DOSSIER_CODEX_WORKER_URL = address;
      await expect(codexRequest("status")).rejects.toThrow(/loopback HTTP/);
    }
    config.DOSSIER_CODEX_WORKER_URL = "http://127.0.0.1:4080";
    await expect(codexRequest("process/spawn")).rejects.toThrow("Unknown");
    expect(fetch).not.toHaveBeenCalled();
  });
  it("authenticates privately and refuses redirects", async () => {
    const fetch = vi.fn(async () => Response.json({ protocol: 1, runtimeVersion: "0.162.1", connected: false, connectionId: null }));
    vi.stubGlobal("fetch", fetch);
    await expect(codexStatus()).resolves.toMatchObject({ connected: false });
    expect(fetch).toHaveBeenCalledWith(expect.any(URL), expect.objectContaining({ redirect: "error", cache: "no-store", headers: expect.objectContaining({ authorization: `Bearer ${config.DOSSIER_CODEX_WORKER_SECRET}` }) }));
  });
  it("sanitizes a malicious worker error and rejects incompatible versions", async () => {
    vi.stubGlobal("fetch", async () => Response.json({ error: { kind: "auth", message: "secret-from-worker" } }, { status: 400 }));
    await expect(codexRequest("status")).rejects.toThrow("reconnect Codex");
    vi.stubGlobal("fetch", async () => Response.json({ protocol: 2, runtimeVersion: "different" }));
    await expect(codexStatus()).rejects.toThrow("version does not match");
  });
  it("does not accept an unbounded worker response", async () => {
    vi.stubGlobal("fetch", async () => new Response('"' + "x".repeat(2 * 1024 * 1024) + '"'));
    await expect(codexRequest("status")).rejects.toThrow("cut off");
  });
});
