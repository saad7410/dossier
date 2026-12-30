import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CodexAccount } from "./codex-account";
import { activateCodex, cancelCodexLogin, disconnectCodex, readCodexLimits, readCodexModels, readCodexStatus, startCodexLogin } from "./codex-actions";

vi.mock("./codex-actions", () => ({ activateCodex: vi.fn(), cancelCodexLogin: vi.fn(), disconnectCodex: vi.fn(), pollCodexLogin: vi.fn(), readCodexLimits: vi.fn(), readCodexModels: vi.fn(), readCodexStatus: vi.fn(), startCodexLogin: vi.fn() }));
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(readCodexStatus).mockResolvedValue({ ok: true, data: { protocol: 1, runtimeVersion: "0.162.1", connected: false, connectionId: null, active: false } });
  vi.mocked(readCodexModels).mockResolvedValue({ ok: true, data: { models: [{ id: "model", name: "Model", isDefault: true, efforts: [] }] } });
  vi.mocked(readCodexLimits).mockResolvedValue({ ok: true, data: { windows: [] } });
});
describe("Codex account Settings", () => {
  it("shows official device login and lets the owning session cancel it", async () => {
    const user = userEvent.setup();
    vi.mocked(startCodexLogin).mockResolvedValue({ ok: true, data: { loginId: "login", userCode: "CODE-1234", verificationUrl: "https://auth.openai.com/codex/device", expiresAt: Date.now() + 600000 } });
    vi.mocked(cancelCodexLogin).mockResolvedValue({ ok: true, data: {} });
    render(<CodexAccount onChanged={vi.fn()} />);
    await user.click(await screen.findByRole("button", { name: "Connect with ChatGPT" }));
    expect(await screen.findByText("CODE-1234")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "OpenAI device login" })).toHaveAttribute("href", "https://auth.openai.com/codex/device");
    await user.click(screen.getByRole("button", { name: "Cancel login" }));
    expect(cancelCodexLogin).toHaveBeenCalledWith({ loginId: "login" });
    expect(screen.queryByText("CODE-1234")).not.toBeInTheDocument();
  });
  it("requires explicit activation and discloses scheduled account usage", async () => {
    const user = userEvent.setup(); const changed = vi.fn();
    vi.mocked(readCodexStatus).mockResolvedValue({ ok: true, data: { protocol: 1, runtimeVersion: "0.162.1", connected: true, connectionId: "connection", email: "user@example.test", active: false } });
    vi.mocked(activateCodex).mockResolvedValue({ ok: true, data: { activated: true } });
    render(<CodexAccount onChanged={changed} />);
    expect(await screen.findByText(/enabled daily job agent and Gmail/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Activate Codex for Dossier" })).toBeEnabled());
    expect(activateCodex).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Activate Codex for Dossier" }));
    expect(activateCodex).toHaveBeenCalledWith({ confirm: true, model: "model" });
    expect(changed).toHaveBeenCalled();
  });
  it("keeps cleanup failure visible instead of claiming disconnection", async () => {
    const user = userEvent.setup(); const changed = vi.fn();
    vi.mocked(readCodexStatus).mockResolvedValue({ ok: true, data: { protocol: 1, runtimeVersion: "0.162.1", connected: true, connectionId: "connection", active: true } });
    vi.mocked(disconnectCodex).mockResolvedValue({ ok: false, error: "Worker unavailable; retry cleanup." });
    render(<CodexAccount onChanged={changed} />);
    await user.click(await screen.findByRole("button", { name: "Disconnect Codex" }));
    expect(await screen.findByRole("status")).toHaveTextContent("retry cleanup");
    expect(changed).not.toHaveBeenCalled();
  });
});
