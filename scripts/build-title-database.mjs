// Builds the compact, read-only title database shipped with the app.
//
//   node scripts/build-title-database.mjs [--tier mainstream|full] [--from <ingest.sqlite>] [--out <file>]
//
// Reads runtime/catalogue-ingest.sqlite (never written) and writes data/title-database.sqlite.
// Rows marked as junk by `scripts/catalogue-enrich.mjs clean` are left out. The full tier (the default, and the one shipped)
// keeps every other title. The mainstream tier
// keeps titles that are still published and have an ISSN or a publisher, titles with five or
// more Wikipedia language editions, and every title on test/fixtures/mainstream-coverage.json.
import {readFileSync, statSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import {buildTitleDatabase, looseTitle} from '../src/mainstream-database.mjs';
import {TITLE_DATABASE_FILE} from '../src/metadata-server.mjs';

export function coverageKeys(root) {
  try {
    const fixture = JSON.parse(readFileSync(path.join(root, 'test', 'fixtures', 'mainstream-coverage.json'), 'utf8'));
    return new Set(fixture.titles.map(entry => looseTitle(entry.title)));
  } catch { return new Set(); }
}

export function buildFromIngest({root, from, out, tier = 'full'}) {
  const url = pathToFileURL(from);
  const ingest = new DatabaseSync(url, {readOnly: true});
  try {
    const result = buildTitleDatabase(ingest, out, {tier, coverage: coverageKeys(root)});
    return {...result, tier, file: out, bytes: statSync(out).size};
  } finally { ingest.close(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const argument = (name, fallback) => { const index = process.argv.indexOf(`--${name}`); return index >= 0 ? process.argv[index + 1] : fallback; };
  const tier = argument('tier', 'full');
  if (tier !== 'mainstream' && tier !== 'full') { console.error('tier must be mainstream or full'); process.exit(2); }
  console.log(JSON.stringify(buildFromIngest({root, from: path.resolve(argument('from', path.join(root, 'runtime', 'catalogue-ingest.sqlite'))), out: path.resolve(argument('out', path.join(root, TITLE_DATABASE_FILE))), tier})));
}
