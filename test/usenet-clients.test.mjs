import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, writeFile, mkdir, utimes} from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {UsenetBlackholeClient} from '../src/usenet-blackhole.mjs';
import {NzbgetClient} from '../src/nzbget-client.mjs';
import {NzbVortexClient} from '../src/nzbvortex-client.mjs';
import {DownloadStationClient} from '../src/download-station-client.mjs';
import {recordUsenetFailure} from '../src/usenet-failure.mjs';
import {Blocklist} from '../src/blocklist.mjs';
import {ClientRegistry} from '../src/client-registry.mjs';
import {DownloadProgress} from '../src/download-progress.mjs';

const nzb = Buffer.from('<?xml version="1.0"?><nzb></nzb>');

function jsonResponse(value) {
  const bytes = Buffer.from(JSON.stringify(value));
  let sent = false;
  return {ok: true, status: 200, headers: {get: () => null}, body: {getReader() { return {async read() { if (sent) return {done: true}; sent = true; return {done: false, value: bytes}; }, releaseLock() {}, async cancel() {}}; }}};
}

test('blackhole drops an nzb and sees a stable completed file without deleting either', async () => {
  await mkdir('runtime/test', {recursive: true});
  const root = await mkdtemp(path.resolve('runtime/test/blackhole-'));
  const nzbFolder = path.join(root, 'nzb'), watchFolder = path.join(root, 'done');
  await mkdir(nzbFolder); await mkdir(watchFolder);
  const client = new UsenetBlackholeClient({nzbFolder, watchFolder}, () => Date.now() + 60_000);
  assert.deepEqual((await client.submit(nzb, 'Magarr-issue-137-abcdef')).nzo_ids, ['Magarr-issue-137-abcdef']);
  assert.match(await readFile(path.join(nzbFolder, 'Magarr-issue-137-abcdef.nzb'), 'utf8'), /<nzb/);
  assert.equal((await client.queue()).slots[0].status, 'Downloading');
  const finished = path.join(watchFolder, 'Magarr-issue-137-abcdef.pdf');
  await writeFile(finished, 'magazine');
  const old = new Date(Date.now() - 120_000);
  await utimes(finished, old, old);
  const history = await client.history();
  assert.equal(history.slots[0].nzo_id, 'Magarr-issue-137-abcdef');
  assert.equal(history.slots[0].status, 'Completed');
  assert.equal(await readFile(finished, 'utf8'), 'magazine');
  assert.throws(() => new UsenetBlackholeClient({nzbFolder, watchFolder: nzbFolder}), /invalid_client_folder/);
});

test('NZBGet append uses category magarr and a failed unpack stays in history', async () => {
  const calls = [];
  const client = new NzbgetClient({baseUrl: 'http://127.0.0.1:6789/', username: 'nzbget', password: 'secret', remoteMappings: []}, async (_url, options) => {
    const payload = JSON.parse(options.body);
    calls.push(payload);
    const result = payload.method === 'append' ? 4 : [{Name: 'Magarr-issue-1-aaaaaaaaaaaa', Category: 'magarr', ParStatus: 'SUCCESS', UnpackStatus: 'FAILURE', DestDir: '/downloads/magarr', Parameters: [{Name: 'drone', Value: 'Magarr-issue-1-aaaaaaaaaaaa'}]}];
    return jsonResponse({jsonrpc: '2.0', result});
  });
  assert.deepEqual((await client.submit(nzb, 'Magarr-issue-1-aaaaaaaaaaaa')).nzo_ids, ['Magarr-issue-1-aaaaaaaaaaaa']);
  assert.equal(calls[0].method, 'append');
  assert.equal(calls[0].params[2], 'magarr');
  assert.deepEqual(calls[0].params[9], ['drone', 'Magarr-issue-1-aaaaaaaaaaaa']);
  const history = await client.history();
  assert.equal(history.slots[0].status, 'Failed');
  assert.match(history.slots[0].fail_message, /unpack FAILURE/);
});

test('Download Station sends the NZB to a magarr destination and reports an error as failed', async () => {
  const calls = [];
  const client = new DownloadStationClient({baseUrl: 'http://nas.local:5000', username: 'magarr', password: 'secret', directory: '/volume1/downloads', remoteMappings: []}, async (url, options = {}) => {
    calls.push(String(url));
    if (String(url).includes('auth.cgi')) return jsonResponse({success: true, data: {sid: 'sid-1'}});
    if (options.method === 'POST') return jsonResponse({success: true});
    return jsonResponse({success: true, data: {tasks: [
      {id: 'task-1', type: 'NZB', title: 'Magarr-issue-2-bbbbbbbbbbbb.nzb', status: 'error', additional: {detail: {destination: '/volume1/downloads/magarr', uri: 'Magarr-issue-2-bbbbbbbbbbbb.nzb'}, transfer: {error_detail: 'missing articles'}}},
      {id: 'other', type: 'BT', title: 'movie', status: 'finished', additional: {detail: {destination: '/volume1/downloads/magarr'}}}
    ]}});
  });
  assert.deepEqual((await client.submit(nzb, 'Magarr-issue-2-bbbbbbbbbbbb')).nzo_ids, ['task-1']);
  assert.equal(client.destination(), '/volume1/downloads/magarr');
  assert.equal((await client.history()).slots.length, 1);
  assert.equal((await client.history()).slots[0].status, 'Failed');
  assert.match((await client.history()).slots[0].fail_message, /missing articles/);
  assert.ok(calls.some(url => url.includes('auth.cgi')));
});

test('NZBVortex logs in and adds the NZB to group magarr', async () => {
  const client = new NzbVortexClient({baseUrl: 'http://vortex.local:4321', apiKey: 'vortex-key'}, async (url, options = {}) => {
    const address = String(url);
    if (address.endsWith('/api/auth/nonce')) return jsonResponse({AuthNonce: 'nonce-1'});
    if (address.includes('/api/auth/login')) {
      const hash = createHash('sha256').update(`nonce-1:${new URL(address).searchParams.get('cnonce')}:vortex-key`).digest('base64');
      assert.equal(new URL(address).searchParams.get('hash'), hash);
      return jsonResponse({SessionId: 'session-1', LoginResult: 'Ok'});
    }
    if (address.includes('/api/group')) return jsonResponse({Result: 'Ok', Groups: [{GroupName: 'magarr'}]});
    if (address.includes('/api/nzb/add')) {
      assert.equal(new URL(address).searchParams.get('groupname'), 'magarr');
      assert.equal(options.method, 'POST');
      return jsonResponse({Result: 'Ok', Id: 'add-1'});
    }
    return jsonResponse({Result: 'Ok', Items: []});
  });
  await client.ensurePilotCategory();
  assert.deepEqual((await client.submit(nzb, 'Magarr-issue-3-cccccccccccc')).nzo_ids, ['add-1']);
});

test('a failed Usenet grab is blocklisted and the monitored issue is searched again', () => {
  const db = new DatabaseSync(':memory:');
  const blocklist = new Blocklist(db);
  const saved = [];
  const monitors = {get: () => ({issueId: 'issue-1', enabled: true, revision: 2}), isEnabled: () => true, save: document => saved.push(document)};
  const job = {protocol: 'usenet', state: 'failed', issueId: 'issue-1', releaseTitle: 'Golf Monthly December 2026', releaseSize: 40_000_000};
  const result = recordUsenetFailure({job, jobs: [job], blocklist, monitors, failedPolicy: {autoRedownloadFailed: true, maximumFailedReplacements: 3}, clock: () => 50, reason: 'missing articles'});
  assert.equal(result.blocked, true);
  assert.equal(result.searchQueued, true);
  assert.equal(blocklist.has({title: job.releaseTitle, size: job.releaseSize}, 'usenet'), true);
  assert.equal(saved[0].status, 'search-queued');
  assert.equal(saved[0].nextSearchAt, 50);
  db.close();
});

test('NZBGet queue progress uses category bytes and names the client NZBGet', async () => {
  const client = new NzbgetClient({baseUrl: 'http://127.0.0.1:6789/', username: 'nzbget', password: 'secret', remoteMappings: []}, async (_url, options) => {
    const payload = JSON.parse(options.body);
    const result = payload.method === 'listgroups' ? [{NZBName: 'Magarr-issue-1-aaaaaaaaaaaa', Category: 'magarr', Status: 'DOWNLOADING', FileSizeLo: 10 * 1048576, FileSizeHi: 0, RemainingSizeLo: 4 * 1048576, RemainingSizeHi: 0, Parameters: [{Name: 'drone', Value: 'Magarr-issue-1-aaaaaaaaaaaa'}]}] : [];
    return jsonResponse({jsonrpc: '2.0', result});
  });
  const job = {id: 'nzb-1', protocol: 'usenet', state: 'downloading', clientId: 'Magarr-issue-1-aaaaaaaaaaaa', downloadClientId: 'get'};
  const progress = new DownloadProgress({clock: () => 1000, jobs: {all: () => [job]}, downloadClients: {forJob: () => client, entryForJob: () => ({id: 'get', kind: 'nzbget'})}});
  const status = await progress.status();
  assert.equal(status.items[0].client, 'NZBGet');
  assert.equal(status.items[0].percent, 60);
  assert.equal(status.items[0].status, 'available');
});

test('a blackhole client can be saved and selected for Usenet', async () => {
  const registry = new ClientRegistry({jobs: {all: () => []}, factories: {'usenet-blackhole': config => config}});
  const nzbFolder = path.resolve('nzb'), watchFolder = path.resolve('done');
  await registry.save({expectedRevision: 0, items: [{id: 'hole', name: 'Watch folder', type: 'usenet-blackhole', enabled: true, priority: 1, tagIds: [], baseUrl: 'http://127.0.0.1', nzbFolder, watchFolder}]});
  assert.equal(registry.select({protocol: 'usenet'}).id, 'hole');
  assert.deepEqual(registry.forJob({protocol: 'usenet', downloadClientId: 'hole'}),{baseUrl:'http://127.0.0.1',nzbFolder,watchFolder});
});
