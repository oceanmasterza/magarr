import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseRelease, parseCoverDate, resolveRelease, previewPath, safeSegment } from '../src/matcher.mjs';
import { assertTorrentOperationAllowed, torrentLifecyclePlan, validatePolicy } from '../src/retention.mjs';
import { openCatalogue, observationId, persistAssessment } from '../src/catalogue.mjs';

const issues = JSON.parse(readFileSync(new URL('../data/verified-issues.json', import.meta.url))).issues;
const policy = JSON.parse(readFileSync(new URL('../config/pilot-policy.json', import.meta.url)));
const release = title => ({ title, indexerId: 49, size: 1024, seeders: 3 });

for (const [title, expected] of [
  ['New Scientist - 28 November 2026 [ENG / PDF]', '2026-11-28'],
  ['BBC Good Food UK - 2024 March [ENG / PDF]', '2024-03'],
  ['The MagPi Magazine 2025 02 [ENG / PDF]', '2025-02'],
  ['BBC Good Food Middle East - July-August 2025', '2025-07/2025-08'],
  ['The MagPi - February 2024 [ENG / PDF]', '2024-02']
]) test(`cover date: ${title}`, () => assert.equal(parseCoverDate(title).value, expected));

test('season, holiday and invalid day never invent an exact date', () => {
  for (const title of ['BBC Science Focus Summer 2025', 'BBC History Christmas 2025', 'New Scientist 31 February 2025', 'The Economist January 11-17 2025']) assert.equal(parseCoverDate(title).value, null);
});

for (const title of [
  'The Magpie Society: One for Sorrow [ENG / EPUB]',
  'National Geographic Kids UK - Issue 248 2025 [ENG / PDF]',
  'National Geographic Traveller UK November 2025 [ENG / PDF]',
  'BBC History Revealed Issue 129 January 2024 [ENG / PDF]',
  'Digital Camera User Issue 7 September 2023 [ENG / PDF]',
  'The Economist Audio Edition January 2025',
  'National Geographic S01E01 HDTV x265',
  'National Geographic No.596 2026 [SPANISH / PDF]'
]) test(`reject misleading result: ${title}`, () => assert.equal(resolveRelease(release(title), issues).decision, 'rejected'));

test('number and date agree with publisher catalogue', () => {
  const r = resolveRelease(release('The MagPi - Issue 138, February 2024 by Raspberry Pi Press [ENG / PDF]'), issues);
  assert.equal(r.issueId, 'magpi-en-138'); assert.equal(r.decision, 'catalogue-matched');
  assert.equal(r.autoDownload, false); assert.equal(r.payloadVerified, false);
});
test('conflicting number and date go to review', () => {
  const r = resolveRelease(release('The MagPi Issue 138 January 2024 [ENG / PDF]'), issues);
  assert.equal(r.decision, 'review'); assert.equal(r.issueId, null);
});
test('US and UK never merge', () => assert.equal(resolveRelease(release('PC Gamer USA December 2025 [ENG / PDF]'), issues, { edition: 'UK' }).decision, 'rejected'));
test('conflicting editions require review', () => assert.equal(resolveRelease(release('PC Gamer UK USA December 2025 [ENG / PDF]'), issues).decision, 'review'));
test('packs remain review even when a verified issue is named', () => assert.equal(resolveRelease(release('The MagPi Issue 138 February 2024 Full Year Pack [ENG / PDF]'), issues).decision, 'review'));
test('publisher attribution does not turn a regular issue into an annual', () => assert.equal(parseRelease(release('PC Gamer US Issue No.378 2024 by PC Gamer Annual US [ENG / PDF]')).kind, 'regular'));
test('VIP remains access-unverified even for a catalogue match', () => assert.ok(resolveRelease(release('The MagPi Issue 138 February 2024 [ENG / PDF] [VIP]'), issues).reasons.includes('VIP-access-unverified')));
test('missing language prevents a confirmed catalogue match', () => assert.equal(resolveRelease(release('The MagPi Issue 138 February 2024'), issues).decision, 'review'));
test('unknown issue numbers do not become catalogue records', () => assert.equal(resolveRelease(release('PC Gamer US Issue 417 2026 [ENG / PDF]'), issues).issueId, null));
test('issue number cannot override a conflicting year', () => assert.equal(resolveRelease(release('The MagPi Issue 138 2025 [ENG / PDF]'), issues).decision, 'review'));
test('combined issue numbers do not match just their first issue', () => assert.equal(resolveRelease(release('The MagPi Issues 137-138 [ENG / PDF]'), issues).decision, 'review'));
test('supplement never silently replaces its parent issue', () => assert.equal(resolveRelease(release('The MagPi Issue 138 February 2024 Supplement [ENG / PDF]'), issues).decision, 'review'));
test('contradictory language labels cannot establish an English match', () => assert.equal(resolveRelease(release('The MagPi Italian Issue 138 February 2024 [ENG / PDF]'), issues).decision, 'rejected'));

test('previewPath sanitizes reserved names, traversal and forbidden characters', () => {
  const libraryRoot = process.platform === 'win32' ? 'C:\\Library' : '/tmp/magarr-library';
  const output = previewPath(libraryRoot, '..\\CON:<test>', { id: 'x', edition: '..\\US', coverLabel: '../January:2024', coverDate: '2024-01' });
  assert.ok(output.startsWith(libraryRoot + (process.platform === 'win32' ? '\\' : '/')));
  assert.equal(safeSegment('CON'), '_CON');
  assert.equal(safeSegment('..'), 'Unknown');
  assert.throws(() => previewPath('relative', 'Title', issues[0]));
  assert.throws(() => previewPath(libraryRoot, 'Title', issues[0], '../pdf'));
});
test('stable IDs prevent filename collisions for same cover label', () => {
  const libraryRoot = process.platform === 'win32' ? 'C:\\Library' : '/tmp/magarr-library';
  assert.notEqual(previewPath(libraryRoot, 'MagPi', issues[0]), previewPath(libraryRoot, 'MagPi', { ...issues[0], id: 'other' }));
});
test('retention policy fails closed if changed to delete or stop seeding', () => {
  validatePolicy(policy);
  for (const change of [{deleteTorrent:true},{deleteSourceFiles:true},{seedingTimeLimit:60},{importMode:'move'},{stopSeedingAfterImport:true},{mode:'live'}]) assert.throws(() => validatePolicy({...policy,...change}));
});
test('every supported lifecycle event retains torrent and source', () => {
  for (const event of ['imported','upgraded','failed','unmonitored','duplicate','rejected','removed-from-library']) {
    const p = torrentLifecyclePlan(event); assert.equal(p.torrentAction, 'retain'); assert.equal(p.sourceAction, 'retain'); assert.equal(p.stopSeeding, false);
  }
});
test('removal and destructive operations are unavailable', () => {
  for (const action of ['delete','remove','stop','move','/api/v2/torrents/delete','DELETE','cleanup-source']) assert.throws(() => assertTorrentOperationAllowed(action));
  assertTorrentOperationAllowed('inspect');
});
test('catalogue reruns are idempotent and retain first-seen evidence', () => {
  const db = openCatalogue(':memory:');
  const r = release('The MagPi Issue 138 February 2024 [ENG / PDF]');
  const d = { observationId: observationId(r), ...r, ...resolveRelease(r, issues) };
  assert.deepEqual(persistAssessment(db, issues, [d,d], '2026-12-02T00:00:00Z'), {issues:issues.length, observations:1});
  assert.deepEqual(persistAssessment(db, issues, [d], '2026-12-03T00:00:00Z'), {issues:issues.length, observations:1});
  const row = db.prepare('SELECT first_seen,last_seen FROM observations').get();
  assert.equal(row.first_seen, '2026-12-02T00:00:00Z'); assert.equal(row.last_seen, '2026-12-03T00:00:00Z'); db.close();
});

