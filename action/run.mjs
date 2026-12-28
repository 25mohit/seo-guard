import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { realpathSync, statSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

function workspaceFile(input, fallback) {
  const root = realpathSync(process.cwd());
  const path = realpathSync(resolve(root, input || fallback));
  const rel = relative(root, path);
  if (!rel || rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel) || !statSync(path).isFile()) {
    throw new Error('Config and baseline must be files inside the checked-out workspace');
  }
  return path;
}
function flag(value, name) {
  if (value === 'true') return true;
  if (value === undefined || value === '' || value === 'false') return false;
  throw new Error(name + ' must be true or false');
}
function origin(value) {
  const url = new URL(value ?? '');
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
      url.pathname !== '/' || url.search || url.hash) {
    throw new Error('origin must be an HTTP(S) origin without credentials, path, query or fragment');
  }
  return url.origin;
}
try {
  const env = process.env;
  const args = [
    'check',
    '--config', workspaceFile(env.GUARD_CONFIG, 'seo-guard.json'),
    '--baseline', workspaceFile(env.GUARD_BASELINE, '.seo-guard/baseline.json'),
    '--origin', origin(env.GUARD_ORIGIN),
  ];
  if (flag(env.GUARD_ALLOW_PREVIEW_NOINDEX, 'allow-preview-noindex')) args.push('--allow-preview-noindex');
  if (flag(env.GUARD_FAIL_ON_WARNING, 'fail-on-warning')) args.push('--fail-on-warning');

  // Guard output contains remote HTML metadata; prevent it from becoming a
  // GitHub workflow command. A freshly generated token cannot be predicted.
  const token = randomUUID();
  if (env.GITHUB_ACTIONS === 'true') console.log('::stop-commands::' + token);
  let result;
  try {
    // Do not pass inputs through a shell (including unusual filenames).
    result = spawnSync(process.execPath, [fileURLToPath(new URL('../dist/cli.js', import.meta.url)), ...args], {
      shell: false, stdio: 'inherit',
    });
  } finally {
    if (env.GITHUB_ACTIONS === 'true') console.log('::' + token + '::');
  }
  if (result.error || result.status === null) throw new Error('Guard could not complete');
  process.exitCode = result.status;
} catch (err) {
  // Avoid echoing raw input values back into a workflow command or log.
  console.error('SEONova Guard action: invalid input or execution failure. Check origin, paths, and boolean options.');
  process.exitCode = 2;
}
