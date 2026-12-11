import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'fs';
import {compareFileDate} from '../src/file-date-report.mjs';

const UNKNOWN = 'File modified date could not be compared with the cover date. The file was not changed.';
const MATCH = 'File modified date agrees with the cover date at the recorded precision. The file was not changed.';
const DIFFERS = 'File modified date does not agree with the cover date. The file was not changed.';

test('missing file time, missing cover date, or unknown precision does not compare', () => {
  const cases = [
    {fileModifiedAt: null, coverDate: '2024-06-15', coverPrecision: 'day'},
    {fileModifiedAt: '2024-06-15T12:00:00.000Z', coverDate: null, coverPrecision: 'day'},
    {fileModifiedAt: '2024-06-15T12:00:00.000Z', coverDate: '2024-06-15', coverPrecision: 'unknown'},
    {fileModifiedAt: null, coverDate: null, coverPrecision: 'unknown'},
    {coverDate: '2024', coverPrecision: 'year'},
    {fileModifiedAt: 'not-a-timestamp', coverDate: '2024', coverPrecision: 'year'},
    {fileModifiedAt: '2024-06-15T12:00:00.000Z', coverDate: '2024-06-15', coverPrecision: 'season'}
  ];
  for (const input of cases) {
    const result = compareFileDate(input);
    assert.deepEqual(result, {status: 'unknown', note: UNKNOWN});
    assert.match(result.note, /The file was not changed\./);
    assert.deepEqual(Object.keys(result), ['status', 'note']);
  }
});

test('day precision compares the UTC calendar date', () => {
  assert.deepEqual(compareFileDate({fileModifiedAt: '2024-06-15T00:00:00.000Z', coverDate: '2024-06-15', coverPrecision: 'day'}), {status: 'match', note: MATCH});
  assert.deepEqual(compareFileDate({fileModifiedAt: '2024-06-15T23:59:59.999Z', coverDate: '2024-06-15', coverPrecision: 'day'}), {status: 'match', note: MATCH});
  assert.deepEqual(compareFileDate({fileModifiedAt: '2024-06-14T23:30:00.000Z', coverDate: '2024-06-14', coverPrecision: 'day'}), {status: 'match', note: MATCH});
  assert.deepEqual(compareFileDate({fileModifiedAt: '2024-06-16T01:00:00+02:00', coverDate: '2024-06-15', coverPrecision: 'day'}), {status: 'match', note: MATCH});
  assert.deepEqual(compareFileDate({fileModifiedAt: '2024-06-16T00:00:00.000Z', coverDate: '2024-06-15', coverPrecision: 'day'}), {status: 'differs', note: DIFFERS});
  assert.deepEqual(compareFileDate({fileModifiedAt: '2024-06-15T01:00:00+02:00', coverDate: '2024-06-15', coverPrecision: 'day'}), {status: 'differs', note: DIFFERS});
});

test('month precision compares the UTC year and month only', () => {
  assert.deepEqual(compareFileDate({fileModifiedAt: '2024-06-01T00:00:00.000Z', coverDate: '2024-06', coverPrecision: 'month'}), {status: 'match', note: MATCH});
  assert.deepEqual(compareFileDate({fileModifiedAt: '2024-06-30T23:59:59.999Z', coverDate: '2024-06', coverPrecision: 'month'}), {status: 'match', note: MATCH});
  assert.deepEqual(compareFileDate({fileModifiedAt: '2024-05-31T23:30:00.000Z', coverDate: '2024-05', coverPrecision: 'month'}), {status: 'match', note: MATCH});
  assert.deepEqual(compareFileDate({fileModifiedAt: '2024-07-01T01:00:00+02:00', coverDate: '2024-06', coverPrecision: 'month'}), {status: 'match', note: MATCH});
  assert.deepEqual(compareFileDate({fileModifiedAt: '2024-07-01T00:00:00.000Z', coverDate: '2024-06', coverPrecision: 'month'}), {status: 'differs', note: DIFFERS});
  assert.deepEqual(compareFileDate({fileModifiedAt: '2024-06-01T00:30:00+02:00', coverDate: '2024-06', coverPrecision: 'month'}), {status: 'differs', note: DIFFERS});
  assert.deepEqual(compareFileDate({fileModifiedAt: '2023-06-15T12:00:00.000Z', coverDate: '2024-06', coverPrecision: 'month'}), {status: 'differs', note: DIFFERS});
});

test('year precision compares the UTC year only', () => {
  assert.deepEqual(compareFileDate({fileModifiedAt: '2024-01-01T00:00:00.000Z', coverDate: '2024', coverPrecision: 'year'}), {status: 'match', note: MATCH});
  assert.deepEqual(compareFileDate({fileModifiedAt: '2024-12-31T23:59:59.999Z', coverDate: '2024', coverPrecision: 'year'}), {status: 'match', note: MATCH});
  assert.deepEqual(compareFileDate({fileModifiedAt: '2024-12-31T23:30:00.000Z', coverDate: '2024', coverPrecision: 'year'}), {status: 'match', note: MATCH});
  assert.deepEqual(compareFileDate({fileModifiedAt: '2025-01-01T00:30:00+02:00', coverDate: '2024', coverPrecision: 'year'}), {status: 'match', note: MATCH});
  assert.deepEqual(compareFileDate({fileModifiedAt: '2025-01-01T00:00:00.000Z', coverDate: '2024', coverPrecision: 'year'}), {status: 'differs', note: DIFFERS});
  assert.deepEqual(compareFileDate({fileModifiedAt: '2024-01-01T00:30:00+02:00', coverDate: '2024', coverPrecision: 'year'}), {status: 'differs', note: DIFFERS});
});

test('module source does not import or mention filesystem removal', () => {
  const source = readFileSync(new URL('../src/file-date-report.mjs', import.meta.url), 'utf8');
  assert.equal(source.includes('export function compareFileDate'), true);
  for (const term of ['node:fs', 'unlink', 'rename']) assert.equal(source.includes(term), false, term);
});
