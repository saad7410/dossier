import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from './server.mjs';
const secret = 'a'.repeat(32);

test('worker rejects unauthenticated, browser-origin and generic RPC requests', async t => {
  const server = createServer({}, secret);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (path, headers = {}, body = {}) => fetch(base + path, { method: 'POST', headers, body: JSON.stringify(body) });
  assert.equal((await post('/v1/health')).status, 403);
  const auth = { authorization: `Bearer ${secret}` };
  assert.equal((await post('/v1/health', { ...auth, origin: 'http://localhost:3000' })).status, 403);
  assert.equal((await post('/v1/health', auth)).status, 200);
  assert.equal((await post('/v1/process/spawn', auth)).status, 400);
  assert.equal((await post('/v1/health', auth, { method: 'thread/start' })).status, 400);
  const response = await post('/v1/health', auth);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('access-control-allow-origin'), null);
});
