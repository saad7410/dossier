import readline from 'node:readline';
import { LOCKED_CONFIG } from '../protocol.mjs';
let account = null;
const send = message => process.stdout.write(JSON.stringify(message) + '\n');
const notify = (method, params) => send({ method, params });
const lines = readline.createInterface({ input: process.stdin });
for await (const line of lines) {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) continue;
  let result = {};
  switch (method) {
    case 'initialize':
      if (process.env.DATABASE_URL || process.env.OPENAI_API_KEY || process.env.DOSSIER_SECRET || process.env.DOSSIER_CODEX_WORKER_SECRET) {
        send({ id, error: { message: 'Credential environment leaked' } }); continue;
      }
      break;
    case 'config/read': result = { config: LOCKED_CONFIG }; break;
    case 'account/read': result = { account }; break;
    case 'account/login/start':
      result = { type: 'chatgptDeviceCode', loginId: 'login', verificationUrl: 'https://auth.openai.com/codex/device', userCode: 'TEST-1234' };
      setTimeout(() => {
        account = { type: 'chatgpt', email: 'fixture@example.test', planType: 'plus' };
        notify('account/login/completed', { loginId: 'login', success: true });
      }, 60);
      break;
    case 'account/logout': account = null; break;
    case 'model/list': result = { data: [{ model: 'fixture', displayName: 'Fixture', supportedReasoningEfforts: [] }], nextCursor: null }; break;
    case 'thread/start': result = { thread: { id: 'thread', ephemeral: params.ephemeral, modelProvider: 'openai' }, instructionSources: [] }; break;
    case 'turn/start': {
      result = { turn: { id: 'turn', status: 'inProgress' } };
      const prompt = params.input[0].text;
      if (prompt === 'crash') { process.exit(1); }
      if (prompt === 'tool') {
        setTimeout(() => send({ id: 9999, method: 'item/commandExecution/requestApproval', params: { command: 'must never run' } }), 10);
      } else if (prompt !== 'hang') {
        setTimeout(() => {
          notify('item/completed', { threadId: 'thread', turnId: 'turn', item: { type: 'agentMessage', phase: 'final_answer', text: '{"answer":"OK"}' } });
          notify('turn/completed', { threadId: 'thread', turn: { id: 'turn', status: 'completed' } });
        }, 10);
      }
      break;
    }
    case 'turn/interrupt':
      setTimeout(() => notify('turn/completed', { threadId: params.threadId, turn: { id: params.turnId, status: 'interrupted' } }), 10);
      break;
  }
  send({ id, result });
}
