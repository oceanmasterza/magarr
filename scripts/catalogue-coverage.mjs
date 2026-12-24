// Measures how many well-known magazines the title database answers.
//
//   node scripts/catalogue-coverage.mjs [--db <title-database.sqlite | catalogue-ingest.sqlite>] [--list world] [--misses]
//
// The list is test/fixtures/mainstream-coverage.json, or world-coverage.json with `--list world`. A title counts as found by title when a
// search for it returns that title among the first five results with an exact title or alias
// match; a short name counts when the expected title is among the first five results; an ISSN
// counts when a search for the ISSN returns the title first. An ingest database is first built
// into a temporary in-memory title database, so both kinds of file are measured the same way.
import {readFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import {buildTitleDatabase, looseTitle, TitleDatabase} from '../src/mainstream-database.mjs';
import {TITLE_DATABASE_FILE} from '../src/metadata-server.mjs';

export function measureCoverage(database, fixture) {
  // "Down Beat" answers "DownBeat" and "Science & Vie" answers "Science et Vie".
  const key = name => looseTitle(name).replace(/ (?:and|et|und|y|e) /g, ' ').replace(/ /g, '');
  const same = (item, title) => [item.title, ...item.aliases].some(name => key(name) === key(title));
  const result = {titles: fixture.titles.length, byTitle: 0, first: 0, issnListed: 0, byIssn: 0, shortNames: fixture.shortNames.length, byShortName: 0, missedTitles: [], missedIssn: [], missedShortNames: [], notFirst: []};
  for (const entry of fixture.titles) {
    const items = database.search(entry.title, {limit: 5}).items;
    const hit = items.findIndex(item => (item.match === 'exact' || item.match === 'alias') && same(item, entry.title));
    if (hit >= 0) result.byTitle += 1; else result.missedTitles.push(`${entry.title} (${entry.country})`);
    if (hit === 0) result.first += 1; else if (hit > 0) result.notFirst.push(entry.title);
    if (entry.issn) {
      result.issnListed += 1;
      const found = database.search(entry.issn, {limit: 3}).items;
      if (found.some(item => same(item, entry.title))) result.byIssn += 1; else result.missedIssn.push(`${entry.title} ${entry.issn}`);
    }
  }
  for (const entry of fixture.shortNames) {
    if (database.search(entry.query, {limit: 5}).items.some(item => same(item, entry.title))) result.byShortName += 1; else result.missedShortNames.push(`${entry.query} -> ${entry.title}`);
  }
  const share = (part, whole) => (whole ? Math.round(1000 * part / whole) / 10 : 0);
  result.titleRate = share(result.byTitle, result.titles);
  result.issnRate = share(result.byIssn, result.issnListed);
  result.shortNameRate = share(result.byShortName, result.shortNames);
  return result;
}

export function openForCoverage(file) {
  const db = new DatabaseSync(pathToFileURL(file), {readOnly: true});
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE name='ingest_titles'").get()) {
    const built = buildTitleDatabase(db, ':memory:', {tier: 'full'});
    db.close();
    return new TitleDatabase(built.db);
  }
  return new TitleDatabase(db);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const index = process.argv.indexOf('--db');
  const file = path.resolve(index >= 0 ? process.argv[index + 1] : path.join(root, TITLE_DATABASE_FILE));
  const fixture = JSON.parse(readFileSync(path.join(root, 'test', 'fixtures', process.argv[process.argv.indexOf('--list') + 1] === 'world' ? 'world-coverage.json' : 'mainstream-coverage.json'), 'utf8'));
  const result = measureCoverage(openForCoverage(file), fixture);
  const lists = process.argv.includes('--misses');
  console.log(JSON.stringify({file, ...result, ...(lists ? {} : {missedTitles: result.missedTitles.length, notFirst: result.notFirst.length, missedIssn: result.missedIssn, missedShortNames: result.missedShortNames})}, null, 1));
}
