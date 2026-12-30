import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { EventEmitter, once } from 'node:events';
import { mkdir, chmod, writeFile, readFile } from 'node:fs/promises';
import path from 'node:path';
import { LOCKED_CONFIG, MAX_OUTPUT, VERSION, WorkerError, classifyFailure } from './protocol.mjs';

export class Runtime extends EventEmitter {
  pending = new Map(); sequence = 0; child = null; starting = null; buffer = ''; closed = false;
  constructor({ home, scratch, executable, args = [] }) {
    super(); this.home = home; this.scratch = scratch; this.executable = executable; this.args = args;
  }
  async start() {
    if (this.starting) return this.starting;
    if (this.child) return;
    if (Date.now() < (this.restartAfter ?? 0)) throw new WorkerError('busy', 'Codex is restarting. Try again shortly.');
    this.starting = this.initialize().finally(() => { this.starting = null; });
    return this.starting;
  }
  async initialize() {
    if (this.closed) throw new WorkerError('unreachable', 'Codex worker is shutting down.');
    await mkdir(this.home, { recursive: true, mode: 0o700 });
    await chmod(this.home, 0o700);
    await mkdir(this.scratch, { recursive: true, mode: 0o700 });
    await chmod(this.scratch, 0o700);
    // Dedicated home only: user and repository configuration is never imported.
    const configPath = path.join(this.home, 'config.toml');
    const config = { ...LOCKED_CONFIG, log_dir: path.join(this.scratch, 'logs'), sqlite_home: path.join(this.scratch, 'state') };
    const lines = Object.entries(config).map(([key, value]) => `${key} = ${toml(value)}`);
    await writeFile(configPath, `${lines.join('\n')}\n`, { mode: 0o600 });
    let command = this.executable;
    let args = this.args;
    if (!command) {
      const require = createRequire(import.meta.url);
      const pkg = require('@openai/codex/package.json');
      if (pkg.version !== VERSION) throw new WorkerError('config', `Codex ${VERSION} is required. Rebuild the worker.`);
      const triple = {
        'win32-x64': 'x86_64-pc-windows-msvc', 'win32-arm64': 'aarch64-pc-windows-msvc',
        'linux-x64': 'x86_64-unknown-linux-musl', 'linux-arm64': 'aarch64-unknown-linux-musl',
        'darwin-x64': 'x86_64-apple-darwin', 'darwin-arm64': 'aarch64-apple-darwin',
      }[`${process.platform}-${process.arch}`];
      if (!triple) throw new WorkerError('config', 'Unsupported Codex worker platform.');
      const platformPackage = `@openai/codex-${process.platform}-${process.arch}`;
      command = path.join(path.dirname(require.resolve(`${platformPackage}/package.json`)), 'vendor', triple, 'bin', process.platform === 'win32' ? 'codex.exe' : 'codex');
      args = [];
    }
    const childEnv = {
      PATH: process.env.PATH ?? '', SystemRoot: process.env.SystemRoot ?? '',
      HOME: this.home, USERPROFILE: this.home, CODEX_HOME: this.home,
      TMPDIR: this.scratch, TEMP: this.scratch, TMP: this.scratch,
      ...(process.env.CODEX_CA_CERTIFICATE ? { CODEX_CA_CERTIFICATE: process.env.CODEX_CA_CERTIFICATE } : {}),
    };
    const child = spawn(command, [...args, 'app-server', '--listen', 'stdio://'], {
      cwd: this.scratch, env: childEnv, shell: false, windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.child = child;
    this.buffer = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => this.receive(chunk));
    // Discard runtime stderr: it can contain prompts or credential diagnostics.
    child.stderr.on('data', () => {});
    child.on('error', () => this.stop());
    child.on('exit', () => { if (this.child === child) this.stop(); });
    try {
      await this.rpc('initialize', { clientInfo: { name: 'dossier', title: 'Dossier', version: '1.17.0' } });
      this.send({ method: 'initialized' });
      const effective = await this.rpc('config/read', { includeLayers: false });
      const config = effective.config ?? {};
      if (config.forced_login_method !== 'chatgpt' || config.web_search !== 'disabled' || config.features?.shell_tool !== false ||
        config.agents?.enabled !== false || config.apps?._default?.enabled !== false ||
        Object.keys(config.mcp_servers ?? {}).length || Object.keys(config.plugins ?? {}).length ||
        Object.values(config.hooks ?? {}).some(entries => !Array.isArray(entries) || entries.length > 0)) {
        throw new WorkerError('config', 'The Codex runtime did not enforce the required security configuration.');
      }
      const skills = await this.rpc('skills/list', { cwds: [this.scratch], forceReload: true });
      if ((skills.data ?? []).some(entry => entry.errors?.length)) throw new WorkerError('config', 'Codex skill discovery could not be verified.');
      for (const entry of skills.data ?? []) for (const skill of entry.skills ?? []) {
        if (skill.enabled) {
          if (!path.isAbsolute(skill.path)) throw new WorkerError('config', 'Codex returned an invalid skill path.');
          await this.rpc('skills/config/write', { path: skill.path, enabled: false });
        }
      }
      const disabled = await this.rpc('skills/list', { cwds: [this.scratch], forceReload: true });
      if ((disabled.data ?? []).some(entry => entry.errors?.length || (entry.skills ?? []).some(skill => skill.enabled))) {
        throw new WorkerError('config', 'Codex skills could not be disabled.');
      }
      await this.protectCredentials();
    } catch (error) { this.stop(); throw error; }
  }
  async protectCredentials() {
    try { await chmod(path.join(this.home, 'auth.json'), 0o600); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  send(message) {
    if (!this.child?.stdin.writable) throw new WorkerError('unreachable', 'Codex worker is unavailable.');
    this.child.stdin.write(`${JSON.stringify(message)}\n`);
  }
  rpc(method, params = {}, timeout = 15000) {
    return new Promise((resolve, reject) => {
      const id = ++this.sequence;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new WorkerError('timeout', 'Codex did not respond in time.'));
      }, timeout);
      this.pending.set(id, { resolve, reject, timer });
      try { this.send({ id, method, params }); } catch (error) { clearTimeout(timer); this.pending.delete(id); reject(error); }
    });
  }
  receive(chunk) {
    this.buffer += chunk;
    if (Buffer.byteLength(this.buffer) > MAX_OUTPUT) return this.stop();
    let newline;
    while ((newline = this.buffer.indexOf('\n')) !== -1) {
      const line = this.buffer.slice(0, newline); this.buffer = this.buffer.slice(newline + 1);
      if (!line.trim()) continue;
      let message;
      try { message = JSON.parse(line); } catch { this.stop(); return; }
      if (message.method && message.id !== undefined) {
        // No tools, permission requests, external auth refresh, or other host actions.
        this.send({ id: message.id, error: { code: -32601, message: 'Host actions are disabled.' } });
        this.emit('unsafe');
      } else if (message.id !== undefined) {
        const pending = this.pending.get(message.id);
        if (!pending) continue;
        clearTimeout(pending.timer); this.pending.delete(message.id);
        if (message.error) pending.reject(classifyFailure(message.error)); else pending.resolve(message.result);
      } else if (message.method) {
        this.emit('notification', message);
      }
    }
  }
  stop() {
    const child = this.child; this.child = null;
    if (!child && !this.pending.size) return;
    this.restartAfter = Date.now() + 1000;
    if (child) {
      child.kill();
      const kill = setTimeout(() => { if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL'); }, 1000);
      kill.unref(); child.once('close', () => clearTimeout(kill));
    }
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer); pending.reject(new WorkerError('unreachable', 'Codex was interrupted. Retry explicitly.'));
    }
    this.pending.clear(); this.emit('stopped');
  }
  async close() {
    this.closed = true;
    const child = this.child;
    const closed = child ? once(child, 'close').catch(() => {}) : Promise.resolve();
    this.stop();
    await closed;
  }
}

function toml(value) {
  if (Array.isArray(value)) return `[${value.map(toml).join(', ')}]`;
  if (value && typeof value === 'object') return `{ ${Object.entries(value).map(([key, entry]) => `${JSON.stringify(key)} = ${toml(entry)}`).join(', ')} }`;
  return JSON.stringify(value);
}

export async function readConnection(home) {
  try { return (await readFile(path.join(home, 'connection-id'), 'utf8')).trim(); } catch (error) { if (error.code !== 'ENOENT') throw error; return null; }
}
