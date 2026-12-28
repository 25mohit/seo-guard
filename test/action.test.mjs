import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdtemp, mkdir, writeFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { extractPage } from '../dist/index.js';

const runner = fileURLToPath(new URL('../action/run.mjs', import.meta.url));
test('action runner preserves check exit codes and rejects unsafe inputs', async () => {
  const root = await mkdtemp(join(tmpdir(), 'guard-action-'));
  const fixture = join(root, 'checkout');
  await mkdir(fixture);
  const production = 'https://example.com';
  const html = '<title>Home</title><meta name="description" content="Hello"><link rel="canonical" href="https://example.com/"><h1>Home</h1>';
  let response = { status: 200, body: html };
  const server = createServer((_, res) => {
    res.writeHead(response.status, { 'Content-Type': 'text/html' });
    res.end(response.body);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const preview = 'http://127.0.0.1:' + server.address().port;
  // Spaces and quotes remain literal filename characters, not shell tokens.
  const configName = 'config with spaces; echo unexpected.json';
  const baselineName = 'baseline.json';
  const config = { origin: production, paths: ['/'], timeoutMs: 2000 };
  const base = { version: 1, origin: production, capturedAt: '2026-12-27T00:00:00Z',
    pages: [extractPage(html, { origin: production, path: '/', status: 200 })] };
  await writeFile(join(fixture, configName), JSON.stringify(config));
  await writeFile(join(fixture, baselineName), JSON.stringify(base));
  await writeFile(join(root, 'outside.json'), JSON.stringify(base));

  const run = async (override = {}) => {
    const proc = spawn(process.execPath, [runner], {
      cwd: fixture,
      env: { ...process.env, GITHUB_ACTIONS: 'true', GUARD_ORIGIN: preview,
        GUARD_CONFIG: configName, GUARD_BASELINE: baselineName,
        GUARD_ALLOW_PREVIEW_NOINDEX: 'false', GUARD_FAIL_ON_WARNING: 'false', ...override },
    });
    let stdout = '', stderr = '';
    proc.stdout.on('data', chunk => stdout += chunk);
    proc.stderr.on('data', chunk => stderr += chunk);
    const [status] = await once(proc, 'close');
    return { status, stdout, stderr };
  };
  try {
    let r = await run();
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const token = r.stdout.match(/::stop-commands::([a-f0-9-]+)/)?.[1];
    assert.ok(token);
    assert.ok(r.stdout.includes('::' + token + '::'));
    response.body = html + '<meta name="robots" content="noindex">';
    r = await run();
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stdout, /NEW_NOINDEX/);
    assert.equal((await run({ GUARD_ALLOW_PREVIEW_NOINDEX: 'true' })).status, 0);
    response.body = html.replace('<title>Home</title>', '<title>Changed</title>');
    assert.equal((await run()).status, 0);
    assert.equal((await run({ GUARD_FAIL_ON_WARNING: 'true' })).status, 1);
    response.body = html;
    response.status = 500;
    assert.notEqual((await run()).status, 0);
    assert.equal((await run({ GUARD_ORIGIN: 'https://user:pass@example.com' })).status, 2);
    assert.equal((await run({ GUARD_ORIGIN: preview + '/other' })).status, 2);
    assert.equal((await run({ GUARD_FAIL_ON_WARNING: 'maybe' })).status, 2);
    assert.equal((await run({ GUARD_BASELINE: '../outside.json' })).status, 2);
    await symlink(join(root, 'outside.json'), join(fixture, 'escape.json'));
    assert.equal((await run({ GUARD_BASELINE: 'escape.json' })).status, 2);
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await rm(root, { recursive: true, force: true });
  }
});
