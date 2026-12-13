import test from 'node:test';
import assert from 'node:assert/strict';
import {identifyFile} from '../src/file-identity.mjs';

const golf = {
  id: 'issue-golf',
  publicationId: 'pub-golf',
  publicationTitle: 'Golf Monthly',
  aliases: [],
  coverDate: '2026-12',
  datePrecision: 'month',
  number: '412',
  issn: '0028-0836',
  isbn: '978-0-306-40615-7',
  pages: 148,
  kind: 'regular',
};
const hemmings = {
  id: 'issue-hemmings',
  publicationId: 'pub-hemmings',
  publicationTitle: 'Hemmings Motor News',
  aliases: [],
  coverDate: '2026-12',
  datePrecision: 'month',
  number: '12',
  pages: 200,
};

test('filename and PDF title agreeing on the same issue are accepted', () => {
  const result = identifyFile({
    name: 'Golf Monthly December 2026.pdf',
    text: 'Title: Golf Monthly December 2026\nPages: 148\n',
    issues: [golf, hemmings],
  });
  assert.equal(result.decision, 'accept');
  assert.equal(result.issueId, 'issue-golf');
  assert.equal(result.signals.includes('filename-date'), true);
  assert.equal(result.signals.includes('metadata-date'), true);
  assert.equal(result.signals.includes('pages'), true);
});

test('a filename alone is left for review', () => {
  const result = identifyFile({name: 'Golf Monthly December 2026.pdf', text: '', issues: [{...golf, pages: null}]});
  assert.equal(result.decision, 'review');
  assert.equal(result.reasons.includes('single-signal'), true);
});

test('a unique ISBN in the file and the filename is accepted', () => {
  const result = identifyFile({
    name: 'Golf Monthly December 2026 ISBN 9780306406157.pdf',
    text: 'Keywords: ISBN 978-0-306-40615-7\n',
    issues: [golf, hemmings],
  });
  assert.equal(result.decision, 'accept');
  assert.equal(result.issueId, 'issue-golf');
  assert.equal(result.signals.includes('isbn'), true);
});

test('an ISBN that disagrees with the filename title is not accepted', () => {
  const result = identifyFile({
    name: 'Hemmings Motor News December 2026.pdf',
    text: 'Title: Hemmings Motor News December 2026\nKeywords: ISBN 9780306406157\n',
    issues: [golf, hemmings],
  });
  assert.equal(result.decision, 'review');
  assert.equal(result.issueId === 'issue-golf', false);
});

test('page count disagreement blocks an otherwise agreeing match', () => {
  const result = identifyFile({
    name: 'Golf Monthly December 2026.pdf',
    text: 'Title: Golf Monthly December 2026\nPages: 90\n',
    issues: [golf],
  });
  assert.equal(result.decision, 'review');
});

test('an ISSN plus the cover month and PDF title can identify the issue', () => {
  const result = identifyFile({
    name: 'Golf Monthly 0028-0836 December 2026.pdf',
    text: 'Title: Golf Monthly December 2026\nISSN: 0028-0836\n',
    issues: [{...golf, isbn: null, pages: null}],
  });
  assert.equal(result.decision, 'accept');
  assert.equal(result.issueId, 'issue-golf');
});

test('a pack filename is not assigned to one issue', () => {
  const result = identifyFile({
    name: 'Golf Monthly 2024 full year collection.pdf',
    text: 'Title: Golf Monthly December 2026\n',
    issues: [golf],
  });
  assert.equal(result.decision, 'review');
  assert.deepEqual(result.reasons, ['pack-requires-review']);
});

test('an unrecognized title stays unknown', () => {
  const result = identifyFile({name: 'Obscure Quarterly March 2020.pdf', text: 'Title: Obscure Quarterly March 2020\n', issues: [golf]});
  assert.equal(result.decision, 'unknown');
  assert.equal(result.issueId, null);
});
