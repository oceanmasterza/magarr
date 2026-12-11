import test from 'node:test';
import assert from 'node:assert/strict';
import {decideRescan, planWatch, validateLibraryWatchPolicy} from '../src/library-watch.mjs';
import {renderLibraryWatchSettings} from '../web/library-watch-settings.js';

class Node {
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.attributes = {};
    this.textContent = '';
    this.value = '';
    this.checked = false;
    this.disabled = false;
    this.isConnected = true;
  }
  append(...nodes) { this.children.push(...nodes); }
  setAttribute(name, value) { this.attributes[name] = value; }
}
const walk = node => [node, ...node.children.flatMap(walk)];

test('missing library watch fields use defaults', () => {
  assert.deepEqual(validateLibraryWatchPolicy(), {watchLibrary: false, rescan: 'afterManual'});
  assert.deepEqual(validateLibraryWatchPolicy({}), {watchLibrary: false, rescan: 'afterManual'});
  assert.deepEqual(validateLibraryWatchPolicy({watchLibrary: true}), {watchLibrary: true, rescan: 'afterManual'});
  assert.deepEqual(validateLibraryWatchPolicy({rescan: 'never'}), {watchLibrary: false, rescan: 'never'});
  const saved = validateLibraryWatchPolicy({watchLibrary: false, rescan: 'always'});
  assert.deepEqual(saved, {watchLibrary: false, rescan: 'always'});
  assert.deepEqual(Object.keys(saved), ['watchLibrary', 'rescan']);
});

test('invalid library watch values are rejected', () => {
  assert.throws(() => validateLibraryWatchPolicy(null), /Invalid library watch policy/);
  assert.throws(() => validateLibraryWatchPolicy([]), /Invalid library watch policy/);
  assert.throws(() => validateLibraryWatchPolicy('always'), /Invalid library watch policy/);
  assert.throws(() => validateLibraryWatchPolicy({watchLibrary: 'yes'}), /Library watch must be true or false/);
  assert.throws(() => validateLibraryWatchPolicy({watchLibrary: 1}), /Library watch must be true or false/);
  assert.throws(() => validateLibraryWatchPolicy({rescan: 'sometimes'}), /Rescan policy must be always, afterManual, or never/);
  assert.throws(() => validateLibraryWatchPolicy({rescan: 'Always'}), /Rescan policy must be always, afterManual, or never/);
  assert.throws(() => validateLibraryWatchPolicy({watchLibrary: false, rescan: 'always', deleteFiles: true}), /Unexpected library watch field: deleteFiles/);
});

test('decideRescan covers manual, refresh, and watch for each policy', () => {
  const cases = [
    [{rescan: 'always', watchLibrary: false}, {manual: true, refresh: true, watch: false}],
    [{rescan: 'always', watchLibrary: true}, {manual: true, refresh: true, watch: true}],
    [{rescan: 'afterManual', watchLibrary: false}, {manual: true, refresh: false, watch: false}],
    [{rescan: 'afterManual', watchLibrary: true}, {manual: true, refresh: false, watch: false}],
    [{rescan: 'never', watchLibrary: false}, {manual: true, refresh: false, watch: false}],
    [{rescan: 'never', watchLibrary: true}, {manual: true, refresh: false, watch: false}]
  ];
  for (const [policy, expected] of cases) {
    for (const trigger of ['manual', 'refresh', 'watch']) {
      assert.equal(decideRescan({policy, trigger}), expected[trigger], `${policy.rescan} watchLibrary=${policy.watchLibrary} ${trigger}`);
    }
  }
  assert.equal(decideRescan({trigger: 'manual'}), true);
  assert.equal(decideRescan({policy: {}, trigger: 'refresh'}), false);
  assert.equal(decideRescan({policy: {watchLibrary: true}, trigger: 'watch'}), false);
  assert.equal(decideRescan({policy: {watchLibrary: true, rescan: 'never'}, trigger: 'manual'}), true);
  assert.throws(() => decideRescan({policy: {}, trigger: 'scheduled'}), /Invalid rescan trigger/);
  assert.throws(() => decideRescan({policy: {rescan: 'hourly'}, trigger: 'manual'}), /Rescan policy must be always, afterManual, or never/);
});

test('planWatch only reports whether watching is enabled', () => {
  assert.deepEqual(planWatch(), {enabled: false});
  assert.deepEqual(planWatch({watchLibrary: true, rescan: 'afterManual'}), {enabled: true});
  assert.deepEqual(planWatch({watchLibrary: true, rescan: 'never'}), {enabled: true});
  assert.deepEqual(Object.keys(planWatch({watchLibrary: false, rescan: 'always'})), ['enabled']);
  assert.equal(decideRescan({policy: {watchLibrary: true, rescan: 'afterManual'}, trigger: 'refresh'}), false);
  assert.throws(() => planWatch({rescan: 'hourly'}), /Rescan policy must be always, afterManual, or never/);
});

test('library watch settings save the validated policy and ignore a disconnected host', async () => {
  const document = {createElement: tag => new Node(tag)};
  const host = new Node('div');
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const saved = [];
  const panel = renderLibraryWatchSettings(host, {
    policy: {rescan: 'never'},
    onSave(policy) { saved.push(policy); return gate; },
    document
  });
  const nodes = walk(panel);
  assert.match(nodes.map(node => node.textContent).join('\n'), /Watching never deletes, moves, or renames existing files/);
  assert.equal(nodes.find(node => node.textContent === 'Watch library for new files').children.some(node => node.type === 'checkbox'), true);
  const select = nodes.find(node => node.tagName === 'SELECT');
  assert.deepEqual(select.children.map(option => [option.value, option.textContent]), [
    ['always', 'Always rescan after refresh'],
    ['afterManual', 'Rescan only after a manual library refresh'],
    ['never', 'Never automatically rescan']
  ]);
  assert.equal(select.value, 'never');
  assert.equal(nodes.find(node => node.type === 'checkbox').checked, false);
  const form = nodes.find(node => node.tagName === 'FORM');
  const save = nodes.find(node => node.tagName === 'BUTTON');
  nodes.find(node => node.type === 'checkbox').checked = true;
  select.value = 'always';
  const pending = form.onsubmit({preventDefault() {}});
  assert.equal(save.disabled, true);
  assert.deepEqual(saved, [{watchLibrary: true, rescan: 'always'}]);
  await form.onsubmit({preventDefault() {}});
  assert.deepEqual(saved, [{watchLibrary: true, rescan: 'always'}]);
  release();
  await pending;
  assert.equal(save.disabled, false);

  host.isConnected = false;
  select.value = 'afterManual';
  await form.onsubmit({preventDefault() {}});
  assert.deepEqual(saved, [{watchLibrary: true, rescan: 'always'}]);
  assert.equal(save.disabled, false);
});
