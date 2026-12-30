"use client";

import { useEffect, useState } from "react";
import { activateCodex, cancelCodexLogin, disconnectCodex, pollCodexLogin, readCodexLimits, readCodexModels, readCodexStatus, startCodexLogin } from "./codex-actions";

type Status = { connected: boolean; active: boolean; email?: string | null; plan?: string | null };
type Login = { loginId: string; verificationUrl: string; userCode: string; expiresAt: number };
export function CodexAccount({ onChanged }: { onChanged: () => void }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [login, setLogin] = useState<Login | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [models, setModels] = useState<string[]>([]);
  const [model, setModel] = useState("");
  const [windows, setWindows] = useState<{ usedPercent: number; resetsAt: number }[]>([]);
  const refresh = async () => {
    const result = await readCodexStatus({});
    if (!result.ok) { setMessage(result.error); return; }
    setStatus(result.data);
    if (result.data.connected) {
      const catalog = await readCodexModels({});
      if (catalog.ok) { setModels(catalog.data.models.map(entry => entry.id)); setModel(previous => previous || catalog.data.models.find(entry => entry.isDefault)?.id || catalog.data.models[0]?.id || ""); }
      else setMessage(catalog.error);
      const limits = await readCodexLimits({});
      if (limits.ok) setWindows(limits.data.windows);
    }
  };
  useEffect(() => { const timer = setTimeout(() => { void refresh(); }, 0); return () => clearTimeout(timer); }, []);
  useEffect(() => {
    if (!login) return;
    let stopped = false;
    const timer = setInterval(() => {
      void pollCodexLogin({ loginId: login.loginId }).then(result => {
        if (stopped) return;
        if (!result.ok) { setMessage(result.error); setLogin(null); }
        else if (result.data.status !== "pending") {
          setLogin(null);
          setMessage(result.data.status === "connected" ? "Connected. Choose a model and activate Codex." : "Login did not finish. Connect again.");
          void refresh();
        }
      }).catch(() => { if (!stopped) { setMessage("Login status could not be read. Reload Settings to check the connection."); setLogin(null); } });
    }, 2500);
    return () => { stopped = true; clearInterval(timer); };
  }, [login]);
  const start = async () => {
    setBusy(true); setMessage("");
    try { const result = await startCodexLogin({}); if (result.ok) setLogin(result.data); else setMessage(result.error); }
    catch { setMessage("Couldn't start login. Check your connection and try again."); }
    finally { setBusy(false); }
  };
  return <section aria-label="Codex account" className="space-y-4 rounded-card border border-line-card p-5">
    <p>{status?.connected ? `Connected to ${status.email ?? "ChatGPT"}${status.plan ? ` (${status.plan})` : ""}. ${status.active ? "Codex is activated." : "Activation required."}` : "Connect your ChatGPT account to use its Codex access."}</p>
    <p className="text-meta text-muted">OpenAI receives the text needed for each task. Your account’s Codex limits apply. This connection belongs to Dossier and is separate from your desktop Codex login.</p>
    {login && <div className="space-y-2">
      <p>Open <a href={login.verificationUrl} target="_blank" rel="noopener noreferrer" className="underline">OpenAI device login</a> and enter <strong>{login.userCode}</strong>.</p>
      <p>Keep this page open. The request expires at {new Date(login.expiresAt).toLocaleTimeString()}.</p>
      <button type="button" onClick={async () => { const result = await cancelCodexLogin({ loginId: login.loginId }); if (!result.ok) setMessage(result.error); setLogin(null); }}>Cancel login</button>
    </div>}
    {!status?.connected && !login && <button type="button" disabled={busy} onClick={start} className="rounded border px-3 py-2">Connect with ChatGPT</button>}
    {status?.connected && <>
      {!status.active && <div className="space-y-3">
        <label className="block">Codex model <select className="ml-2 rounded border p-2" value={model} onChange={event => setModel(event.target.value)}>{models.map(id => <option key={id}>{id}</option>)}</select></label>
        <p>Activating Codex makes it your main provider, including for your enabled daily job agent and Gmail classification schedules. A separate scoring provider stays in effect. These tasks consume your Codex allowance.</p>
        <button type="button" disabled={busy || !model} className="rounded border px-3 py-2" onClick={async () => {
          setBusy(true);
          try { const result = await activateCodex({ confirm: true, model }); if (result.ok) { onChanged(); await refresh(); } else setMessage(result.error); }
          finally { setBusy(false); }
        }}>Activate Codex for Dossier</button>
      </div>}
      <button type="button" disabled={busy} className="rounded border px-3 py-2" onClick={async () => {
        setBusy(true);
        try { const result = await disconnectCodex({}); if (result.ok) { setWindows([]); onChanged(); await refresh(); } else setMessage(result.error); }
        finally { setBusy(false); }
      }}>Disconnect Codex</button>
      {windows.length > 0 && <p className="text-meta">Account-wide usage: {windows.map(window => `${Math.round(window.usedPercent)}% used, resets ${new Date(window.resetsAt * 1000).toLocaleString()}`).join("; ")}.</p>}
    </>}
    {message && <p role="status">{message}</p>}
  </section>;
}
