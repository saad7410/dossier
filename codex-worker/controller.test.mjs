import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Controller } from './controller.mjs';

class FakeRuntime extends EventEmitter {
  home = ''; scratch = '/empty'; calls = []; running = 0; max = 0;
  async start() {}
  async rpc(method, params) {
    this.calls.push({ method, params });
    if (method === 'account/read') return { account: { type: 'chatgpt', email: 'test@example.test' } };
    if (method === 'model/list') return { data: [{ model: 'model', displayName: 'Model', supportedReasoningEfforts: [{ reasoningEffort: 'low' }], defaultReasoningEffort: 'low' }], nextCursor: null };
    if (method === 'thread/start') return { thread: { id: `thread-${this.calls.length}`, ephemeral: true, modelProvider: 'openai' }, instructionSources: [] };
    if (method === 'turn/start') {
      this.running++; this.max = Math.max(this.max, this.running);
      setTimeout(() => {
        this.running--;
        this.emit('notification', { method: 'item/completed', params: { threadId: params.threadId, item: { type: 'agentMessage', phase: 'commentary', text: 'Do not save this' } } });
        this.emit('notification', { method: 'item/completed', params: { threadId: params.threadId, item: { type: 'agentMessage', phase: 'final_answer', text: '{"answer":"OK"}' } } });
        this.emit('notification', { method: 'turn/completed', params: { threadId: params.threadId, turn: { id: 'turn', status: 'completed' } } });
      }, 20);
      return { turn: { id: 'turn' } };
    }
    return {};
  }
  stop() { this.emit('stopped'); }
}
const call = requestId => ({ requestId, connectionId: 'connection', model: 'model', system: 'Instructions',
  messages: [{ role: 'user', content: 'Context' }, { role: 'assistant', content: 'Understood' }, { role: 'user', content: 'Answer' }], timeoutMs: 5000 });
function setup() { const runtime = new FakeRuntime(); const controller = new Controller(runtime); controller.connectionId = 'connection'; return { runtime, controller }; }

test('all callers share one generation slot and only final output is returned', async () => {
  const { runtime, controller } = setup();
  const results = await Promise.all([controller.complete(call('1')), controller.complete(call('2'))]);
  assert.equal(runtime.max, 1);
  assert.equal(results[0].text, '{"answer":"OK"}');
  assert.equal(controller.requests.size, 0);
  assert.equal(controller.occupied, false);
  const thread = runtime.calls.find(call => call.method === 'thread/start').params;
  assert.equal(thread.ephemeral, true);
  assert.equal(thread.developerInstructions, 'Instructions');
  const history = runtime.calls.find(call => call.method === 'thread/inject_items').params.items;
  assert.deepEqual(history.map(item => item.role), ['user', 'assistant']);
});
test('cancelling a queued request does not release the active slot', async () => {
  const { runtime, controller } = setup();
  const first = controller.complete(call('1'));
  const abort = new AbortController();
  const second = controller.complete(call('2'), abort.signal);
  abort.abort();
  await assert.rejects(second, error => error.kind === 'cancelled');
  await first;
  assert.equal(runtime.max, 1);
});
test('connection replacement and unavailable model fail before generation', async () => {
  const { runtime, controller } = setup();
  await assert.rejects(controller.complete({ ...call('1'), connectionId: 'old' }), error => error.kind === 'auth');
  await assert.rejects(controller.complete({ ...call('2'), model: 'other' }), error => error.kind === 'model');
  assert.ok(!runtime.calls.some(call => call.method === 'turn/start'));
});
test('exhausted allowance stops admission without fallback or replay', async () => {
  const { runtime, controller } = setup(); controller.blockedUntil = Date.now() + 10000;
  await assert.rejects(controller.complete(call('1')), error => error.kind === 'rate-limited');
  assert.ok(!runtime.calls.some(call => call.method === 'turn/start'));
});
