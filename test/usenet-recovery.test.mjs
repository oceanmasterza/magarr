import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import {mkdtemp, mkdir, writeFile, utimes, rm} from 'node:fs/promises';
import {SabWorker} from '../src/sab-worker.mjs';
import {UsenetBlackholeClient} from '../src/usenet-blackhole.mjs';

test('brief client outages do not add up: a healthy poll clears the retry count', async () => {
  const job = {id: 'nzb-1', protocol: 'usenet', state: 'downloading', name: 'Magarr-issue-1-aaaaaaaaaaaa', clientId: 'nzo-1', issueId: 'issue-1'};
  let down = false;
  const sab = {queue: async () => { if (down) throw Error('offline'); return {slots: [{nzo_id: 'nzo-1', filename: job.name, status: 'Downloading'}]}; }, history: async () => ({slots: []})};
  const worker = new SabWorker({jobs: {all: () => [job], save: () => {}}, sab, metadata: {get: () => null}, root: os.tmpdir()});
  for (let outage = 0; outage < 6; outage++) {
    down = true; delete job.nextAttemptAt; await worker.tick();
    assert.equal(job.workerError, 'sab-unavailable');
    down = false; delete job.nextAttemptAt; await worker.tick();
    assert.equal(job.workerError, undefined);
  }
  assert.equal(job.state, 'downloading');
  assert.equal(job.attempts, undefined);
});

test('retry sends an NZB that never reached the client, once, and never repeats an uncertain send', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'magarr-resend-'));
  try {
    const nzbPath = path.join(root, 'job.nzb');
    await writeFile(nzbPath, '<nzb></nzb>');
    // The state JobStore.retry() leaves after a preparation failure.
    const job = {id: 'nzb-3', protocol: 'usenet', state: 'submitting', neverSent: true, name: 'Magarr-issue-3-cccccccccccc', issueId: 'issue-3', downloadClientId: 'sab', nzbPath, downloadRoot: root};
    let ready = false, lost = false;
    const sent = [];
    const client = {ensurePilotCategory: async () => { if (!ready) throw Error('wrong key'); }, submit: async (bytes, name) => { sent.push([bytes.toString(), name]); if (lost) throw Error('timeout'); return {nzo_ids: ['nzo-3']}; }, queue: async () => ({slots: []}), history: async () => ({slots: []})};
    const registry = {forJob: () => client, entryForJob: () => ({id: 'sab'})};
    const worker = new SabWorker({jobs: {all: () => [job], save: () => {}}, metadata: {get: () => null}, root, downloadClients: registry});
    await worker.tick();
    assert.deepEqual([job.state, job.workerError, job.neverSent, sent.length], ['submitting', 'sab-client-preparation-failed', true, 0]);
    ready = true; delete job.nextAttemptAt; await worker.tick();
    assert.deepEqual(sent, [['<nzb></nzb>', job.name]]);
    assert.deepEqual([job.state, job.clientId, job.neverSent, job.workerError], ['downloading', 'nzo-3', undefined, undefined]);
    Object.assign(job, {state: 'submitting', neverSent: true}); delete job.clientId; lost = true;
    await worker.tick();
    delete job.nextAttemptAt; await worker.tick();
    assert.equal(sent.length, 2);
    assert.equal(job.workerError, 'client-job-missing');
  } finally { await rm(root, {recursive: true, force: true}); }
});

test('a blackhole folder is not complete while a file inside it is still being written, or while it is empty', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'magarr-hole-'));
  try {
    const nzbFolder = path.join(root, 'nzb'), watchFolder = path.join(root, 'done');
    const name = 'Magarr-issue-2-bbbbbbbbbbbb', folder = path.join(watchFolder, name), file = path.join(folder, 'magazine.pdf');
    await mkdir(nzbFolder); await mkdir(folder, {recursive: true});
    const client = new UsenetBlackholeClient({nzbFolder, watchFolder});
    const old = new Date(Date.now() - 120_000);
    await utimes(folder, old, old);
    assert.deepEqual((await client.history()).slots, []);
    await writeFile(file, 'partial');
    await utimes(folder, old, old);
    assert.deepEqual((await client.history()).slots, []);
    await utimes(file, old, old);
    assert.deepEqual((await client.history()).slots.map(slot => slot.nzo_id), [name]);
  } finally { await rm(root, {recursive: true, force: true}); }
});
