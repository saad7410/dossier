import { timingSafeEqual } from 'node:crypto';

export const VERSION = '0.162.1';
export const PROTOCOL = 1;
export const MAX_BODY = 1024 * 1024;
export const MAX_OUTPUT = 2 * 1024 * 1024;
export class WorkerError extends Error {
  constructor(kind, message) { super(message); this.kind = kind; }
}
export function authorize(header, secret) {
  const actual = Buffer.from(header ?? '');
  const expected = Buffer.from(`Bearer ${secret}`);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
export function object(value) { return value !== null && typeof value === 'object' && !Array.isArray(value); }
export function only(value, keys) {
  if (!object(value) || Object.keys(value).some(key => !keys.includes(key))) throw new WorkerError('config', 'Invalid worker request.');
}
export function text(value, max = 100000) {
  if (typeof value !== 'string' || !value.length || value.length > max) throw new WorkerError('config', 'Invalid worker request.');
  return value;
}
export function completion(value) {
  only(value, ['requestId', 'connectionId', 'model', 'system', 'messages', 'schema', 'effort', 'timeoutMs']);
  text(value.requestId, 100); text(value.connectionId, 100); text(value.model, 200); text(value.system);
  if (!Array.isArray(value.messages) || !value.messages.length || value.messages.length > 100) throw new WorkerError('config', 'Invalid conversation.');
  for (const message of value.messages) {
    only(message, ['role', 'content']);
    if (!['user', 'assistant'].includes(message.role)) throw new WorkerError('config', 'Invalid conversation role.');
    text(message.content);
  }
  if (value.schema !== undefined && !object(value.schema)) throw new WorkerError('config', 'Invalid output schema.');
  if (value.effort !== undefined && !['low', 'medium', 'high'].includes(value.effort)) throw new WorkerError('config', 'Invalid reasoning effort.');
  if (!Number.isInteger(value.timeoutMs) || value.timeoutMs < 1000 || value.timeoutMs > 3600000) throw new WorkerError('config', 'Invalid timeout.');
  return value;
}

// Configuration is owned by this service, never supplied by a completion caller.
export const LOCKED_CONFIG = {
  forced_login_method: 'chatgpt', model_provider: 'openai',
  cli_auth_credentials_store: 'file',
  check_for_update_on_startup: false, web_search: 'disabled',
  approval_policy: 'never', sandbox_mode: 'read-only',
  project_doc_max_bytes: 0, project_doc_fallback_filenames: [],
  history: { persistence: 'none' },
  analytics: { enabled: false }, feedback: { enabled: false },
  agents: { enabled: false }, apps: { _default: { enabled: false } },
  mcp_servers: {}, plugins: {}, hooks: {},
  features: {
    shell_tool: false, shell_snapshot: false, apply_patch_freeform: false,
    multi_agent: false, apps: false, image_generation: false,
    hooks: false, goals: false, memories: false, remote_plugin: false,
    view_image_tool: false, request_permissions_tool: false,
    skill_mcp_dependency_install: false,
  },
};

export function safeError(error) {
  if (error instanceof WorkerError) return { kind: error.kind, message: error.message };
  return { kind: 'provider', message: 'Codex could not complete this request.' };
}

export function classifyFailure(error) {
  // Classification only; upstream messages are never forwarded or logged.
  const raw = JSON.stringify(error ?? {}).slice(0, 10000);
  if (/responseTooManyOutputTokens|output.*token.*limit|max.*output.*tokens|incomplete/i.test(raw)) return new WorkerError('cut-off', 'Codex output was incomplete. Try a shorter request.');
  if (/unauthoriz|authentication|token.expired|not.logged|401/i.test(raw)) return new WorkerError('auth', 'Reconnect Codex in Settings → AI provider.');
  if (/rate.limit|usage.limit|quota|429/i.test(raw)) return new WorkerError('rate-limited', 'Your Codex usage limit was reached. Check Settings for reset times.');
  if (/context|too.many.tokens|input.too.long/i.test(raw)) return new WorkerError('too-long', 'This input exceeds the Codex model context.');
  if (/model.*(not.found|unavailable|access)|entitlement/i.test(raw)) return new WorkerError('model', 'This Codex model is unavailable to your account. Choose another model.');
  return new WorkerError('provider', 'Codex could not complete this request.');
}
