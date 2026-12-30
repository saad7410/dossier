import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { Runtime } from './runtime.mjs';
import { Controller } from './controller.mjs';

async function setup(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'dossier-codex-fixture-'));
  const runtime = new Runtime({ home: path.join(root, 'home'), scratch: path.join(root, 'scratch'), executable: process.execPath,
    args: [fileURLToPath(new URL('./fixtures/fake-app-server.mjs', import.meta.url))] });
  const controller = new Controller(runtime);
  t.after(async () => {
    await runtime.close();
    assert.ok(root.startsWith(path.join(tmpdir(), 'dossier-codex-fixture-')));
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  const login = await controller.startLogin('owner');
  for (let attempt = 0; attempt < 100; attempt++) {
    if ((await controller.pollLogin('owner', login.loginId)).status === 'connected') break;
    await delay(10);
  }
  assert.equal((await controller.status()).connected, true);
  return { controller, runtime };
}
const call = (controller, content = 'answer') => ({ requestId: Math.random().toString(), connectionId: controller.connectionId, model: 'fixture', system: 'Task', messages: [{ role: 'user', content }], timeoutMs: 1000 });

test('stdio lifecycle connects with managed login and generates structured output', async t => {
  const { controller } = await setup(t);
  await assert.rejects(controller.pollLogin('another-session', 'login'), error => error.kind === 'auth');
  const result = await controller.complete(call(controller));
  assert.equal(result.text, '{"answer":"OK"}');
  await controller.logout();
  assert.equal((await controller.status()).connected, false);
});
test('active cancellation interrupts the runtime and releases the slot', async t => {
  const { controller } = await setup(t);
  const abort = new AbortController();
  const pending = controller.complete(call(controller, 'hang'), abort.signal);
  const rejected = assert.rejects(pending, error => error.kind === 'cancelled');
  for (let attempt = 0; attempt < 100 && !controller.active?.turnId; attempt++) await delay(10);
  assert.ok(controller.active?.turnId);
  abort.abort(); await rejected;
  assert.equal(controller.requests.size, 0);
  assert.equal((await controller.complete(call(controller))).text, '{"answer":"OK"}');
});
test('runtime failure is terminal and does not replay a generation', async t => {
  const { controller } = await setup(t);
  await assert.rejects(controller.complete(call(controller, 'crash')), error => ['unreachable', 'cancelled'].includes(error.kind));
  assert.equal(controller.requests.size, 0);
});
test('tool requests are denied and terminate the unsafe runtime', async t => {
  const { controller, runtime } = await setup(t);
  await assert.rejects(controller.complete(call(controller, 'tool')), error => error.kind === 'provider');
  assert.equal(runtime.child, null);
});
test('generation timeout interrupts instead of returning partial output', async t => {
  const { controller } = await setup(t);
  await assert.rejects(controller.complete(call(controller, 'hang')), error => error.kind === 'timeout');
  assert.equal(controller.requests.size, 0);
});
test('concurrent tabs cannot start two managed login attempts', async t => {
  const { controller } = await setup(t);
  await controller.logout(); controller.loginAfter = 0;
  const first = controller.startLogin('first-tab');
  await assert.rejects(controller.startLogin('second-tab'), error => error.kind === 'busy');
  const login = await first;
  await controller.cancelLogin('first-tab', login.loginId);
});
test('late device-login completion cannot reconnect after disconnect', async t => {
  const { controller } = await setup(t);
  await controller.logout(); controller.loginAfter = 0;
  const login = await controller.startLogin('owner');
  await controller.cancelLogin('owner', login.loginId);
  await delay(150);
  assert.equal((await controller.status()).connected, false);
});
