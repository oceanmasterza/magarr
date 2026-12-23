import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {mkdtemp, mkdir, writeFile, utimes, readFile, rm} from 'node:fs/promises';
import {SabClient} from '../src/usenet.mjs';
import {NzbgetClient} from '../src/nzbget-client.mjs';
import {NzbVortexClient} from '../src/nzbvortex-client.mjs';
import {UsenetBlackholeClient} from '../src/usenet-blackhole.mjs';
import {SabWorker} from '../src/sab-worker.mjs';

// Every client below talks to a fake server on 127.0.0.1. No real download client is contacted.
const nzb = Buffer.from('<?xml version="1.0"?><nzb></nzb>');
async function fake(handler) {
  const seen = [];
  const server = http.createServer((request, response) => {
    const chunks = [];
    request.on('data', chunk => chunks.push(chunk));
    request.on('end', () => {
      const call = {method: request.method, url: new URL(request.url, 'http://fake'), headers: request.headers, body: Buffer.concat(chunks)};
      seen.push(call);
      const answer = handler(call) ?? {status: 404, body: 'not found'};
      response.writeHead(answer.status || 200, {'content-type': answer.type || 'application/json'});
      response.end(typeof answer.body === 'string' ? answer.body : JSON.stringify(answer.body ?? answer));
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return {seen, url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise(resolve => { server.closeAllConnections?.(); server.close(resolve); })};
}
const json = body => ({status: 200, body});

function sabServer(base = '') {
  return fake(call => {
    if (call.url.pathname !== base + '/api') return {status: 200, type: 'text/html', body: '<html>SABnzbd</html>'};
    const mode = call.url.searchParams.get('mode');
    if (mode === 'version') return json({version: '4.3.2'});
    if (call.url.searchParams.get('apikey') !== 'good-key') return json({status: false, error: 'API Key Incorrect'});
    if (mode === 'get_cats') return json({categories: ['*', 'magarr-pilot']});
    if (mode === 'set_config') return json({config: {}});
    if (mode === 'addfile') return json({status: true, nzo_ids: ['SABnzbd_nzo_1']});
    if (mode === 'queue') return json({queue: {paused: false, slots: [{nzo_id: 'SABnzbd_nzo_1', filename: 'Magarr-issue-1-aaaaaaaaaaaa', status: 'Downloading', mb: '10.00', mbleft: '4.00'}]}});
    if (mode === 'history') return json({history: {slots: [{nzo_id: 'SABnzbd_nzo_0', name: 'Magarr-issue-0-bbbbbbbbbbbb', status: 'Completed', storage: 'C:\\done\\Magarr-issue-0-bbbbbbbbbbbb', fail_message: ''}]}});
    return json({status: false, error: 'not implemented'});
  });
}

test('SABnzbd saved as a plain address or with a URL base reaches /api, adds the NZB and reads queue and history', async () => {
  for (const base of ['', '/sabnzbd']) {
    const server = await sabServer(base);
    try {
      const client = new SabClient({baseUrl: server.url + base, apiKey: 'good-key'});
      assert.equal((await client.testConnection()).version, '4.3.2');
      await client.ensurePilotCategory('C:\\done');
      assert.deepEqual((await client.submit(nzb, 'Magarr-issue-1-aaaaaaaaaaaa')).nzo_ids, ['SABnzbd_nzo_1']);
      const add = server.seen.find(call => call.url.searchParams.get('mode') === 'addfile');
      assert.equal(add.method, 'POST');
      assert.equal(add.url.pathname, base + '/api');
      assert.equal(add.url.searchParams.get('cat'), 'magarr-pilot');
      assert.equal(add.url.searchParams.get('priority'), '0');
      assert.match(add.headers['content-type'], /multipart\/form-data/);
      assert.match(add.body.toString('utf8'), /<nzb>/);
      assert.equal((await client.queue()).slots[0].mbleft, '4.00');
      assert.equal((await client.history()).slots[0].status, 'Completed');
      // The older connection file stores the full /api address; it must keep working.
      assert.equal((await new SabClient({baseUrl: server.url + base + '/api', apiKey: 'good-key'}).request('version')).version, '4.3.2');
    } finally { await server.close(); }
  }
});

test('SABnzbd connection test fails on a wrong API key, an HTTP error and a page that is not JSON', async () => {
  const server = await sabServer();
  try { await assert.rejects(new SabClient({baseUrl: server.url, apiKey: 'wrong'}).testConnection(), /authentication failed/); await assert.rejects(new SabClient({baseUrl: server.url, apiKey: 'wrong'}).request('get_cats'), /authentication failed/); } finally { await server.close(); }
  const broken = await fake(call => call.url.searchParams.get('mode') === 'queue' ? {status: 200, type: 'text/html', body: '<html>login</html>'} : call.url.searchParams.get('mode') === 'history' ? json({history: {}}) : {status: 500, body: 'boom'});
  try {
    const client = new SabClient({baseUrl: broken.url, apiKey: 'good-key'});
    await assert.rejects(client.request('version'), /SABnzbd HTTP 500/);
    await assert.rejects(client.queue(), /Invalid SABnzbd response/);
    await assert.rejects(client.history(), /Invalid SABnzbd history/);
  } finally { await broken.close(); }
});

test('NZBGet: basic auth, .nzb file name, and upstream failure reading of history', async () => {
  const rows = [
    {ID: 1, Name: 'Magarr-ok', Category: 'magarr', ParStatus: 'SUCCESS', UnpackStatus: 'SUCCESS', MoveStatus: 'SUCCESS', ScriptStatus: 'NONE', DeleteStatus: 'NONE', MarkStatus: 'NONE', DestDir: '/downloads/magarr/Magarr-ok', FinalDir: '', Parameters: [{Name: 'drone', Value: 'Magarr-ok'}]},
    {ID: 2, Name: 'Magarr-health', Category: 'magarr', ParStatus: 'NONE', UnpackStatus: 'NONE', MoveStatus: 'NONE', ScriptStatus: 'NONE', DeleteStatus: 'HEALTH', MarkStatus: 'NONE', DestDir: '/downloads/magarr/Magarr-health', Parameters: [{Name: 'drone', Value: 'Magarr-health'}]},
    {ID: 3, Name: 'Magarr-password', Category: 'magarr', ParStatus: 'SUCCESS', UnpackStatus: 'PASSWORD', MoveStatus: 'NONE', ScriptStatus: 'NONE', DeleteStatus: 'NONE', MarkStatus: 'NONE', DestDir: '/downloads/magarr/Magarr-password', Parameters: [{Name: 'drone', Value: 'Magarr-password'}]},
    {ID: 4, Name: 'Magarr-space', Category: 'magarr', ParStatus: 'SUCCESS', UnpackStatus: 'SPACE', MoveStatus: 'NONE', ScriptStatus: 'NONE', DeleteStatus: 'NONE', MarkStatus: 'NONE', DestDir: '/downloads/magarr/Magarr-space', Parameters: [{Name: 'drone', Value: 'Magarr-space'}]},
    {ID: 5, Name: 'Magarr-removed', Category: 'magarr', ParStatus: 'NONE', UnpackStatus: 'NONE', MoveStatus: 'NONE', ScriptStatus: 'NONE', DeleteStatus: 'MANUAL', MarkStatus: 'NONE', DestDir: '/downloads/magarr/Magarr-removed', Parameters: []},
    {ID: 6, Name: 'Magarr-script', Category: 'magarr', ParStatus: 'SUCCESS', UnpackStatus: 'SUCCESS', MoveStatus: 'SUCCESS', ScriptStatus: 'FAILURE', DeleteStatus: 'NONE', MarkStatus: 'NONE', DestDir: '/downloads/magarr/Magarr-script', Parameters: []},
    {ID: 7, Name: 'Other', Category: 'tv', ParStatus: 'FAILURE', UnpackStatus: 'NONE', DestDir: '/downloads/tv/Other', Parameters: []}
  ];
  const server = await fake(call => {
    if (call.url.pathname !== '/nzbget/jsonrpc') return {status: 404, body: 'no'};
    if (call.headers.authorization !== 'Basic ' + Buffer.from('nzbget:secret').toString('base64')) return {status: 401, body: 'denied'};
    const payload = JSON.parse(call.body.toString('utf8'));
    if (payload.method === 'version') return json({result: '21.1'});
    if (payload.method === 'append') return json({result: 12});
    if (payload.method === 'listgroups') return json({result: [{NZBID: 12, NZBName: 'Magarr-ok', Category: 'magarr', Status: 'DOWNLOADING', FileSizeLo: 10 * 1048576, FileSizeHi: 0, RemainingSizeLo: 5 * 1048576, RemainingSizeHi: 0, Parameters: [{Name: 'drone', Value: 'Magarr-ok'}]}]});
    if (payload.method === 'history') return json({result: rows});
    return json({error: {code: 1, message: 'unknown'}});
  });
  try {
    const local = path.resolve(os.tmpdir(), 'magarr-nzbget');
    const config = {baseUrl: server.url + '/nzbget', username: 'nzbget', password: 'secret', directory: '/downloads/magarr', remoteMappings: [{remote: '/downloads/magarr', local}]};
    const client = new NzbgetClient(config);
    assert.equal(await client.request('version'), '21.1');
    await assert.rejects(new NzbgetClient({...config, password: 'wrong'}).request('version'), /authentication failed/);
    assert.deepEqual((await client.submit(nzb, 'Magarr-ok')).nzo_ids, ['Magarr-ok']);
    const append = server.seen.map(call => call.body.length ? JSON.parse(call.body.toString('utf8')) : {}).find(payload => payload.method === 'append');
    assert.equal(append.params[0], 'Magarr-ok.nzb');
    assert.equal(Buffer.from(append.params[1], 'base64').toString('utf8'), nzb.toString('utf8'));
    assert.equal(append.params[2], 'magarr');
    assert.equal(append.params[3], 0);
    const queue = await client.queue();
    assert.deepEqual([queue.slots[0].nzo_id, queue.slots[0].mb, queue.slots[0].mbleft], ['Magarr-ok', 10, 5]);
    const history = Object.fromEntries((await client.history()).slots.map(slot => [slot.name, slot]));
    assert.deepEqual(Object.keys(history).sort(), ['Magarr-health', 'Magarr-ok', 'Magarr-password', 'Magarr-script', 'Magarr-space']);
    assert.equal(history['Magarr-ok'].status, 'Completed');
    assert.equal(history['Magarr-ok'].storage, path.join(local, 'Magarr-ok'));
    assert.equal(history['Magarr-health'].status, 'Failed');
    assert.match(history['Magarr-health'].fail_message, /Incomplete download/);
    assert.equal(history['Magarr-password'].status, 'Failed');
    assert.match(history['Magarr-password'].fail_message, /Password required/);
    assert.equal(history['Magarr-space'].status, 'Warning');
    assert.equal(history['Magarr-script'].status, 'Failed');
    assert.equal(client.completedRoot(), local);
  } finally { await server.close(); }
  const broken = await fake(() => ({status: 200, type: 'text/html', body: '<html></html>'}));
  try { await assert.rejects(new NzbgetClient({baseUrl: broken.url}).request('version'), /Invalid NZBGet response/); } finally { await broken.close(); }
});

function vortexServer() {
  let session = 0;
  return fake(call => {
    const route = call.url.pathname, query = call.url.searchParams;
    if (route === '/api/app/apilevel') return json({result: 'ok', apilevel: '2.3'});
    if (route === '/api/auth/nonce') return json({result: 'ok', authNonce: 'nonce-1'});
    if (route === '/api/auth/login') return query.get('hash')?.length === 44 && query.get('nonce') === 'nonce-1' && call.headers['x-test-key'] !== 'never' ? json({result: 'ok', loginResult: globalThis.__vortexDeny ? 'failed' : 'successful', sessionID: globalThis.__vortexDeny ? undefined : 'session-' + (++session)}) : json({result: 'ok', loginResult: 'failed'});
    if (!String(query.get('sessionid')).startsWith('session-')) return json({result: 'notLoggedIn'});
    if (route === '/api/group') return json({result: 'ok', groups: [{groupName: 'magarr'}, {groupName: 'Magazines'}]});
    if (route === '/api/nzb/add') return json({result: 'ok', add_uuid: 'uuid-new'});
    if (route === '/api/nzb') return json({result: 'ok', nzbs: [
      {id: 1, addUUID: 'uuid-new', uiTitle: 'Magarr-issue-3-cccccccccccc', groupName: 'magarr', state: 1, isPaused: false, totalDownloadSize: 20 * 1048576, downloadedSize: 5 * 1048576},
      {id: 2, addUUID: 'uuid-done', uiTitle: 'Magarr-done', groupName: 'magarr', state: 20, destinationPath: '/vortex/done/Magarr-done'},
      {id: 3, addUUID: 'uuid-pass', uiTitle: 'Magarr-pass', groupName: 'magarr', state: 5},
      {id: 4, addUUID: 'uuid-bad', uiTitle: 'Magarr-bad', groupName: 'magarr', state: 21, statusText: 'Unpack failed'},
      {id: 5, addUUID: 'uuid-check', uiTitle: 'Magarr-checking', groupName: 'magarr', state: 8},
      {id: 6, addUUID: 'uuid-tv', uiTitle: 'Other', groupName: 'tv', state: 20}
    ]});
    return {status: 404, body: 'no'};
  });
}

test('NZBVortex: the add answer, the queue list and numeric states are read as the client sends them', async () => {
  const server = await vortexServer();
  try {
    const local = path.resolve(os.tmpdir(), 'magarr-vortex');
    const client = new NzbVortexClient({baseUrl: server.url, apiKey: 'vortex-key', directory: '/vortex/done', remoteMappings: [{remote: '/vortex/done', local}]});
    await client.request('app/apilevel');
    await client.ensurePilotCategory();
    const id = (await client.submit(nzb, 'Magarr-issue-3-cccccccccccc')).nzo_ids[0];
    assert.equal(id, 'uuid-new');
    const add = server.seen.find(call => call.url.pathname === '/api/nzb/add');
    assert.deepEqual([add.method, add.url.searchParams.get('groupname'), add.url.searchParams.get('priority')], ['POST', 'magarr', '0']);
    assert.match(add.body.toString('utf8'), /filename="Magarr-issue-3-cccccccccccc\.nzb"/);
    const queue = await client.queue();
    // The job just added is found again under the id the add call returned; a job still checking is not failed.
    assert.deepEqual(queue.slots.map(slot => slot.nzo_id), ['uuid-new', 'uuid-check']);
    assert.deepEqual([queue.slots[0].mb, queue.slots[0].mbleft, queue.slots[0].status], [20, 15, 'Downloading']);
    const history = Object.fromEntries((await client.history()).slots.map(slot => [slot.nzo_id, slot]));
    assert.deepEqual(Object.keys(history).sort(), ['uuid-bad', 'uuid-done', 'uuid-pass']);
    assert.equal(history['uuid-done'].status, 'Completed');
    assert.equal(history['uuid-done'].storage, path.join(local, 'Magarr-done'));
    assert.equal(history['uuid-pass'].status, 'Failed');
    assert.match(history['uuid-pass'].fail_message, /Password required/);
    assert.equal(history['uuid-bad'].fail_message, 'Unpack failed');
    assert.equal(client.completedRoot(), local);
    globalThis.__vortexDeny = true;
    await assert.rejects(new NzbVortexClient({baseUrl: server.url, apiKey: 'wrong'}).request('app/apilevel'), /authentication failed/);
  } finally { delete globalThis.__vortexDeny; await server.close(); }
});

function workerFor(client, job, extra = {}) {
  const saved = [], blocked = [];
  const registry = {forJob: () => client, entryForJob: () => ({id: job.downloadClientId})};
  const worker = new SabWorker({jobs: {all: () => [job], save: (value, note) => saved.push(note)}, metadata: {get: () => null}, root: os.tmpdir(), downloadClients: registry, blocklist: {add: (release, protocol, note) => blocked.push({release, protocol, note})}, clock: () => Date.now() + 120_000, ...extra});
  return {worker, saved, blocked};
}

test('a watch-folder job waits while the downloader works, then its file passes the folder check', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'magarr-hole-'));
  try {
    const nzbFolder = path.join(root, 'nzb'), watchFolder = path.join(root, 'done');
    await mkdir(nzbFolder); await mkdir(watchFolder);
    const client = new UsenetBlackholeClient({nzbFolder, watchFolder}, () => Date.now() + 120_000);
    const job = {id: 'nzb-hole', protocol: 'usenet', state: 'downloading', name: 'Magarr-issue-9-dddddddddddd', clientId: 'Magarr-issue-9-dddddddddddd', downloadClientId: 'hole', issueId: 'issue-9', downloadRoot: path.join(root, 'sab-complete')};
    const {worker} = workerFor(client, job);
    // The downloader has taken the NZB and delivered nothing yet: that is not an error.
    for (let pass = 0; pass < 6; pass++) { delete job.nextAttemptAt; await worker.tick(); }
    assert.equal(job.state, 'downloading');
    assert.equal(job.workerError, undefined);
    assert.equal(job.attempts, undefined);
    const finished = path.join(watchFolder, 'Magarr-issue-9-dddddddddddd.pdf');
    await writeFile(finished, 'magazine');
    await worker.tick();
    // The file is accepted as inside the watch folder; the worker stops only at the missing catalogue record.
    assert.equal(job.workerError, 'catalogue-record-missing');
    assert.equal(await readFile(finished, 'utf8'), 'magazine');
  } finally { await rm(root, {recursive: true, force: true}); }
});

test('an encrypted SABnzbd queue job is failed and blocklisted; a full disk is not', async () => {
  const base = {id: 'nzb-1', protocol: 'usenet', state: 'downloading', name: 'Magarr-issue-1-aaaaaaaaaaaa', clientId: 'nzo-1', downloadClientId: 'sab', issueId: 'issue-1', releaseTitle: 'Flower Monthly 2026-12', releaseSize: 40_000_000};
  const encrypted = {...base};
  const first = workerFor({queue: async () => ({slots: [{nzo_id: 'nzo-1', filename: 'ENCRYPTED / Magarr-issue-1-aaaaaaaaaaaa', status: 'Paused'}]}), history: async () => ({slots: []})}, encrypted);
  await first.worker.tick();
  assert.equal(encrypted.state, 'failed');
  assert.equal(encrypted.workerError, 'sab-password-required');
  assert.deepEqual(first.blocked.map(entry => entry.release.title), ['Flower Monthly 2026-12']);
  const full = {...base};
  const second = workerFor({queue: async () => ({slots: []}), history: async () => ({slots: [{nzo_id: 'nzo-1', name: full.name, status: 'Failed', fail_message: 'Unpacking failed, write error or disk is full?'}]})}, full);
  await second.worker.tick();
  assert.equal(full.state, 'downloading');
  assert.equal(full.workerError, 'client-needs-attention');
  assert.equal(second.blocked.length, 0);
  const incomplete = {...base};
  const third = workerFor({queue: async () => ({slots: []}), history: async () => ({slots: [{nzo_id: 'nzo-1', name: incomplete.name, status: 'Failed', fail_message: 'Aborted, cannot be completed - https://sabnzbd.org/not-complete'}]})}, incomplete);
  await third.worker.tick();
  assert.equal(incomplete.state, 'failed');
  assert.equal(third.blocked.length, 1);
});

test('the Download Clients test button rejects a wrong SABnzbd API key and accepts the right one', async () => {
  const {ClientRegistry} = await import('../src/client-registry.mjs');
  const server = await sabServer();
  try {
    const registry = new ClientRegistry({jobs: {all: () => []}, factories: {sabnzbd: config => new SabClient(config)}});
    const entry = apiKey => ({id: 'sab', name: 'SABnzbd', type: 'sabnzbd', enabled: true, priority: 1, tagIds: [], baseUrl: server.url, apiKey});
    await registry.save({expectedRevision: 0, items: [entry('wrong-key')]});
    await assert.rejects(registry.test('sab'), /download_client_test_failed/);
    // The key was checked, not only the unauthenticated version call.
    assert.ok(server.seen.some(call => call.url.searchParams.get('mode') === 'get_cats'));
    await registry.save({expectedRevision: 1, items: [entry('good-key')]});
    assert.deepEqual(await registry.test('sab'), {id: 'sab', ok: true});
  } finally { await server.close(); }
});

test('category and recent/older priority are saved per client, validated, and sent on add', async () => {
  const {ClientRegistry} = await import('../src/client-registry.mjs');
  const sab = await sabServer(), vortex = await vortexServer();
  const get = await fake(call => json({result: JSON.parse(call.body.toString('utf8')).method === 'append' ? 7 : '21.1'}));
  try {
    const registry = new ClientRegistry({jobs: {all: () => []}, factories: {sabnzbd: config => new SabClient(config), nzbget: config => new NzbgetClient(config), nzbvortex: config => new NzbVortexClient(config)}});
    const common = {enabled: true, priority: 1, tagIds: []};
    const items = [
      {...common, id: 'sab', name: 'SAB', type: 'sabnzbd', baseUrl: sab.url, apiKey: 'good-key', category: 'Magazines', recentPriority: 1, olderPriority: -1},
      {...common, id: 'get', name: 'Get', type: 'nzbget', baseUrl: get.url, directory: '/downloads/mags', category: 'Magazines', recentPriority: 100, olderPriority: -50},
      {...common, id: 'vortex', name: 'Vortex', type: 'nzbvortex', baseUrl: vortex.url, apiKey: 'vortex-key', directory: '/vortex/done', category: 'Magazines', recentPriority: 1, olderPriority: -1},
      {...common, id: 'plain', name: 'Plain', type: 'sabnzbd', baseUrl: sab.url, apiKey: 'good-key'}
    ];
    for (const bad of [{id: 'sab', recentPriority: 900}, {id: 'get', olderPriority: 1}, {id: 'vortex', recentPriority: 50}, {id: 'sab', category: 'bad/name'}, {id: 'get', category: ' padded'}]) {
      await assert.rejects(registry.save({expectedRevision: 0, items: items.map(item => item.id === bad.id ? {...item, ...bad} : item)}), /invalid_client_(priority|category)/);
    }
    const status = await registry.save({expectedRevision: 0, items});
    const shown = Object.fromEntries(status.items.map(item => [item.id, [item.category, item.recentPriority, item.olderPriority]]));
    assert.deepEqual(shown, {sab: ['Magazines', 1, -1], get: ['Magazines', 100, -50], vortex: ['Magazines', 1, -1], plain: ['magarr-pilot', 0, 0]});
    const client = id => registry.forJob({protocol: 'usenet', downloadClientId: id});

    await client('sab').ensurePilotCategory('C:\\done');
    await client('sab').submit(nzb, 'Magarr-a', {recent: true});
    await client('sab').submit(nzb, 'Magarr-b');
    const created = sab.seen.find(call => call.url.searchParams.get('mode') === 'set_config');
    assert.deepEqual([created.url.searchParams.get('name'), created.url.searchParams.get('pp'), created.url.searchParams.get('script')], ['Magazines', '2', 'None']);
    assert.deepEqual(sab.seen.filter(call => call.url.searchParams.get('mode') === 'addfile').map(call => [call.url.searchParams.get('cat'), call.url.searchParams.get('priority')]), [['Magazines', '1'], ['Magazines', '-1']]);
    // The guard still refuses any category or priority that is not the one saved on this client.
    const before = sab.seen.length;
    await assert.rejects(client('sab').request('addfile', {nzbname: 'x', cat: 'tv', pp: '2', script: 'None', priority: '1'}, nzb));
    await assert.rejects(client('sab').request('addfile', {nzbname: 'x', cat: 'Magazines', pp: '2', script: 'None', priority: '2'}, nzb));
    assert.equal(sab.seen.length, before);
    await client('plain').submit(nzb, 'Magarr-c', {recent: true});
    assert.deepEqual([sab.seen.at(-1).url.searchParams.get('cat'), sab.seen.at(-1).url.searchParams.get('priority')], ['magarr-pilot', '0']);

    await client('get').submit(nzb, 'Magarr-a', {recent: true});
    await client('get').submit(nzb, 'Magarr-b');
    assert.deepEqual(get.seen.map(call => JSON.parse(call.body.toString('utf8')).params.slice(2, 4)), [['Magazines', 100], ['Magazines', -50]]);

    await client('vortex').ensurePilotCategory();
    await client('vortex').submit(nzb, 'Magarr-a', {recent: true});
    await client('vortex').submit(nzb, 'Magarr-b');
    assert.deepEqual(vortex.seen.filter(call => call.url.pathname === '/api/nzb/add').map(call => [call.url.searchParams.get('groupname'), call.url.searchParams.get('priority')]), [['Magazines', '1'], ['Magazines', '-1']]);
    await client('vortex').queue();
    assert.equal(vortex.seen.at(-1).url.searchParams.get('groupName'), 'Magazines');
    // Jobs are found by category: it cannot change under a running job.
    registry.jobs = {all: () => [{protocol: 'usenet', downloadClientId: 'get', state: 'downloading'}]};
    await assert.rejects(registry.save({expectedRevision: 1, items: items.map(item => item.id === 'get' ? {...item, category: 'Other'} : item)}), /client_in_use/);
  } finally { await sab.close(); await get.close(); await vortex.close(); }
});
