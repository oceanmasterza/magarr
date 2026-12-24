import test from 'node:test';
import assert from 'node:assert/strict';
import {coverDate} from '../src/publisher-issues.mjs';

const now = Date.UTC(2026, 11, 25);
const date = label => coverDate(label, now);
const month = value => ({coverDate: value, datePrecision: 'month'});
const unknown = {coverDate: null, datePrecision: 'unknown'};

test('a full cover label keeps the precision it states', () => {
  assert.deepEqual(date('March 2026'), month('2026-03'));
  assert.deepEqual(date('14 March 2026'), {coverDate: '2026-03-14', datePrecision: 'day'});
  assert.deepEqual(date('31 February 2026'), unknown);
});

test('a retailer\'s short label is a month and a year', () => {
  assert.deepEqual(date('Feb-26'), month('2026-02'));
  assert.deepEqual(date('Dec-26'), month('2026-12'));
  assert.deepEqual(date('May-27'), month('2027-05'));
  assert.deepEqual(date('Mar 2026'), month('2026-03'));
  assert.deepEqual(date('Sept. 2026'), month('2026-09'));
  assert.deepEqual(date(' Jan 2027 '), month('2027-01'));
});

test('a two-digit year more than two years ahead belongs to the last century', () => {
  assert.deepEqual(date('Jun-98'), month('1998-06'));
  assert.deepEqual(date('Jan-28'), month('2028-01'));
  assert.deepEqual(date('Jan-29'), month('1929-01'));
});

test('a label that is not a date stays undated', () => {
  for (const label of ['Spring 2026', 'Issue 12', 'Marc 2026', '26 Feb-26', 'Feb-2026', 'Special', '', null, undefined, 12]) assert.deepEqual(date(label), unknown, String(label));
});
