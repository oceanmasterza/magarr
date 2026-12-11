import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as historic from '../src/historic-catalogue-sources.mjs';

const {issnResourceUrl, planIssnRecord, planWikidataIdentity, planGoogleVolumes} = historic;
const moduleSource = readFileSync(new URL('../src/historic-catalogue-sources.mjs', import.meta.url), 'utf8');
const issnCoverage = 'Title identity only. Issue dates are not in the free ISSN record.';

test('exports are the historic planners and the module stays local', () => {
  assert.deepEqual(Object.keys(historic).sort(), ['issnResourceUrl', 'planGoogleVolumes', 'planIssnRecord', 'planWikidataIdentity']);
  assert.doesNotMatch(moduleSource, /magazine-catalogue/);
  assert.doesNotMatch(moduleSource, /\bimport\b/);
  assert.doesNotMatch(moduleSource, /\bfetch\s*\(|node:https?|node:net|node:http|undici|XMLHttpRequest/i);
  assert.doesNotMatch(moduleSource, /search/i);
});

test('issnResourceUrl returns the free ISSN record for a valid checksum', () => {
  assert.equal(issnResourceUrl('0027-9358'), 'https://issn.org/resource/ISSN/0027-9358?format=json');
  assert.equal(issnResourceUrl(' 0028-0836 '), 'https://issn.org/resource/ISSN/0028-0836?format=json');
  assert.equal(issnResourceUrl('0000-006X'), 'https://issn.org/resource/ISSN/0000-006X?format=json');
  for (const issn of [null, undefined, '', '00279358', '0027-9359', '0000-006x', 'ISSN 0027-9358', '1234-5678']) {
    assert.throws(() => issnResourceUrl(issn), {message: 'invalid_issn'});
  }
});

test('ISSN record plans title identity and zero issues', () => {
  const suppliedIssues = [{publishedDate: '2016-07-01', cover_precision: 'day'}];
  const record = {
    issn: '0027-9358',
    issnL: '0028-0836',
    keyTitle: 'National geographic',
    title: 'Ignored title',
    country: 'US',
    medium: 'Print',
    url: 'https://issn.org/resource/ISSN/0027-9358?format=json',
    issues: suppliedIssues,
  };
  assert.deepEqual(planIssnRecord(record), {
    tier: 'historic',
    source: 'issn-portal',
    title: 'National geographic',
    issn: '0027-9358',
    issnL: '0028-0836',
    country: 'US',
    medium: 'Print',
    sourceUrl: 'https://issn.org/resource/ISSN/0027-9358?format=json',
    issues: [],
    coverage: issnCoverage,
  });
  assert.equal(suppliedIssues.length, 1);
  assert.deepEqual(planIssnRecord({issn: '0027-9358', title: 'National Geographic'}), {
    tier: 'historic',
    source: 'issn-portal',
    title: 'National Geographic',
    issn: '0027-9358',
    issnL: null,
    country: null,
    medium: null,
    sourceUrl: 'https://issn.org/resource/ISSN/0027-9358?format=json',
    issues: [],
    coverage: issnCoverage,
  });
  assert.match(planIssnRecord({issn: '0027-9358', keyTitle: 'Keyed'}).coverage, /title identity only/i);
  assert.match(issnCoverage, /issue dates are not in the free ISSN record/i);
  for (const input of [
    null,
    {},
    {title: 'National Geographic'},
    {issn: '1234-5678', title: 'National Geographic'},
    {issn: '0027-9358', issnL: '1234-5678', title: 'National Geographic'},
  ]) assert.throws(() => planIssnRecord(input), {message: 'invalid_issn_record'});
});

test('Wikidata identity keeps the first valid ISSN and no invented issues', () => {
  const publishers = [{value: 'Q1398592'}];
  const candidate = {
    title: 'Nature',
    issns: [{value: '1234-5678'}, {value: '0028-0836'}, {value: '0027-9358'}],
    issnL: [{value: 'nope'}, {value: '0028-0836'}],
    sourceUrl: 'https://www.wikidata.org/wiki/Q180445',
    publishers,
    issues: [{title: 'Invented issue', publishedDate: '2020-01-01'}],
  };
  const row = planWikidataIdentity(candidate);
  assert.deepEqual(row, {
    tier: 'historic',
    source: 'wikidata',
    title: 'Nature',
    issn: '0028-0836',
    issnL: '0028-0836',
    sourceUrl: 'https://www.wikidata.org/wiki/Q180445',
    publishers: [{value: 'Q1398592'}],
    issues: [],
    coverage: 'Title identity only.',
  });
  publishers[0].value = 'changed';
  assert.equal(row.publishers[0].value, 'Q1398592');
  assert.equal(candidate.issues.length, 1);
  assert.deepEqual(planWikidataIdentity({
    title: 'Unnumbered',
    issns: [{value: '1234-5678'}],
    issnL: [],
    sourceUrl: 'https://www.wikidata.org/wiki/Q1',
  }), {
    tier: 'historic',
    source: 'wikidata',
    title: 'Unnumbered',
    issn: null,
    issnL: null,
    sourceUrl: 'https://www.wikidata.org/wiki/Q1',
    publishers: [],
    issues: [],
    coverage: 'Title identity only.',
  });
  assert.throws(() => planWikidataIdentity({issns: [{value: '0028-0836'}]}), {message: 'invalid_wikidata_identity'});
});

test('Google volume dates keep month precision and accept only real days', () => {
  const planned = planGoogleVolumes([
    {title: 'National Geographic', publishedDate: '1999', id: 'year', sourceUrl: 'https://books.google.com/books?id=year'},
    {title: 'National Geographic', publishedDate: '2016-07', id: 'month', sourceUrl: 'https://books.google.com/books?id=month'},
    {title: 'National Geographic', publishedDate: '2016-07-18', id: 'day', sourceUrl: 'https://books.google.com/books?id=day'},
    {title: 'National Geographic', publishedDate: '2016-02-31', id: 'bogus', sourceUrl: 'https://books.google.com/books?id=bogus'},
    {title: 'National Geographic', publishedDate: '2016-04-31', id: 'april', sourceUrl: 'https://books.google.com/books?id=april'},
    {title: 'Leap issue', publishedDate: '2020-02-29', id: 'leap', sourceUrl: 'https://books.google.com/books?id=leap'},
    {title: 'Common year', publishedDate: '2019-02-29', id: 'common', sourceUrl: 'https://books.google.com/books?id=common'},
    {title: 'Century', publishedDate: '1900-02-29', id: 'century', sourceUrl: 'https://books.google.com/books?id=century'},
  ]);
  assert.deepEqual(planned, {
    tier: 'historic',
    source: 'google-books',
    issues: [
      {id: 'year', title: 'National Geographic', sourceUrl: 'https://books.google.com/books?id=year', publishedDate: '1999', coverDate: '1999', cover_precision: 'year'},
      {id: 'month', title: 'National Geographic', sourceUrl: 'https://books.google.com/books?id=month', publishedDate: '2016-07', coverDate: '2016-07', cover_precision: 'month'},
      {id: 'day', title: 'National Geographic', sourceUrl: 'https://books.google.com/books?id=day', publishedDate: '2016-07-18', coverDate: '2016-07-18', cover_precision: 'day'},
      {id: 'bogus', title: 'National Geographic', sourceUrl: 'https://books.google.com/books?id=bogus', publishedDate: '2016-02-31', coverDate: null, cover_precision: 'unknown'},
      {id: 'april', title: 'National Geographic', sourceUrl: 'https://books.google.com/books?id=april', publishedDate: '2016-04-31', coverDate: null, cover_precision: 'unknown'},
      {id: 'leap', title: 'Leap issue', sourceUrl: 'https://books.google.com/books?id=leap', publishedDate: '2020-02-29', coverDate: '2020-02-29', cover_precision: 'day'},
      {id: 'common', title: 'Common year', sourceUrl: 'https://books.google.com/books?id=common', publishedDate: '2019-02-29', coverDate: null, cover_precision: 'unknown'},
      {id: 'century', title: 'Century', sourceUrl: 'https://books.google.com/books?id=century', publishedDate: '1900-02-29', coverDate: null, cover_precision: 'unknown'},
    ],
    coverage: 'Historical volume dates, not a live newsstand feed.',
  });
  const month = planned.issues.find(issue => issue.id === 'month');
  assert.equal(month.cover_precision, 'month');
  assert.equal(month.coverDate, '2016-07');
  assert.equal(month.publishedDate, '2016-07');
  assert.equal(JSON.stringify(planned).includes('2016-07-01'), false);
  assert.equal(JSON.stringify(planned).includes('1999-01-01'), false);
  assert.equal(planned.issues.every(issue => issue.tier === undefined), true);
});

test('Google volume plans stay on the historic parent', () => {
  assert.deepEqual(planGoogleVolumes([]), {
    tier: 'historic',
    source: 'google-books',
    issues: [],
    coverage: 'Historical volume dates, not a live newsstand feed.',
  });
  const built = planGoogleVolumes([{title: 'Example', publishedDate: '2016-07', id: 'abc_12'}]);
  assert.equal(built.issues[0].sourceUrl, 'https://books.google.com/books?id=abc_12');
  assert.equal(built.issues[0].cover_precision, 'month');
  assert.equal(built.tier, 'historic');
  assert.throws(() => planGoogleVolumes({items: []}), {message: 'invalid_google_volumes'});
});
