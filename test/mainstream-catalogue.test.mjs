import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {importCatalogue} from '../src/catalogue-import.mjs';
import {MetadataStore} from '../src/metadata-store.mjs';

test('mainstream catalogue seed is a valid Magarr catalogue transfer', async () => {
  const catalogue = JSON.parse(await readFile(new URL('../data/mainstream-catalogue.json', import.meta.url), 'utf8'));
  assert.equal(catalogue.format, 'magarr-catalogue');
  assert.equal(catalogue.purpose, 'local-transfer');
  assert.equal(catalogue.redistributionApproved, false);
  assert.ok(catalogue.publications.length >= 6);
  assert.ok(catalogue.issues.length >= 30);
  const store = new MetadataStore(':memory:');
  try {
    const preview = importCatalogue(store, {catalogue});
    assert.equal(preview.conflicts.length, 0);
    assert.equal(preview.additions.length, catalogue.publications.length + catalogue.editions.length + catalogue.issues.length);
    const imported = importCatalogue(store, {catalogue, confirmed: true, previewDigest: preview.previewDigest});
    assert.equal(imported.imported, preview.additions.length);
    assert.equal(store.list('publication').length, catalogue.publications.length);
    assert.equal(store.list('issue').length, catalogue.issues.length);
  } finally {
    store.close();
  }
});
