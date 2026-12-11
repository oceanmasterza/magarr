import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {readFileSync} from 'node:fs';
import {validateExtraFilePolicy, planExtraFiles, copyPlannedExtraFiles} from '../src/extra-file-sidecars.mjs';
import {renderExtraFileSettings, validateExtraFilePolicy as validateInBrowser} from '../web/extra-file-settings.js';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const documentTypes = ['pdf', 'epub', 'cbz', 'cbr', 'cbt', 'zip', 'rar', '7z'];

function info({link = false, directory = false, reparse = false} = {}) {
  return {
    isFile: () => !link && !directory,
    isDirectory: () => directory && !link,
    isSymbolicLink: () => link,
    attributes: reparse ? 0x400 : 0,
    nlink: 1
  };
}
const missing = () => Object.assign(Error('missing'), {code: 'ENOENT'});

function harness({source, destination, sourceBytes, destinationBytes, sourceLink = false, parentReparse = false, destinationLink = false, readError = false}) {
  const calls = [];
  const note = name => (...args) => { calls.push({name, args}); };
  const data = new Map([[source, sourceBytes]]);
  if (destinationBytes !== undefined) data.set(destination, destinationBytes);
  const parent = path.dirname(destination);
  const lstat = async target => {
    calls.push({name: 'lstat', args: [target]});
    if (target === source) return info({link: sourceLink});
    if (target === parent) return info({directory: true, reparse: parentReparse});
    if (target === destination) {
      if (destinationLink) return info({link: true});
      if (!data.has(destination)) throw missing();
      return info();
    }
    throw Error('unexpected lstat ' + target);
  };
  const io = {
    calls,
    readFile: async target => {
      calls.push({name: 'readFile', args: [target]});
      if (readError && target === source) throw Error('read failed');
      if (!data.has(target)) throw missing();
      return data.get(target);
    },
    writeFileAtomic: async (target, bytes) => {
      calls.push({name: 'writeFileAtomic', args: [target, bytes]});
      data.set(target, bytes);
    },
    stat: async target => {
      calls.push({name: 'stat', args: [target]});
      if (target === source && !sourceLink) return info();
      throw Error('unexpected stat ' + target);
    },
    lstat,
    hash: async bytes => sha(bytes),
    delete: note('delete'),
    unlink: note('unlink'),
    rename: note('rename'),
    rm: note('rm'),
    truncate: note('truncate')
  };
  return io;
}

const named = (io, name) => io.calls.filter(call => call.name === name);

test('policy rejects document types, duplicates, shape errors, and keeps the default closed', () => {
  assert.deepEqual(validateExtraFilePolicy(), {enabled: false, extensions: []});
  assert.deepEqual(validateExtraFilePolicy({}), {enabled: false, extensions: []});
  assert.deepEqual(validateExtraFilePolicy({enabled: true, extensions: ['nfo', 'jpg']}), {enabled: true, extensions: ['nfo', 'jpg']});
  assert.deepEqual(validateExtraFilePolicy({extensions: ['cue']}).enabled, false);
  for (const extension of documentTypes) assert.throws(() => validateExtraFilePolicy({enabled: true, extensions: [extension]}), new RegExp(extension));
  assert.throws(() => validateExtraFilePolicy({enabled: true, extensions: ['nfo', 'nfo']}), /Duplicate extra-file extension: nfo/);
  assert.throws(() => validateExtraFilePolicy({enabled: true, extensions: ['NFO']}), /lowercase/);
  assert.throws(() => validateExtraFilePolicy({enabled: true, extensions: ['.nfo']}), /dot or path separator/);
  assert.throws(() => validateExtraFilePolicy({enabled: true, extensions: ['nfo/jpg']}), /path separator/);
  assert.throws(() => validateExtraFilePolicy({enabled: true, extensions: ['nfo\\jpg']}), /path separator/);
  assert.throws(() => validateExtraFilePolicy({enabled: true, extensions: ['a'.repeat(9)]}), /1 to 8/);
  assert.throws(() => validateExtraFilePolicy({enabled: true, extensions: Array.from({length: 21}, (_, index) => 'x' + index.toString(36))}), /20/);
  assert.throws(() => validateExtraFilePolicy({enabled: 'yes', extensions: []}), /true or false/);
  assert.throws(() => validateExtraFilePolicy({extensions: 'nfo'}), /list/);
  const saved = validateExtraFilePolicy({enabled: false, extensions: ['opf']});
  saved.extensions.push('pdf');
  assert.deepEqual(validateExtraFilePolicy({enabled: false, extensions: ['opf']}).extensions, ['opf']);
});

test('twenty distinct short extensions are accepted and the browser validator matches', () => {
  const extensions = Array.from({length: 20}, (_, index) => 'e' + index.toString(36));
  assert.equal(extensions.every(item => /^[a-z0-9]{1,8}$/.test(item) && !documentTypes.includes(item)), true);
  assert.deepEqual(validateExtraFilePolicy({enabled: true, extensions}).extensions, extensions);
  for (const input of [undefined, {enabled: true, extensions: ['pdf']}, {enabled: true, extensions: ['nfo', 'jpg', 'nfo']}, {enabled: true, extensions: ['..']}]) {
    let server, browser;
    try { server = validateExtraFilePolicy(input); } catch (error) { server = error.message; }
    try { browser = validateInBrowser(input); } catch (error) { browser = error.message; }
    assert.deepEqual(browser, server);
  }
});

test('planning copies only exact approved siblings and never the document path', () => {
  const sourcePath = 'C:/incoming/Issue.pdf';
  const destinationPath = 'C:/library/NatGeo/Issue.pdf';
  const plan = planExtraFiles({
    sourcePath,
    destinationPath,
    policy: {enabled: true, extensions: ['nfo', 'jpg', 'cue']},
    directoryEntries: [
      {name: 'Issue.pdf'},
      {name: 'Issue.pdf.nfo'},
      {name: 'Issue.pdf.NFO'},
      {name: 'Issue.pdf.nfoold'},
      {name: 'Issue.pdfnfo'},
      {name: 'Issue.pdf.nf'},
      {name: 'Issue.pdf.notes'},
      {name: 'IssueExtra.pdf.nfo'},
      {name: 'MyIssue.pdf.nfo'},
      {name: 'Issue.nfo'},
      {name: 'Issue.pdf.JPG'},
      {name: 'Issue.pdf.jpg.bak'},
      {name: 'Issue.pdf.cue'},
      {name: 'Other.pdf.cue'}
    ]
  });
  assert.deepEqual(plan.copies, [
    {source: 'C:/incoming/Issue.pdf.nfo', destination: 'C:/library/NatGeo/Issue.pdf.nfo', extension: 'nfo'},
    {source: 'C:/incoming/Issue.pdf.JPG', destination: 'C:/library/NatGeo/Issue.pdf.jpg', extension: 'jpg'},
    {source: 'C:/incoming/Issue.pdf.cue', destination: 'C:/library/NatGeo/Issue.pdf.cue', extension: 'cue'}
  ]);
  assert.equal(plan.copies.some(copy => copy.source === sourcePath || copy.destination === destinationPath), false);
  assert.deepEqual(planExtraFiles({sourcePath, destinationPath, directoryEntries: [{name: 'Issue.pdf.nfo'}], policy: {enabled: false, extensions: ['nfo']}}), {copies: []});
  assert.throws(() => planExtraFiles({sourcePath, destinationPath, directoryEntries: [], policy: {enabled: true, extensions: ['pdf']}}), /pdf/);
});

test('a differing destination is a collision and is not written', async () => {
  const source = 'C:/incoming/Issue.pdf.nfo';
  const destination = 'C:/library/Issue.pdf.nfo';
  const io = harness({source, destination, sourceBytes: Buffer.from('source-nfo'), destinationBytes: Buffer.from('library-nfo')});
  const [result] = await copyPlannedExtraFiles({copies: [{source, destination, extension: 'nfo'}], ...io});
  assert.deepEqual(result, {extension: 'nfo', status: 'collision', sha256: sha(Buffer.from('source-nfo'))});
  assert.equal(named(io, 'writeFileAtomic').length, 0);
  assert.deepEqual(io.calls.filter(call => ['delete', 'unlink', 'rename', 'rm', 'truncate'].includes(call.name)), []);
});

test('an identical destination hash is already present and is not written', async () => {
  const source = 'C:/incoming/Issue.pdf.jpg';
  const destination = 'C:/library/Issue.pdf.jpg';
  const bytes = Buffer.from('same-cover');
  const io = harness({source, destination, sourceBytes: bytes, destinationBytes: Buffer.from('same-cover')});
  const [result] = await copyPlannedExtraFiles({copies: [{source, destination, extension: 'jpg'}], ...io});
  assert.equal(result.status, 'already-present');
  assert.equal(result.sha256, sha(bytes));
  assert.equal(named(io, 'writeFileAtomic').length, 0);
});

test('a symlink or reparse point is skipped without reading or stating the source', async () => {
  const source = 'C:/incoming/Issue.pdf.nfo';
  const destination = 'C:/library/Issue.pdf.nfo';
  const linked = harness({source, destination, sourceBytes: Buffer.from('secret'), sourceLink: true});
  const [linkResult] = await copyPlannedExtraFiles({copies: [{source, destination, extension: 'nfo'}], ...linked});
  assert.deepEqual(linkResult, {extension: 'nfo', status: 'link', sha256: null});
  assert.equal(named(linked, 'readFile').length, 0);
  assert.equal(named(linked, 'stat').length, 0);
  assert.equal(named(linked, 'writeFileAtomic').length, 0);
  const parent = harness({source, destination, sourceBytes: Buffer.from('secret'), parentReparse: true});
  const [parentResult] = await copyPlannedExtraFiles({copies: [{source, destination, extension: 'nfo'}], ...parent});
  assert.equal(parentResult.status, 'link');
  assert.equal(named(parent, 'readFile').length, 0);
  assert.equal(named(parent, 'stat').length, 0);
  assert.equal(named(parent, 'writeFileAtomic').length, 0);
});

test('a missing destination is copied and a later failure leaves that copy in place', async () => {
  const first = {source: 'C:/incoming/Issue.pdf.nfo', destination: 'C:/library/Issue.pdf.nfo', extension: 'nfo'};
  const second = {source: 'C:/incoming/Issue.pdf.jpg', destination: 'C:/library/Issue.pdf.jpg', extension: 'jpg'};
  const bytes = Buffer.from('nfo-body');
  const io = harness({source: first.source, destination: first.destination, sourceBytes: bytes});
  io.readFile = async target => {
    io.calls.push({name: 'readFile', args: [target]});
    if (target === second.source) throw Error('second read failed');
    if (target !== first.source) throw missing();
    return bytes;
  };
  const removed = [];
  const results = await copyPlannedExtraFiles({
    copies: [first, second],
    readFile: io.readFile,
    writeFileAtomic: io.writeFileAtomic,
    stat: async target => {
      io.calls.push({name: 'stat', args: [target]});
      if (target === first.source || target === second.source) return info();
      throw Error('unexpected stat');
    },
    lstat: async target => {
      io.calls.push({name: 'lstat', args: [target]});
      if (target === first.source || target === second.source) return info();
      if (target === path.dirname(first.destination)) return info({directory: true});
      if (target === first.destination || target === second.destination) throw missing();
      throw Error('unexpected lstat ' + target);
    },
    hash: io.hash,
    delete: target => removed.push(target),
    rename: (from, to) => removed.push(from, to)
  });
  assert.deepEqual(results[0], {extension: 'nfo', status: 'copied', sha256: sha(bytes)});
  assert.equal(results[1].status, 'error');
  assert.equal(results[1].sha256, null);
  assert.deepEqual(named(io, 'writeFileAtomic').map(call => call.args), [[first.destination, bytes]]);
  assert.equal(named(io, 'writeFileAtomic').some(call => call.args.includes(first.source) || call.args.includes(second.source)), false);
  assert.deepEqual(removed, []);
});

test('delete and rename are not accepted and the source path is never passed to them', async () => {
  const source = 'C:/incoming/Issue.pdf.cue';
  const destination = 'C:/library/Issue.pdf.cue';
  const bytes = Buffer.from('cue');
  const io = harness({source, destination, sourceBytes: bytes});
  await copyPlannedExtraFiles({copies: [{source, destination, extension: 'cue'}], ...io});
  const forbidden = io.calls.filter(call => ['delete', 'unlink', 'rename', 'rm', 'truncate'].includes(call.name));
  assert.deepEqual(forbidden, []);
  assert.equal(copyPlannedExtraFiles.length < 2, true);
  const implementation = readFileSync(new URL('../src/extra-file-sidecars.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(implementation, /node:fs/);
  assert.doesNotMatch(implementation, /\b(unlink|rename|rmdir|truncate|rm)\b/);
  const write = named(io, 'writeFileAtomic')[0];
  assert.equal(write.args[0], destination);
  assert.equal(write.args.includes(source), false);
});

class Node {
  constructor(tag) {
    this.tagName = tag;
    this.children = [];
    this.className = '';
    this.attributes = {};
    this._text = '';
    this._value = '';
    this.checked = false;
    this.type = '';
    this.disabled = false;
    this.isConnected = true;
  }
  get textContent() { return this._text + this.children.map(child => child.textContent).join(''); }
  set textContent(value) { this._text = String(value); this.children = []; }
  get value() { return this._value; }
  set value(value) { this._value = String(value); }
  append(...nodes) { for (const node of nodes) this.children.push(node); }
  setAttribute(name, value) { this.attributes[name] = String(value); }
}
const document = {createElement: tag => new Node(tag)};
const text = node => node.textContent;

test('settings show the copy rules, reject bad extensions, and do not save from a disconnected host', async () => {
  const host = new Node('div');
  const saved = [];
  const ui = renderExtraFileSettings(host, {policy: {enabled: false, extensions: ['nfo']}, onSave: async policy => saved.push(policy), document});
  assert.match(text(host), /copies sit beside the library document/);
  assert.match(text(host), /Existing different files are left unchanged/);
  assert.match(text(host), /Sources are not moved/);
  assert.equal(ui.controls.enabled.type, 'checkbox');
  assert.equal(ui.controls.enabled.checked, false);
  assert.equal(ui.controls.extensions.value, 'nfo');
  assert.equal(text(host).includes('Approved sidecar extensions'), true);
  ui.controls.enabled.checked = true;
  ui.controls.extensions.value = 'pdf, nfo';
  await ui.controls.form.onsubmit({preventDefault() {}});
  assert.equal(saved.length, 0);
  assert.match(ui.controls.message.textContent, /Document types cannot be copied as extra-file sidecars: pdf/);
  ui.controls.extensions.value = 'nfo, jpg, nfo';
  await ui.controls.form.onsubmit({preventDefault() {}});
  assert.match(ui.controls.message.textContent, /Duplicate extra-file extension: nfo/);
  ui.controls.extensions.value = 'nfo, jpg';
  host.isConnected = false;
  await ui.controls.form.onsubmit({preventDefault() {}});
  assert.equal(saved.length, 0);
  host.isConnected = true;
  await ui.controls.form.onsubmit({preventDefault() {}});
  assert.deepEqual(saved, [{enabled: true, extensions: ['nfo', 'jpg']}]);
  assert.equal(ui.controls.message.textContent, 'Extra-file settings saved.');
});
