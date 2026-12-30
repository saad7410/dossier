import http from 'node:http';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { Runtime } from './runtime.mjs';
import { Controller } from './controller.mjs';
import { authorize, only, text, MAX_BODY, MAX_OUTPUT, PROTOCOL, safeError, WorkerError } from './protocol.mjs';

export function createServer(controller, secret) {
  if (typeof secret !== 'string' || secret.length < 32) throw new Error('A worker secret of at least 32 characters is required.');
  return http.createServer({ maxHeaderSize: 8192, requestTimeout: 15000 }, async (request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Content-Type', 'application/json');
    if (!authorize(request.headers.authorization, secret) || request.headers.origin) {
      response.writeHead(403); response.end('{"error":{"kind":"auth","message":"Forbidden."}}'); return;
    }
    const abort = new AbortController();
    response.on('close', () => { if (!response.writableEnded) abort.abort(); });
    try {
      if (request.method !== 'POST' || !request.url?.startsWith('/v1/')) throw new WorkerError('config', 'Unknown worker operation.');
      const chunks = []; let size = 0;
      for await (const chunk of request) {
        size += chunk.length;
        if (size > MAX_BODY) throw new WorkerError('config', 'Worker request is too large.');
        chunks.push(chunk);
      }
      let input;
      try { input = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new WorkerError('config', 'Invalid worker request.'); }
      let result;
      switch (request.url) {
        case '/v1/health': only(input, []); result = { protocol: PROTOCOL }; break;
        case '/v1/status': only(input, []); result = await controller.status(); break;
        case '/v1/login/start': only(input, ['owner']); result = await controller.startLogin(text(input.owner, 100)); break;
        case '/v1/login/poll': only(input, ['owner', 'loginId']); result = await controller.pollLogin(text(input.owner, 100), text(input.loginId, 100)); break;
        case '/v1/login/cancel': only(input, ['owner', 'loginId']); result = await controller.cancelLogin(text(input.owner, 100), text(input.loginId, 100)); break;
        case '/v1/logout': only(input, []); result = await controller.logout(); break;
        case '/v1/models': only(input, []); result = await controller.models(); break;
        case '/v1/limits': only(input, []); result = await controller.limits(); break;
        case '/v1/complete': result = await controller.complete(input, abort.signal); break;
        case '/v1/cancel': only(input, ['requestId']); result = controller.cancel(text(input.requestId, 100)); break;
        default: throw new WorkerError('config', 'Unknown worker operation.');
      }
      const body = JSON.stringify(result);
      if (Buffer.byteLength(body) > MAX_OUTPUT) throw new WorkerError('cut-off', 'Codex response was too large.');
      response.end(body);
    } catch (error) {
      if (!response.destroyed) { response.writeHead(400); response.end(JSON.stringify({ error: safeError(error) })); }
    }
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const home = process.env.DOSSIER_CODEX_HOME;
  const scratch = process.env.DOSSIER_CODEX_SCRATCH;
  if (!home || !scratch || !path.isAbsolute(home) || !path.isAbsolute(scratch)) throw new Error('Set absolute DOSSIER_CODEX_HOME and DOSSIER_CODEX_SCRATCH paths.');
  const inside = (parent, child) => { const relative = path.relative(parent, child); return relative === '' || (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative)); };
  if (inside(home, scratch) || inside(scratch, home) || path.parse(home).root === path.resolve(home) || path.parse(scratch).root === path.resolve(scratch)) {
    throw new Error('Credential and scratch directories must be separate dedicated directories, not filesystem roots or ancestors of one another.');
  }
  const secret = process.env.DOSSIER_CODEX_WORKER_SECRET_FILE
    ? (await readFile(process.env.DOSSIER_CODEX_WORKER_SECRET_FILE, 'utf8')).trim()
    : process.env.DOSSIER_CODEX_WORKER_SECRET;
  const runtime = new Runtime({ home, scratch });
  const controller = new Controller(runtime);
  const server = createServer(controller, secret);
  server.listen(Number(process.env.DOSSIER_CODEX_PORT ?? 4080), process.env.DOSSIER_CODEX_BIND ?? '127.0.0.1');
  const stop = () => { runtime.close(); server.close(); setTimeout(() => process.exit(0), 1000).unref(); };
  process.on('SIGTERM', stop); process.on('SIGINT', stop);
}
