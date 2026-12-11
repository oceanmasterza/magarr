import test from 'node:test';
import assert from 'node:assert/strict';
import {planManualSearch} from '../src/manual-source-gate.mjs';

const manual = {
  route: 'manual',
  providers: ['internet-archive', 'annas-archive', 'libgen', 'openbooks'],
  reason: 'No mainstream title with this name is in the local catalogue.'
};

test('a query with no word of two characters is ignored', () => {
  const catalogueHits = [{title: 'Golf Monthly', issn: '0017-1810'}];
  const libraryIssns = ['0017-1810'];
  for (const query of ['', 'g', '!', 'a', '1', '  x  ']) {
    assert.deepEqual(planManualSearch({query, catalogueHits, libraryIssns}), {route: 'ignore'});
  }
});

test('Hemmings Motor News does not match golf, even when its ISSN is in the library', () => {
  const result = planManualSearch({
    query: 'golf',
    catalogueHits: [{title: 'Hemmings Motor News', issn: '0148-4698', issnL: '0148-4698'}, {title: 'Golfing Today', issn: '0148-4698'}],
    libraryIssns: ['0148-4698']
  });
  assert.deepEqual(result, manual);
});

test('Golf Monthly matches golf and stays on the catalogue path', () => {
  const result = planManualSearch({
    query: 'golf',
    catalogueHits: [
      {title: 'Hemmings Motor News', issn: '0148-4698'},
      {title: 'Golf Monthly', issn: '0017-1810'}
    ],
    libraryIssns: []
  });
  assert.deepEqual(result, {route: 'catalogue', hits: [{title: 'Golf Monthly', issn: '0017-1810'}]});
  const accent = planManualSearch({query: 'elite', catalogueHits: [{title: 'Photographie Élite', issn: '5555-5555'}], libraryIssns: []});
  assert.deepEqual(accent, {route: 'catalogue', hits: [{title: 'Photographie Élite', issn: '5555-5555'}]});
});

test('a word-matching hit is marked inLibrary from issn or issnL', () => {
  const result = planManualSearch({
    query: 'golf',
    catalogueHits: [
      {title: 'Golf Monthly', issn: '0017-1810', issnL: '0017-1819'},
      {title: 'Golf World', issn: '4444-4444', issnL: '2222-2222'},
      {title: 'Golf Digest', issn: '7777-7777', issnL: '7777-7777'},
      {title: 'Hemmings Motor News', issn: '0017-1810'}
    ],
    libraryIssns: ['0017-1810', '2222-2222']
  });
  assert.equal(result.route, 'catalogue');
  assert.deepEqual(result.hits, [
    {title: 'Golf Monthly', issn: '0017-1810', issnL: '0017-1819', inLibrary: true},
    {title: 'Golf World', issn: '4444-4444', issnL: '2222-2222', inLibrary: true},
    {title: 'Golf Digest', issn: '7777-7777', issnL: '7777-7777'}
  ]);
});
