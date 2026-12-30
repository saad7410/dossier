"use server";

import { createHmac } from "node:crypto";
import { cookies } from "next/headers";
import { z } from "zod";
import { action, ActionError } from "@/lib/action";
import { SESSION_COOKIE } from "@/lib/auth/session";
import { env } from "@/lib/env";
import { codexRequest, codexStatus, type CodexLogin, type CodexLimits, type CodexModels } from "@/lib/ai/codex-client";
import { AiError } from "@/lib/ai/errors";
import { disconnectAi } from "@/lib/ai/execution-context";
import { loadSettings, saveSettings } from "@/lib/settings-data";

async function owner() {
  const session = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!session) throw new ActionError("Sign in again before connecting Codex.");
  return createHmac("sha256", env.DOSSIER_SECRET).update(`codex-login:${session}`).digest("hex");
}
async function safe<T>(work: () => Promise<T>) {
  try { return await work(); } catch (error) { if (error instanceof AiError) throw new ActionError(error.message); throw new ActionError("Codex is unavailable. Check the worker and try again."); }
}
export const readCodexStatus = action(z.object({}), async () => safe(async () => {
  const [status, settings] = await Promise.all([codexStatus(), loadSettings()]);
  return { ...status, active: status.connected && settings.provider === "CODEX" && Boolean(settings.model && status.connectionId) && status.connectionId === settings.codexActivatedFor };
}));
export const startCodexLogin = action(z.object({}), async () => safe(async () => codexRequest<CodexLogin>("login/start", { owner: await owner() })));
const login = z.object({ loginId: z.string().min(1).max(100) });
export const pollCodexLogin = action(login, async ({ loginId }) => safe(async () => codexRequest<{ status: string }>("login/poll", { owner: await owner(), loginId })));
export const cancelCodexLogin = action(login, async ({ loginId }) => safe(async () => codexRequest("login/cancel", { owner: await owner(), loginId })));
export const activateCodex = action(z.object({ confirm: z.literal(true), model: z.string().min(1).max(200) }), async ({ model }) => safe(async () => {
  const status = await codexStatus();
  if (!status.connected || !status.connectionId) throw new ActionError("Connect your ChatGPT account first.");
  const catalog = await codexRequest<CodexModels>("models");
  if (!catalog.models.some(entry => entry.id === model)) throw new ActionError("Choose a model offered by your Codex account.");
  await saveSettings({ provider: "CODEX", baseUrl: null, model, apiKeyEnc: null, scoringUnreachable: null, codexActivatedFor: status.connectionId });
  return { activated: true };
}));
export const disconnectCodex = action(z.object({}), async () => safe(async () => disconnectAi(async () => {
  await saveSettings({ codexActivatedFor: null });
  await codexRequest("logout");
  return { disconnected: true };
})));
export const readCodexLimits = action(z.object({}), async () => safe(() => codexRequest<CodexLimits>("limits")));
// Metadata is not a generation and does not consume a Codex generation slot.
export const readCodexModels = action(z.object({}), async () => safe(async () => {
  const result = await codexRequest<CodexModels>("models");
  return result;
}));
