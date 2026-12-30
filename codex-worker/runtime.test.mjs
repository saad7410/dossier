import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Runtime } from './runtime.mjs';

test('the pinned native runtime enforces locked configuration without account access', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'dossier-codex-contract-'));
  const runtime = new Runtime({ home: path.join(root, 'home'), scratch: path.join(root, 'scratch') });
  try {
    await Promise.all([runtime.start(), runtime.start()]);
    const account = await runtime.rpc('account/read', { refreshToken: false });
    assert.equal(account.account, null);
    const result = await runtime.rpc('config/read', { includeLayers: false });
    assert.equal(result.config.forced_login_method, 'chatgpt');
    assert.equal(result.config.features.shell_tool, false);
    assert.equal(result.config.web_search, 'disabled');
    assert.equal(result.config.agents.enabled, false);
    assert.equal(result.config.apps._default.enabled, false);
    const skills = await runtime.rpc('skills/list', { cwds: [runtime.scratch], forceReload: true });
    assert.ok(skills.data.every(entry => entry.skills.every(skill => !skill.enabled)));
    assert.equal(result.config.log_dir, path.join(root, 'scratch', 'logs'));
    assert.equal(result.config.sqlite_home, path.join(root, 'scratch', 'state'));
    assert.ok(!(await readdir(path.join(root, 'home'))).includes('auth.json'));
    // Generate contracts from the actual pinned executable, not copied documentation.
    const schemas = path.join(root, 'schemas');
    await promisify(execFile)(runtime.child.spawnfile, ['app-server', 'generate-json-schema', '--out', schemas], {
      windowsHide: true, env: { SystemRoot: process.env.SystemRoot ?? '', CODEX_HOME: path.join(root, 'home') },
    });
    for (const [name, fields] of [
      ['ThreadStartParams', ['ephemeral', 'baseInstructions', 'developerInstructions', 'sandbox', 'modelProvider']],
      ['TurnStartParams', ['input', 'outputSchema', 'effort']],
      ['ThreadInjectItemsParams', ['items', 'threadId']],
    ]) {
      const schema = JSON.parse(await readFile(path.join(schemas, 'v2', `${name}.json`), 'utf8'));
      for (const field of fields) assert.ok(schema.properties[field], `${name}.${field} must exist`);
    }
  } finally {
    await runtime.close();
    assert.ok(root.startsWith(path.join(tmpdir(), 'dossier-codex-contract-')));
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
