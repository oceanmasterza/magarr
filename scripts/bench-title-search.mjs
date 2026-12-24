// Times Add New title search against the shipped title database.
//
//   node scripts/bench-title-search.mjs [--db data/title-database.sqlite] [--queries 600] [--limit 50] [--legacy <catalogue-ingest.sqlite>]
//
// Queries are drawn from the database itself with a fixed seed: exact titles, prefixes as typed,
// one word from inside a title, short aliases, ISSNs, and titles with one letter wrong.
// Prints cold-open time (open the file, prepare the statements, answer one query) and
// p50/p95/max per kind and overall. --legacy times the older per-search scan of the ingest
// database with the same queries, for comparison.
import path from 'node:path';
import {performance} from 'node:perf_hooks';
import {statSync} from 'node:fs';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import {foldTitle, TitleDatabase} from '../src/mainstream-database.mjs';
import {TITLE_DATABASE_FILE} from '../src/metadata-server.mjs';

export function random(seed = 20261223) {
  let state = seed >>> 0;
  return () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 4294967296; };
}

export function misspell(word, next) {
  if (word.length < 4) return word;
  const at = 1 + Math.floor(next() * (word.length - 2));
  const kind = Math.floor(next() * 3);
  if (kind === 0) return word.slice(0, at) + word.slice(at + 1);
  if (kind === 1) return word.slice(0, at) + word[at + 1] + word[at] + word.slice(at + 2);
  return word.slice(0, at) + (word[at] === 'e' ? 'a' : 'e') + word.slice(at + 1);
}

// Half of each kind comes from the best-ranked titles, which is what people type most.
export function sampleQueries(db, total = 600, seed = 20261223) {
  const next = random(seed);
  const count = db.prepare('SELECT COUNT(*) AS n FROM titles').get().n;
  const title = db.prepare('SELECT title, aliases, issn FROM titles WHERE id=?');
  const pick = () => title.get(1 + Math.floor((next() < 0.5 ? next() * Math.min(count, 2000) : next() * count)));
  const queries = [];
  const kinds = ['exact', 'prefix', 'word', 'alias', 'issn', 'fuzzy'];
  let guard = 0;
  while (queries.length < total && guard < total * 50) {
    guard += 1;
    const kind = kinds[guard % kinds.length];
    const row = pick();
    if (!row) continue;
    const folded = foldTitle(row.title);
    const words = folded.split(' ').filter(Boolean);
    if (kind === 'exact') queries.push({kind, text: row.title});
    else if (kind === 'prefix') queries.push({kind, text: row.title.slice(0, 1 + Math.floor(next() * Math.min(7, row.title.length)))});
    else if (kind === 'word') { const word = words[Math.floor(next() * words.length)]; if (word && word.length >= 3) queries.push({kind, text: word}); }
    else if (kind === 'alias') { let aliases = []; try { aliases = JSON.parse(row.aliases || '[]'); } catch { /* no aliases */ } const short = aliases.filter(alias => alias.length <= 16); if (short.length) queries.push({kind, text: short[Math.floor(next() * short.length)]}); }
    else if (kind === 'issn') { if (row.issn) queries.push({kind, text: next() < 0.5 ? row.issn : row.issn.replace('-', '')}); }
    else { const long = words.filter(word => word.length >= 5 && !/\d/.test(word)); if (long.length) { const word = long[Math.floor(next() * long.length)]; queries.push({kind, text: folded.replace(word, misspell(word, next))}); } }
  }
  return queries;
}

export function percentile(sorted, share) {
  if (!sorted.length) return 0;
  return sorted[Math.min(sorted.length - 1, Math.ceil(share * sorted.length) - 1)];
}

export function timeQueries(search, queries, rounds = 3) {
  const all = [];
  const byKind = new Map();
  let answered = 0;
  for (let round = 0; round < rounds; round += 1) {
    for (const query of queries) {
      const started = performance.now();
      const found = search(query.text);
      const elapsed = performance.now() - started;
      if (round === 0 && found.items.length) answered += 1;
      all.push(elapsed);
      if (!byKind.has(query.kind)) byKind.set(query.kind, []);
      byKind.get(query.kind).push(elapsed);
    }
  }
  const summary = values => { const sorted = [...values].sort((a, b) => a - b); const round = value => Math.round(value * 1000) / 1000; return {n: sorted.length, p50: round(percentile(sorted, 0.5)), p95: round(percentile(sorted, 0.95)), max: round(sorted[sorted.length - 1] || 0)}; };
  return {queries: queries.length, answered, overall: summary(all), kinds: Object.fromEntries([...byKind].map(([kind, values]) => [kind, summary(values)]))};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const argument = (name, fallback) => { const index = process.argv.indexOf(`--${name}`); return index >= 0 ? process.argv[index + 1] : fallback; };
  const file = path.resolve(argument('db', path.join(root, TITLE_DATABASE_FILE)));
  const coldStarted = performance.now();
  const database = new TitleDatabase(file);
  if (!database.open()) { console.error(`cannot open ${file}`); process.exit(1); }
  database.search('national geographic');
  const coldOpenMs = Math.round((performance.now() - coldStarted) * 100) / 100;
  const queries = sampleQueries(database.db, Number(argument('queries', 600)));
  const report = {file, bytes: statSync(file).size, titles: database.info().titles, coldOpenMs, unit: 'ms', limit: Number(argument('limit', 50)), ...timeQueries(text => database.search(text, {limit: Number(argument('limit', 50))}), queries)};
  const legacy = argument('legacy', '');
  if (legacy) {
    const {TitleDatabaseSearch} = await import('../src/local-catalogue-search.mjs');
    const old = new TitleDatabaseSearch({filename: path.resolve(legacy)});
    report.legacy = {file: path.resolve(legacy), ...timeQueries(text => old.search(text.slice(0, 100), {limit: 50}), queries, 1)};
  }
  console.log(JSON.stringify(report, null, 1));
  database.close();
}
