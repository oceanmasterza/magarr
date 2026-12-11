import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { MagazineCatalogue } from '../src/magazine-catalogue.mjs';

function open() {
  const db = new DatabaseSync(':memory:');
  return { db, catalogue: new MagazineCatalogue(db) };
}

function title(overrides = {}) {
  return { id: 'golf-digest', title: 'Golf Digest', tier: 'current', source: 'test', ...overrides };
}

test('upsert and search', () => {
  const { db, catalogue } = open();
  try {
    catalogue.upsertTitle(title({ id: 'older', title: 'Golf Monthly', updatedAt: '2020-01-01T00:00:00.000Z' }));
    catalogue.upsertTitle(title({ id: 'newer', title: 'Golf Weekly', publisher: 'Test Press', country: 'US', language: 'en', updatedAt: '2024-01-01T00:00:00.000Z' }));
    catalogue.upsertTitle(title({ id: 'newer', title: 'Golf Weekly International', publisher: 'Test Press', country: 'US', language: 'en', tier: 'historic', source: 'edit', updatedAt: '2025-01-01T00:00:00.000Z' }));
    catalogue.upsertTitle(title({ id: 'cote', title: 'Côte Cuisine', updatedAt: '2023-01-01T00:00:00.000Z' }));
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM catalogue_titles').get().n, 3);
    assert.deepEqual(catalogue.searchTitles('golf').map(item => item.id), ['newer', 'older']);
    assert.equal(catalogue.searchTitles('GOLF')[0].title, 'Golf Weekly International');
    assert.equal(catalogue.searchTitles('weekly international')[0].id, 'newer');
    assert.equal(catalogue.searchTitles('côte')[0].id, 'cote');
    assert.equal(catalogue.searchTitles('cote')[0].id, 'cote');
    assert.deepEqual(catalogue.searchTitles(''), []);
    assert.deepEqual(catalogue.searchTitles('g'), []);
    assert.deepEqual(catalogue.searchTitles('g!'), []);
    assert.deepEqual(catalogue.searchTitles(' '), []);
    assert.equal(catalogue.searchTitles('golf')[0].tier, 'historic');
    assert.equal(catalogue.searchTitles('golf')[0].publisher, 'Test Press');
  } finally { db.close(); }
});

test('golf does not return a title that lacks that word', () => {
  const { db, catalogue } = open();
  try {
    catalogue.upsertTitle(title({ id: 'digest', title: 'Golf Digest', updatedAt: '2024-02-01T00:00:00.000Z' }));
    catalogue.upsertTitle(title({ id: 'golfer', title: 'Regional Golfer', updatedAt: '2024-06-01T00:00:00.000Z' }));
    catalogue.upsertTitle(title({ id: 'time', title: 'Time', updatedAt: '2024-07-01T00:00:00.000Z' }));
    catalogue.upsertTitle(title({ id: 'golfing', title: 'Algorithmic Golfing Today', updatedAt: '2024-08-01T00:00:00.000Z' }));
    const found = catalogue.searchTitles('golf');
    assert.deepEqual(found.map(item => item.id), ['digest']);
    assert.equal(found.some(item => !tokensOf(item.title).includes('golf')), false);
  } finally { db.close(); }
});

test('month cover date is stored as month', () => {
  const { db, catalogue } = open();
  try {
    catalogue.upsertTitle(title({ id: 'mag', title: 'Monthly Magazine' }));
    const issue = catalogue.upsertIssue({
      id: 'mag-2024-01', titleId: 'mag', label: 'January 2024', coverDate: '2024-01', coverPrecision: 'month', releaseStatus: 'unknown', source: 'test',
    });
    assert.equal(issue.coverPrecision, 'month');
    assert.equal(issue.coverDate, '2024-01');
    const stored = db.prepare('SELECT cover_date, cover_precision FROM catalogue_issues WHERE id=?').get('mag-2024-01');
    assert.equal(stored.cover_date, '2024-01');
    assert.equal(stored.cover_precision, 'month');
    const year = catalogue.upsertIssue({
      id: 'mag-2020', titleId: 'mag', label: '2020', coverDate: '2020', coverPrecision: 'year', releaseStatus: 'unknown', source: 'test',
    });
    assert.equal(year.coverDate, '2020');
    assert.equal(year.coverPrecision, 'year');
    const day = catalogue.upsertIssue({
      id: 'mag-day', titleId: 'mag', label: '15 January 2024', coverDate: '2024-01-15', coverPrecision: 'day', releaseStatus: 'confirmed', releaseDate: '2024-01-15', source: 'test',
    });
    assert.equal(day.coverDate, '2024-01-15');
    assert.equal(day.coverPrecision, 'day');
    assert.equal(day.releaseDate, '2024-01-15');
    assert.throws(() => catalogue.upsertIssue({
      id: 'mag-bad-day', titleId: 'mag', label: 'Not a day', coverDate: '2024-02-30', coverPrecision: 'day', releaseStatus: 'unknown', source: 'test',
    }), /calendar day/);
    assert.throws(() => catalogue.upsertIssue({
      id: 'mag-promoted', titleId: 'mag', label: 'Do not promote', coverDate: '2024-01-15', coverPrecision: 'month', releaseStatus: 'unknown', source: 'test',
    }), /precision/);
    assert.throws(() => catalogue.upsertIssue({
      id: 'mag-estimated', titleId: 'mag', label: 'Estimated', coverDate: '2024-03', coverPrecision: 'month', releaseStatus: 'estimated', releaseDate: '2024-03', source: 'test',
    }), /release date/);
    assert.equal(db.prepare('SELECT id FROM catalogue_issues WHERE id=?').get('mag-promoted') ?? null, null);
    assert.equal(catalogue.issuesFor('mag').some(item => item.coverPrecision === 'day' && item.coverDate === '2024-01'), false);
    const listed = catalogue.issuesFor('mag').find(item => item.id === 'mag-2024-01');
    assert.equal(listed.coverPrecision, 'month');
    assert.equal(listed.coverDate, '2024-01');
  } finally { db.close(); }
});

test('invalid ISSN is rejected', () => {
  const { db, catalogue } = open();
  try {
    assert.equal(catalogue.hasIssn('0028-0836'), false);
    assert.equal(catalogue.titleByIssn('0028-0836'), null);
    const saved = catalogue.upsertTitle(title({ id: 'nature', title: 'Nature', issn: '0028-0836', issnL: '1234-561x' }));
    assert.equal(saved.issn, '0028-0836');
    assert.equal(saved.issnL, '1234-561X');
    assert.equal(catalogue.hasIssn('0028-0836'), true);
    assert.equal(catalogue.hasIssn('1234561X'), true);
    assert.equal(catalogue.titleByIssn('0028-0836').id, 'nature');
    assert.equal(catalogue.titleByIssn('1234-561X').id, 'nature');
    assert.throws(() => catalogue.upsertTitle(title({ id: 'bad', title: 'Broken ISSN Monthly', issn: '1234-5678' })), /ISSN/);
    assert.equal(catalogue.hasIssn('1234-5678'), false);
    assert.equal(catalogue.searchTitles('broken').length, 0);
    assert.throws(() => catalogue.upsertTitle(title({ id: 'weekly', title: 'Weekly', tier: 'weekly' })), /tier/);
  } finally { db.close(); }
});

test('issue cannot be inserted for an unknown title', () => {
  const { db, catalogue } = open();
  try {
    assert.throws(() => catalogue.upsertIssue({
      id: 'issue-1', titleId: 'missing', label: 'January', coverPrecision: 'unknown', releaseStatus: 'unknown', source: 'test',
    }), /does not exist/);
    assert.deepEqual(catalogue.issuesFor('missing'), []);
    catalogue.upsertTitle(title({ id: 'known', title: 'Known Magazine' }));
    const issue = catalogue.upsertIssue({
      id: 'issue-1', titleId: 'known', label: 'January', coverPrecision: 'month', coverDate: '2024-01', releaseStatus: 'confirmed', releaseDate: '2024-01-15', number: '12', source: 'publisher',
    });
    assert.equal(issue.titleId, 'known');
    assert.equal(issue.isbn, null);
    assert.equal(db.prepare('SELECT isbn FROM catalogue_issues WHERE id=?').get('issue-1').isbn, null);
    const updated = catalogue.upsertIssue({
      id: 'issue-1', titleId: 'known', label: 'February', coverPrecision: 'month', coverDate: '2024-02', releaseStatus: 'estimated', releaseDate: '2024-02-02', isbn: '978-0-306-40615-7', source: 'publisher',
    });
    assert.equal(updated.label, 'February');
    assert.equal(updated.coverDate, '2024-02');
    assert.equal(updated.coverPrecision, 'month');
    assert.equal(updated.isbn, '978-0-306-40615-7');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM catalogue_issues').get().n, 1);
    assert.deepEqual(catalogue.issuesFor('known').map(item => item.id), ['issue-1']);
    assert.throws(() => catalogue.upsertIssue({
      id: 'issue-2', titleId: 'known', label: 'Bad ISBN', coverPrecision: 'unknown', releaseStatus: 'unknown', isbn: '123', source: 'test',
    }), /ISBN/);
  } finally { db.close(); }
});

test('search returns at most 25 titles', () => {
  const { db, catalogue } = open();
  try {
    for (let i = 0; i < 30; i++) {
      const n = String(i).padStart(2, '0');
      catalogue.upsertTitle(title({
        id: `golf-${n}`,
        title: `Golf Series ${n}`,
        updatedAt: `2024-01-${String(i + 1).padStart(2, '0')}T00:00:00.000Z`,
      }));
    }
    const found = catalogue.searchTitles('golf');
    assert.equal(found.length, 25);
    assert.equal(found[0].id, 'golf-29');
    assert.equal(found.at(-1).id, 'golf-05');
    assert.equal(found.some(item => item.id === 'golf-00'), false);
  } finally { db.close(); }
});

function tokensOf(value) {
  return String(value || '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
}
