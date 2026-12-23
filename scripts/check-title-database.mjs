// Integrity checks for the title ingest database and the shipped title database.
//
//   node scripts/check-title-database.mjs [--ingest runtime/catalogue-ingest.sqlite] [--shipped data/title-database.sqlite]
//
// Exits 1 when any check fails. Both files are opened read-only.
import {existsSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import {TITLE_DATABASE_FILE} from '../src/mainstream-database.mjs';

export function validIssn(value) {
  if (!/^\d{4}-\d{3}[\dX]$/.test(value || '')) return false;
  const digits = value.replace('-', '');
  let sum = 0;
  for (let index = 0; index < 8; index += 1) sum += (digits[index] === 'X' ? 10 : Number(digits[index])) * (8 - index);
  return sum % 11 === 0;
}

function pragmas(db, checks) {
  const integrity = db.prepare('PRAGMA integrity_check').all().map(row => Object.values(row)[0]);
  checks.push({name: 'integrity_check', failures: integrity.length === 1 && integrity[0] === 'ok' ? [] : integrity.slice(0, 5)});
  checks.push({name: 'foreign_key_check', failures: db.prepare('PRAGMA foreign_key_check').all().slice(0, 5).map(row => JSON.stringify(row))});
}

const sample = (db, sql) => db.prepare(sql).all().map(row => Object.values(row).join(' | '));
const thisYear = new Date().getUTCFullYear();

export function checkIngest(db) {
  const checks = [];
  pragmas(db, checks);
  checks.push({name: 'no empty titles', failures: sample(db, "SELECT id FROM ingest_titles WHERE title IS NULL OR trim(title)='' OR trim(title_norm)='' LIMIT 20")});
  const badIssn = [];
  for (const row of db.prepare('SELECT id, issn, issn_l FROM ingest_titles WHERE issn IS NOT NULL OR issn_l IS NOT NULL').iterate()) {
    if ((row.issn && !validIssn(row.issn)) || (row.issn_l && !validIssn(row.issn_l))) badIssn.push(`${row.id} ${row.issn || ''} ${row.issn_l || ''}`);
  }
  checks.push({name: 'ISSN check digits', failures: badIssn.slice(0, 20)});
  checks.push({name: 'no ISSN shared by different titles', failures: sample(db, 'SELECT issn, COUNT(*), group_concat(id) FROM ingest_titles WHERE issn IS NOT NULL GROUP BY issn HAVING COUNT(*) > 1 LIMIT 20')});
  checks.push({name: 'an ISSN conflict has a recorded reason', failures: sample(db, "SELECT id FROM ingest_titles WHERE json_extract(identifiers_json,'$.issnConflict') = 1 AND json_extract(identifiers_json,'$.issnConflictReason') IS NULL LIMIT 20")});
  checks.push({name: 'year ranges', failures: sample(db, `SELECT id, start_year, cover_start, cover_end FROM ingest_titles WHERE (start_year IS NOT NULL AND (start_year < 1500 OR start_year > ${thisYear + 1})) OR (cover_end IS NOT NULL AND CAST(substr(cover_end,1,4) AS INTEGER) > ${thisYear + 1}) OR (cover_start IS NOT NULL AND cover_end IS NOT NULL AND substr(cover_end,1,4) < substr(cover_start,1,4)) LIMIT 20`)});
  checks.push({name: 'every alias points at a title', failures: sample(db, 'SELECT a.source, a.external_id, a.title_id FROM ingest_aliases a LEFT JOIN ingest_titles t ON t.id=a.title_id WHERE t.id IS NULL LIMIT 20')});
  checks.push({name: 'alias lists are JSON arrays of text', failures: sample(db, "SELECT id FROM ingest_titles WHERE aliases_json IS NOT NULL AND (NOT json_valid(aliases_json) OR json_type(aliases_json) <> 'array') LIMIT 20")});
  checks.push({name: 'identifiers are JSON objects', failures: sample(db, "SELECT id FROM ingest_titles WHERE identifiers_json IS NOT NULL AND (NOT json_valid(identifiers_json) OR json_type(identifiers_json) <> 'object') LIMIT 20")});
  return checks;
}

export function checkShipped(db) {
  const checks = [];
  pragmas(db, checks);
  checks.push({name: 'no empty titles', failures: sample(db, "SELECT id FROM titles WHERE trim(title)='' OR trim(key)='' LIMIT 20")});
  checks.push({name: 'unique keys', failures: sample(db, 'SELECT key FROM titles GROUP BY key HAVING COUNT(*) > 1 LIMIT 20')});
  const badIssn = [];
  for (const row of db.prepare('SELECT issn, title_id FROM issns').iterate()) if (!validIssn(row.issn)) badIssn.push(`${row.title_id} ${row.issn}`);
  checks.push({name: 'ISSN check digits', failures: badIssn.slice(0, 20)});
  checks.push({name: 'no primary ISSN shared by different titles', failures: sample(db, 'SELECT issn, COUNT(*) FROM titles WHERE issn IS NOT NULL GROUP BY issn HAVING COUNT(*) > 1 LIMIT 20')});
  checks.push({name: 'year ranges', failures: sample(db, `SELECT id, first_year, last_year FROM titles WHERE first_year < 1500 OR first_year > ${thisYear + 1} OR last_year > ${thisYear + 1} OR (first_year IS NOT NULL AND last_year IS NOT NULL AND last_year < first_year) LIMIT 20`)});
  checks.push({name: 'every name points at a title', failures: sample(db, 'SELECT norm, title_id FROM names WHERE title_id NOT IN (SELECT id FROM titles) LIMIT 20')});
  checks.push({name: 'every ISSN points at a title', failures: sample(db, 'SELECT i.issn, i.title_id FROM issns i LEFT JOIN titles t ON t.id=i.title_id WHERE t.id IS NULL LIMIT 20')});
  checks.push({name: 'every title has a name', failures: sample(db, 'SELECT id FROM titles WHERE id NOT IN (SELECT title_id FROM names) LIMIT 20')});
  checks.push({name: 'title count matches meta', failures: sample(db, "SELECT value FROM meta WHERE key='titles' AND CAST(value AS INTEGER) <> (SELECT COUNT(*) FROM titles)")});
  return checks;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const argument = (name, fallback) => { const index = process.argv.indexOf(`--${name}`); return index >= 0 ? process.argv[index + 1] : fallback; };
  const targets = [['ingest', path.resolve(argument('ingest', path.join(root, 'runtime', 'catalogue-ingest.sqlite'))), checkIngest], ['shipped', path.resolve(argument('shipped', path.join(root, TITLE_DATABASE_FILE))), checkShipped]];
  let failed = 0;
  let checked = 0;
  for (const [label, file, check] of targets) {
    if (!existsSync(file)) { console.log(`${label}: ${file} not present, skipped`); continue; }
    const db = new DatabaseSync(pathToFileURL(file), {readOnly: true});
    checked += 1;
    try {
      for (const result of check(db)) {
        if (result.failures.length) failed += 1;
        console.log(`${label}: ${result.failures.length ? 'FAIL' : 'ok  '} ${result.name}${result.failures.length ? `\n    ${result.failures.join('\n    ')}` : ''}`);
      }
    } finally { db.close(); }
  }
  if (!checked) { console.error('no database found'); process.exit(1); }
  console.log(failed ? `${failed} check(s) failed` : 'all checks passed');
  process.exit(failed ? 1 : 0);
}
