import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir} from 'node:fs/promises';
import path from 'node:path';
import {defaultQualityDefinitions, validateQualityDefinitions, readQualityDefinitions, saveQualityDefinitions} from '../src/quality-definitions.mjs';

test('quality definitions list the magazine formats and reject an inverted size', () => {
  assert.deepEqual(defaultQualityDefinitions().map(item => item.quality.name), ['PDF', 'EPUB', 'CBZ', 'CBR']);
  const items = defaultQualityDefinitions();
  items[0] = {...items[0], title: 'Magazine PDF', minSize: 2, preferredSize: 30, maxSize: 90};
  assert.equal(validateQualityDefinitions(items)[0].title, 'Magazine PDF');
  items[0] = {...items[0], minSize: 80, preferredSize: 10, maxSize: 90};
  assert.throws(() => validateQualityDefinitions(items), /Minimum size/);
});

test('quality definitions save and restore', async () => {
  await mkdir('runtime/test', {recursive: true});
  const root = await mkdtemp(path.resolve('runtime/test/quality-definitions-'));
  await mkdir(path.join(root, 'runtime'));
  assert.equal((await readQualityDefinitions(root)).revision, 0);
  const changed = defaultQualityDefinitions();
  changed[1] = {...changed[1], title: 'Book', maxSize: 40};
  const saved = await saveQualityDefinitions(root, {items: changed, expectedRevision: 0});
  assert.equal(saved.revision, 1);
  assert.equal((await readQualityDefinitions(root)).items[1].title, 'Book');
  await saveQualityDefinitions(root, {items: defaultQualityDefinitions(), expectedRevision: 1});
  assert.equal((await readQualityDefinitions(root)).items[1].title, 'EPUB');
});
