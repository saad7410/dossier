import "server-only";
import { zodResponseFormat } from "openai/helpers/zod";
import { codexRequest, codexStatus, codexRequestId, type CodexModels } from "../codex-client";
import { AiError } from "../errors";
import { currentAiExecution, assertCodexExecution } from "../execution-context";
import { BaseProvider, type ChatCall, type ChatAnswer } from "../provider";

export class CodexProvider extends BaseProvider {
  readonly kind = "CODEX" as const;
  private connectionId?: string;
  constructor(model: string | null, timeoutMs: number, private readonly activatedFor: string | null) { super(model, timeoutMs); }
  protected acceptsTemperature() { return false; }
  private async connection() {
    if (!this.activatedFor) throw AiError.config("Connect and activate Codex in Settings → AI provider.");
    const status = await codexStatus();
    if (!status.connected || !status.connectionId || status.connectionId !== this.activatedFor || (this.connectionId && this.connectionId !== status.connectionId)) {
      throw new AiError("auth", "Your Codex connection changed. Reconnect and activate it in Settings → AI provider.");
    }
    this.connectionId = status.connectionId;
    return status.connectionId;
  }
  protected async chat(call: ChatCall): Promise<ChatAnswer> {
    assertCodexExecution();
    const connectionId = await this.connection();
    const requestId = codexRequestId();
    const execution = currentAiExecution();
    const signal = execution ? AbortSignal.any([call.signal, execution.controller.signal]) : call.signal;
    const cancel = () => { void codexRequest("cancel", { requestId }).catch(() => {}); };
    signal.addEventListener("abort", cancel, { once: true });
    try {
      signal.throwIfAborted();
      const result = await codexRequest<ChatAnswer>("complete", {
        requestId, connectionId, model: call.model, system: call.system, messages: call.messages,
        ...(call.json ? { schema: zodResponseFormat(call.json.schema, call.json.name).json_schema.schema } : {}),
        ...(call.effort ? { effort: call.effort } : {}), timeoutMs: this.timeoutMs,
      }, signal);
      signal.throwIfAborted();
      await this.connection();
      assertCodexExecution();
      if (typeof result.text !== "string" || result.cutOff !== false) throw AiError.of("invalid-output");
      return result;
    } finally { signal.removeEventListener("abort", cancel); }
  }
  protected async fetchModels(signal: AbortSignal) {
    const status = await codexStatus();
    if (!status.connected) throw new AiError("auth", "Connect Codex before choosing a model.");
    const result = await codexRequest<CodexModels>("models", {}, signal);
    return result.models.map(model => model.id);
  }
}
