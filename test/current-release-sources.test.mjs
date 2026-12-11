import test from 'node:test';
import assert from 'node:assert/strict';
import {planCurrentRelease} from '../src/current-release-sources.mjs';

const sourceUrl = 'https://pocketmags.com/birdwatch-magazine';

function plan(overrides = {}) {
  return planCurrentRelease({
    title: 'Birdwatch Magazine',
    issn: '0969-8552',
    issnL: '0969-8552',
    publisher: 'Example Publisher',
    sourceUrl,
    latestIssue: {
      sourceIssueId: 302741,
      coverLabel: 'December 2026',
      onSaleDate: '2026-11-19',
      sourceUrl: sourceUrl + '/december-2026',
    },
    nextIssue: null,
    ...overrides,
  });
}

test('December 2026 cover month stays a month beside a confirmed on-sale date', () => {
  const result = plan();
  assert.deepEqual(result.title, {
    tier: 'current',
    source: 'pocketmags',
    title: 'Birdwatch Magazine',
    issn: '0969-8552',
    issnL: '0969-8552',
    publisher: 'Example Publisher',
    sourceUrl,
  });
  assert.deepEqual(result.issues, [{
    label: 'December 2026',
    source: 'pocketmags',
    cover_precision: 'month',
    cover_date: '2026-12',
    release_status: 'confirmed',
    release_date: '2026-11-19',
    number: null,
    isbn: null,
  }]);
  assert.equal(result.issues[0].cover_date, '2026-12');
  assert.match(result.coverage, /retailer latest-issue record/i);
  assert.match(result.coverage, /not a complete back catalogue/i);
  assert.match(result.coverage, /on-sale date is not a cover date/i);
});

test('unparseable cover label does not invent a month or a day', () => {
  for (const coverLabel of ['Dec-26', 'Dec 2026', '12 December 2026', 'Winter 2026', 'December 2026 ']) {
    const result = plan({
      latestIssue: {coverLabel, onSaleDate: '2026-02-30'},
      nextIssue: {estimatedOnSaleDate: 'yesterday'},
    });
    assert.equal(result.issues.length, 1);
    assert.equal(result.issues[0].label, coverLabel);
    assert.equal(result.issues[0].cover_precision, 'unknown');
    assert.equal(result.issues[0].cover_date, null);
    assert.equal(result.issues[0].release_status, 'unknown');
    assert.equal(result.issues[0].release_date, null);
    assert.equal(JSON.stringify(result.issues[0]).includes('2026-12'), false);
  }
  const missingDate = plan({latestIssue: {coverLabel: 'December 2026', onSaleDate: null}});
  assert.equal(missingDate.issues[0].cover_precision, 'month');
  assert.equal(missingDate.issues[0].cover_date, '2026-12');
  assert.equal(missingDate.issues[0].release_status, 'unknown');
  assert.equal(missingDate.issues[0].release_date, null);
});

test('next issue keeps an estimated on-sale date and drops an invalid one', () => {
  const result = plan({nextIssue: {estimatedOnSaleDate: '2026-12-24'}});
  assert.equal(result.issues.length, 2);
  assert.deepEqual(result.issues[1], {
    label: 'Next issue',
    source: 'pocketmags',
    cover_precision: 'unknown',
    cover_date: null,
    release_status: 'estimated',
    release_date: '2026-12-24',
    number: null,
    isbn: null,
  });
  assert.equal(result.issues[1].cover_precision, 'unknown');
  for (const nextIssue of [null, {}, {estimatedOnSaleDate: '2026-02-30'}, {estimatedOnSaleDate: '2023-02-29'}, {estimatedOnSaleDate: '2026-12-24T00:00:00Z'}]) {
    assert.equal(plan({nextIssue}).issues.length, 1);
  }
  const leap = plan({nextIssue: {estimatedOnSaleDate: '2024-02-29'}});
  assert.equal(leap.issues[1].release_status, 'estimated');
  assert.equal(leap.issues[1].release_date, '2024-02-29');
});

test('missing latest issue, empty title, or a non-pocket source throws', () => {
  const latestIssue = {coverLabel: 'December 2026', onSaleDate: '2026-11-19'};
  for (const input of [
    {title: 'Birdwatch Magazine'},
    {title: 'Birdwatch Magazine', latestIssue: null},
    {title: '', latestIssue},
    {title: '   ', latestIssue},
    {title: 'Birdwatch Magazine', latestIssue, source: 'wikidata'},
    {title: 'Birdwatch Magazine', latestIssue, source: 'issn-portal'},
    {title: 'Birdwatch Magazine', latestIssue, tier: 'historic'},
  ]) assert.throws(() => planCurrentRelease(input), {message: 'invalid_current_release'});
  const accepted = planCurrentRelease({title: 'Birdwatch Magazine', source: 'Pocketmags', latestIssue});
  assert.equal(accepted.title.source, 'pocketmags');
  assert.equal(accepted.title.tier, 'current');
  assert.equal(accepted.title.issn, null);
  assert.equal(accepted.title.issnL, null);
  assert.equal(accepted.title.publisher, null);
});
