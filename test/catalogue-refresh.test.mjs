import test from 'node:test';
import assert from 'node:assert/strict';
import {planCatalogueRefresh} from '../src/catalogue-refresh.mjs';

const HOUR = 60 * 60 * 1000;
const CURRENT = 6 * HOUR;
const HISTORIC = 7 * 24 * HOUR;
const NOW = 1_800_000_000_000;

function title(id, extra = {}) {
  return {id, issn: '1234-5678', trackCurrent: true, currentCheckedAt: null, historicCheckedAt: null, ...extra};
}

function keys(plan) {
  return Object.keys(plan);
}

test('first run schedules both current and historic refresh', () => {
  const plan = planCatalogueRefresh({now: NOW, titles: [title('alpha'), title('beta')]});
  assert.deepEqual(plan, {current: ['alpha', 'beta'], historic: ['alpha', 'beta']});
  assert.deepEqual(keys(plan), ['current', 'historic']);
});

test('a fresh check schedules neither current nor historic refresh', () => {
  const plan = planCatalogueRefresh({
    now: NOW,
    titles: [title('fresh', {currentCheckedAt: NOW, historicCheckedAt: NOW}), title('recent', {currentCheckedAt: NOW - CURRENT + 1, historicCheckedAt: NOW - HISTORIC + 1})]
  });
  assert.deepEqual(plan, {current: [], historic: []});
});

test('an issn-less title is scheduled for current only', () => {
  const plan = planCatalogueRefresh({
    now: NOW,
    titles: [title('with-issn'), title('no-issn', {issn: ''}), title('missing-issn', {issn: null}), title('blank-gap', {issn: undefined})]
  });
  assert.deepEqual(plan.current, ['with-issn', 'no-issn', 'missing-issn', 'blank-gap']);
  assert.deepEqual(plan.historic, ['with-issn']);
});

test('trackCurrent false is scheduled for historic only', () => {
  const plan = planCatalogueRefresh({
    now: NOW,
    titles: [title('tracked'), title('untracked', {trackCurrent: false}), title('unset', {trackCurrent: undefined})]
  });
  assert.deepEqual(plan.current, ['tracked']);
  assert.deepEqual(plan.historic, ['tracked', 'untracked', 'unset']);
});

test('custom intervals replace the six-hour and seven-day defaults', () => {
  const hourOld = title('hour-old', {currentCheckedAt: NOW - HOUR, historicCheckedAt: NOW - 2 * 24 * HOUR});
  assert.deepEqual(planCatalogueRefresh({now: NOW, titles: [hourOld]}), {current: [], historic: []});
  assert.deepEqual(
    planCatalogueRefresh({now: NOW, titles: [hourOld], currentIntervalMs: HOUR, historicIntervalMs: 2 * 24 * HOUR}),
    {current: ['hour-old'], historic: ['hour-old']}
  );
  const near = [
    title('exact', {currentCheckedAt: NOW - 1000, historicCheckedAt: NOW - 5000}),
    title('early', {currentCheckedAt: NOW - 999, historicCheckedAt: NOW - 4999})
  ];
  assert.deepEqual(
    planCatalogueRefresh({now: NOW, titles: near, currentIntervalMs: 1000, historicIntervalMs: 5000}),
    {current: ['exact'], historic: ['exact']}
  );
  assert.deepEqual(
    planCatalogueRefresh({
      now: NOW,
      titles: [title('edge', {currentCheckedAt: NOW - CURRENT, historicCheckedAt: NOW - HISTORIC})],
      currentIntervalMs: 0,
      historicIntervalMs: Number.NaN
    }),
    {current: ['edge'], historic: ['edge']}
  );
});

test('mixed titles stay in input order and can appear in both lists', () => {
  const plan = planCatalogueRefresh({
    now: NOW,
    titles: [
      title('historic-only', {trackCurrent: false, historicCheckedAt: NOW - HISTORIC}),
      title('both'),
      title('current-only', {issn: '', currentCheckedAt: NOW - CURRENT}),
      title('neither', {currentCheckedAt: NOW, historicCheckedAt: NOW}),
      title('both-again', {currentCheckedAt: NOW - CURRENT, historicCheckedAt: NOW - HISTORIC})
    ]
  });
  assert.deepEqual(plan.current, ['both', 'current-only', 'both-again']);
  assert.deepEqual(plan.historic, ['historic-only', 'both', 'both-again']);
  assert.equal(JSON.stringify(plan).includes('http'), false);
});
