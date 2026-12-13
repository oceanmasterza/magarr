import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,mkdir,readFile,readdir} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const node = process.execPath;
const script = path.join(root, 'scripts/upgrade-state.mjs');

function run(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(node, [script, ...args], {cwd: root, windowsHide: true});
    let stdout = '', stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', code => resolve({code, stdout, stderr}));
  });
}

test('an upgrade with no application databases continues without a snapshot', async () => {
  await mkdir(path.join(root, 'runtime/test'), {recursive: true});
  const target = await mkdtemp(path.join(root, 'runtime/test/upgrade-empty-'));
  const runtime = path.join(target, 'runtime');
  const state = path.join(target, '.magarr-installer');
  await mkdir(runtime);
  await mkdir(state);
  const result = await run(['backup', target]);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /No application databases yet/);
  const names = await readdir(state);
  assert.equal(names.includes('last-state-backup.json'), false);
  assert.equal(names.some(name => name.startsWith('state-backup-')), false);
  await readFile(path.join(runtime, 'instance.sqlite'));
});
