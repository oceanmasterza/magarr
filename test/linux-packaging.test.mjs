import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtemp, mkdir, readFile, writeFile, rm, cp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';

const linux = process.platform === 'linux';
const bash = (cwd, script, ...args) => execFileSync('bash', [script, ...args], {
  cwd, encoding:'utf8', env:{PATH:process.env.PATH, HOME:cwd, ...(process.env.TMPDIR ? {TMPDIR:process.env.TMPDIR} : {})}
});

async function scratch(t) {
  const dir = await mkdtemp(path.join(tmpdir(), 'magarr linux '));
  t.after(() => rm(dir, {recursive:true, force:true}));
  return dir;
}

test('Linux and NAS archives are repeatable, LF-only and exclude local state', {skip:!linux}, async t => {
  const dir = await scratch(t);
  const put = async (name, text) => {
    const filename = path.join(dir, name);
    await mkdir(path.dirname(filename), {recursive:true});
    await writeFile(filename, text);
  };
  // No live runtime, network access or actual download files are needed.
  for (const file of [
    'package.json', 'package-lock.json', 'LICENSE', 'THIRD-PARTY-NOTICES.txt', 'licenses', 'schemas',
    'distribution/nas', 'distribution/linux/magarr.service', 'distribution/linux/install.sh', 'test/arr-bridge.test.mjs',
    'scripts/package-linux-tarball.sh', 'scripts/stage-linux-app.sh', 'scripts/package-nas.sh',
    'scripts/install-linux-node.sh',
    'scripts/fetch-published-arr-bridge.sh'
  ]) await cp(new URL(`../${file}`, import.meta.url), path.join(dir, file), {recursive:true});
  for (const file of ['dotnet-runtime-linux.json', 'pilot-policy.json', 'telegram-runtime.json',
    'telegram-requirements.txt']) await put(`config/${file}`, '');
  for (const file of ['mainstream-catalogue', 'pilot-catalogue', 'verified-issues']) await put(`data/${file}.json`, '');
  for (const file of ['install-linux-dotnet.sh', 'check-linux-install.sh', 'linux-newznab-fixture-smoke.sh',
    'magarr-service.sh', 'write-magarr-firstrun.sh', 'seed-metadata.mjs', 'linux-newznab-fixture-client.mjs',
    'install-telegram-packages.py', 'telegram_bridge.py', 'telegram_public_search.py']) await put(`scripts/${file}`, '');
  await put('src/main.mjs', '');
  await put('web/index.html', '');
  await put('runtime/arr-bridge/ArrBridge.dll', 'fixture');
  await put('scripts/start-server.mjs', '');
  await put('scripts/install-linux.sh', '#!/bin/bash\r\nexit 0\r\n');
  for (const file of ['runtime/api-token', 'runtime/settings.json', 'library/probe', 'downloads/probe',
    'assessment/private/probe', 'deploy.local.json', '.env', 'untracked.txt', 'web/.env.local',
    'src/support-review.mjs', 'src/NzbDrone.Core/probe', 'web/probe.PDF', 'web/probe.epub',
    'web/probe.cbz', 'config/connections.local.json']) await put(file, 'private');

  const version = JSON.parse(await readFile(path.join(dir, 'package.json'))).version;
  const output = path.join(dir, 'output');
  const tar = `magarr-${version}-linux-x64`;
  const names = [`${tar}.tar.gz`, `magarr-${version}-synology-x64.spk`, `magarr-${version}-qnap-x64.tar`];
  const build = async () => {
    bash(dir, 'scripts/package-linux-tarball.sh');
    bash(dir, 'scripts/package-nas.sh');
    return Promise.all(names.map(name => readFile(path.join(output, `${name}.sha256`), 'utf8')));
  };
  const first = await build();
  await put('untracked.txt', 'changed');
  assert.deepEqual(await build(), first);
  const unpack = (file, ...args) => execFileSync('tar', ['-xf', file, ...args], {cwd:output});
  unpack(names[0]);
  for (const name of names) {
    if (name !== names[0]) unpack(name, 'package.tgz');
    const entries = execFileSync('tar', ['-tzf', name === names[0] ? name : 'package.tgz'], {cwd:output, encoding:'utf8'});
    assert.doesNotMatch(entries, /api-token|settings\.json|probe|\.local\.json|\.env|untracked|support-review|NzbDrone/);
    assert.match(entries, /runtime\/arr-bridge\/ArrBridge\.dll/);
  }
  assert.equal(bash(output, `${tar}/scripts/install-linux.sh`), '');
  assert.equal(await readFile(path.join(output, tar, 'scripts/install-linux.sh'), 'utf8'), '#!/bin/bash\nexit 0\n');
});

test('Linux first-run retry preserves user edits and a removed catalogue list', {skip:!linux}, async t => {
  const dir = await scratch(t);
  const runtime = path.join(dir, 'runtime');
  const seed = () => bash(process.cwd(), 'scripts/write-magarr-firstrun.sh', '--runtime', runtime, '--data', dir);
  seed();
  const token = await readFile(path.join(runtime, 'api-token'));
  const list = path.join(runtime, 'connection-secrets/import-lists.json');
  assert.equal(JSON.parse(await readFile(list)).items[0].enabled, false);
  const custom = '{"revision":1,"items":[]}';
  await writeFile(list, custom);
  await writeFile(path.join(runtime, 'settings.json'), '{"port":9000}');
  seed();
  assert.equal(await readFile(list, 'utf8'), custom);
  assert.equal(await readFile(path.join(runtime, 'settings.json'), 'utf8'), '{"port":9000}');
  assert.ok(token.equals(await readFile(path.join(runtime, 'api-token'))));
});
