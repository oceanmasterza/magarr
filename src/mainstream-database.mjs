// Public mainstream catalogue store: publications, editions, issues, and a
// case-folded title search column. The read API matches this query shape.
import {DatabaseSync} from 'node:sqlite';

export const SEARCH_LIMIT = 200;
export const MYSQL_KEYS = ['mysqlHost', 'mysqlDatabase', 'mysqlUser', 'mysqlPassword'];

const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const PRECISIONS = new Set(['unknown', 'year', 'month', 'day', 'season', 'range']);
const INGEST_ID = /^[a-z]{2,8}:[A-Za-z0-9._-]{1,112}$/;
const KINDS = new Set(['regular', 'special', 'supplement', 'combined']);
const COVER = {
  year: /^\d{4}$/,
  month: /^\d{4}-(0[1-9]|1[0-2])$/,
  day: /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/,
};

export const MYSQL_SCHEMA = `CREATE TABLE IF NOT EXISTS publications (
  id VARCHAR(128) NOT NULL,
  title VARCHAR(1000) NOT NULL,
  title_search VARCHAR(4000) NOT NULL,
  aliases_json TEXT NULL,
  publisher VARCHAR(1000) NULL,
  status VARCHAR(128) NULL,
  summary VARCHAR(1000) NULL,
  source VARCHAR(32) NOT NULL DEFAULT 'mainstream',
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_publications_title_search (title_search(191))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS editions (
  id VARCHAR(128) NOT NULL,
  publication_id VARCHAR(128) NOT NULL,
  label VARCHAR(1000) NOT NULL,
  language VARCHAR(64) NOT NULL,
  market VARCHAR(64) NULL,
  status VARCHAR(128) NULL,
  issn VARCHAR(16) NULL,
  issn_l VARCHAR(16) NULL,
  PRIMARY KEY (id),
  KEY idx_editions_publication (publication_id),
  CONSTRAINT fk_editions_publication FOREIGN KEY (publication_id) REFERENCES publications (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS issues (
  id VARCHAR(128) NOT NULL,
  publication_id VARCHAR(128) NOT NULL,
  edition_id VARCHAR(128) NOT NULL,
  number VARCHAR(64) NULL,
  volume VARCHAR(64) NULL,
  cover_date VARCHAR(32) NULL,
  cover_label VARCHAR(1000) NOT NULL,
  date_precision VARCHAR(16) NOT NULL,
  kind VARCHAR(16) NOT NULL,
  status VARCHAR(128) NOT NULL,
  summary VARCHAR(1000) NULL,
  PRIMARY KEY (id),
  KEY idx_issues_publication (publication_id),
  KEY idx_issues_edition (edition_id),
  CONSTRAINT fk_issues_publication FOREIGN KEY (publication_id) REFERENCES publications (id),
  CONSTRAINT fk_issues_edition FOREIGN KEY (edition_id) REFERENCES editions (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
`;

const SQLITE_SCHEMA = `CREATE TABLE IF NOT EXISTS publications (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  title_search TEXT NOT NULL,
  aliases_json TEXT,
  publisher TEXT,
  status TEXT,
  summary TEXT,
  source TEXT NOT NULL DEFAULT 'mainstream'
);
CREATE INDEX IF NOT EXISTS idx_publications_title_search ON publications(title_search);
CREATE TABLE IF NOT EXISTS editions (
  id TEXT PRIMARY KEY,
  publication_id TEXT NOT NULL,
  label TEXT NOT NULL,
  language TEXT NOT NULL,
  market TEXT,
  status TEXT,
  issn TEXT,
  issn_l TEXT,
  FOREIGN KEY (publication_id) REFERENCES publications(id)
);
CREATE INDEX IF NOT EXISTS idx_editions_publication ON editions(publication_id);
CREATE TABLE IF NOT EXISTS issues (
  id TEXT PRIMARY KEY,
  publication_id TEXT NOT NULL,
  edition_id TEXT NOT NULL,
  number TEXT,
  volume TEXT,
  cover_date TEXT,
  cover_label TEXT NOT NULL,
  date_precision TEXT NOT NULL,
  kind TEXT NOT NULL,
  status TEXT NOT NULL,
  summary TEXT,
  FOREIGN KEY (publication_id) REFERENCES publications(id),
  FOREIGN KEY (edition_id) REFERENCES editions(id)
);
CREATE INDEX IF NOT EXISTS idx_issues_publication ON issues(publication_id);
CREATE INDEX IF NOT EXISTS idx_issues_edition ON issues(edition_id);`;

// Titles already named by publisher adapters. A title is loaded only when every
// needle is still present in that source file, so a renamed adapter drops out
// instead of leaving a stale magazine behind.
export const SUPPLEMENTS = [
  {
    id: 'national-geographic-magazine',
    title: 'National Geographic Magazine',
    publisher: 'National Geographic Society',
    aliases: [{value: 'National Geographic', source: 'src/publisher-issues.mjs', needle: "label:'National Geographic — OverDrive library listing (review only)'"}],
    status: 'publisher-metadata',
    summary: 'Title known to Magarr publisher metadata. Not a complete issue history.',
    source: 'src/national-geographic-archive.mjs',
    needles: ["title==='National Geographic Magazine'", "publisher?.name==='National Geographic Society'", "languages[0].id==='en'"],
    editionId: 'national-geographic-magazine-en',
    editionLabel: 'English',
    language: 'en',
  },
  {
    id: 'the-economist',
    title: 'The Economist',
    publisher: null,
    aliases: [{value: 'Economist Magazine', source: 'src/history-economist-issues.mjs', needle: 'Economist Magazine'}],
    status: 'publisher-metadata',
    summary: 'Title known to Magarr publisher metadata. Not a complete issue history.',
    source: 'src/publisher-issues.mjs',
    needles: ['The Economist — Newsstand retailer (review only)', 'The Economist — Fujisan retailer (review only)'],
    editionId: 'the-economist-en',
    editionLabel: 'Edition unverified',
    language: 'und',
  },
];

export const HISTORY_EXTRA_ALIAS = {
  source: 'src/publisher-issues.mjs',
  needle: 'HistoryExtra (formerly BBC History)',
  alias: 'HistoryExtra',
  title: 'BBC History Magazine',
};

export function collapse(value) {
  return String(value ?? '').replace(/\s+/gu, ' ').trim();
}

export function displayQuery(value) {
  const text = collapse(value);
  return text.length > 200 ? text.slice(0, 200) : text;
}

export function fold(value) {
  return collapse(value).toLowerCase();
}

export function missingMysqlKeys(config) {
  const source = config && typeof config === 'object' && !Array.isArray(config) ? config : {};
  return MYSQL_KEYS.filter(key => typeof source[key] !== 'string' || source[key].trim() === '');
}

function identity(value) {
  if (typeof value !== 'string' || !ID.test(value)) throw new Error('Invalid catalogue id');
  return value;
}

function requiredText(value, name, limit) {
  if (typeof value !== 'string') throw new Error(`Missing ${name}`);
  const text = collapse(value);
  if (!text || text.length > limit) throw new Error(`Invalid ${name}`);
  return text;
}

function optionalText(value, name, limit) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string') throw new Error(`Invalid ${name}`);
  const text = collapse(value);
  if (!text) return null;
  if (text.length > limit) throw new Error(`Invalid ${name}`);
  return text;
}

function aliasesOf(value) {
  if (value == null) return [];
  if (!Array.isArray(value) || value.length > 100) throw new Error('Invalid aliases');
  return value.map(alias => requiredText(alias, 'alias', 300));
}

export function titleSearch(title, aliases) {
  const parts = [];
  for (const value of [title, ...aliases]) {
    const folded = fold(value);
    if (!folded || parts.includes(folded)) continue;
    const next = parts.concat(folded).join('\n');
    if (next.length > 4000) break;
    parts.push(folded);
  }
  if (!parts.length) throw new Error('Missing title search text');
  return parts.join('\n');
}

function publicationFromDocument(id, document) {
  if (!document || typeof document !== 'object' || Array.isArray(document)) throw new Error('Invalid publication');
  const title = requiredText(document.title, 'title', 1000);
  const aliases = aliasesOf(document.aliases);
  return {
    id: identity(id),
    title,
    title_search: titleSearch(title, aliases),
    aliases_json: aliases.length ? JSON.stringify(aliases) : null,
    publisher: optionalText(document.publisher, 'publisher', 1000),
    status: optionalText(document.status, 'status', 128),
    summary: optionalText(document.summary, 'summary', 1000),
    source: 'mainstream',
  };
}

function coverDateFor(precision, value) {
  if (!PRECISIONS.has(precision)) throw new Error('Invalid date precision');
  if (precision === 'unknown' || precision === 'season' || precision === 'range') return null;
  if (typeof value !== 'string' || !COVER[precision].test(value)) throw new Error('Invalid cover date');
  return value;
}

function editionFromDocument(id, document) {
  if (!document || typeof document !== 'object' || Array.isArray(document)) throw new Error('Invalid edition');
  return {
    id: identity(id),
    publication_id: identity(document.publicationId),
    label: requiredText(document.label, 'edition label', 1000),
    language: requiredText(document.language, 'language', 64),
    market: optionalText(document.market, 'market', 64),
    status: optionalText(document.status, 'status', 128),
    issn: optionalText(document.issn, 'issn', 16),
    issn_l: optionalText(document.issnL, 'issn-l', 16),
  };
}

function issueFromDocument(id, document, editionPublication) {
  if (!document || typeof document !== 'object' || Array.isArray(document)) throw new Error('Invalid issue');
  const editionId = identity(document.editionId);
  const publicationId = editionPublication.get(editionId);
  if (!publicationId) throw new Error('Issue without edition');
  if (!KINDS.has(document.kind)) throw new Error('Invalid issue kind');
  return {
    id: identity(id),
    publication_id: publicationId,
    edition_id: editionId,
    number: optionalText(document.number == null ? null : String(document.number), 'number', 64),
    volume: optionalText(document.volume == null ? null : String(document.volume), 'volume', 64),
    cover_date: coverDateFor(document.datePrecision, document.coverDate),
    cover_label: requiredText(document.coverLabel, 'cover label', 1000),
    date_precision: document.datePrecision,
    kind: document.kind,
    status: requiredText(document.status, 'status', 128),
    summary: optionalText(document.summary, 'summary', 1000),
  };
}

export function rowsFromCatalogue(catalogue) {
  if (!catalogue || catalogue.format !== 'magarr-catalogue' || catalogue.schemaVersion !== 1) throw new Error('Invalid catalogue');
  if (!Array.isArray(catalogue.publications) || !Array.isArray(catalogue.editions) || !Array.isArray(catalogue.issues)) throw new Error('Invalid catalogue');
  const publications = [];
  const editions = [];
  const issues = [];
  const publicationIds = new Set();
  for (const record of catalogue.publications) {
    const row = publicationFromDocument(record?.id, record?.document);
    if (publicationIds.has(row.id)) throw new Error('Duplicate publication');
    publicationIds.add(row.id);
    publications.push(row);
  }
  const editionIds = new Set();
  const editionPublication = new Map();
  for (const record of catalogue.editions) {
    const row = editionFromDocument(record?.id, record?.document);
    if (!publicationIds.has(row.publication_id)) throw new Error('Edition without publication');
    if (editionIds.has(row.id)) throw new Error('Duplicate edition');
    editionIds.add(row.id);
    editionPublication.set(row.id, row.publication_id);
    editions.push(row);
  }
  const issueIds = new Set();
  for (const record of catalogue.issues) {
    const row = issueFromDocument(record?.id, record?.document, editionPublication);
    if (issueIds.has(row.id)) throw new Error('Duplicate issue');
    issueIds.add(row.id);
    issues.push(row);
  }
  return {publications, editions, issues};
}

export function addAlias(bundle, publicationId, alias) {
  const row = bundle.publications.find(item => item.id === publicationId);
  if (!row) return false;
  const aliases = row.aliases_json ? JSON.parse(row.aliases_json) : [];
  const folded = fold(alias);
  if (!folded || aliases.some(item => fold(item) === folded)) return false;
  aliases.push(requiredText(alias, 'alias', 300));
  row.aliases_json = JSON.stringify(aliases);
  row.title_search = titleSearch(row.title, aliases);
  return true;
}

export function ensurePublication(bundle, spec) {
  const folded = fold(spec.title);
  const existing = bundle.publications.find(row => row.title_search.split('\n').includes(folded));
  if (existing) return {id: existing.id, created: false};
  const aliases = (spec.aliases || []).map(alias => requiredText(alias.value || alias, 'alias', 300));
  bundle.publications.push({
    id: identity(spec.id),
    title: requiredText(spec.title, 'title', 1000),
    title_search: titleSearch(spec.title, aliases),
    aliases_json: aliases.length ? JSON.stringify(aliases) : null,
    publisher: spec.publisher == null ? null : requiredText(spec.publisher, 'publisher', 1000),
    status: optionalText(spec.status, 'status', 128),
    summary: optionalText(spec.summary, 'summary', 1000),
    source: 'mainstream',
  });
  bundle.editions.push({
    id: identity(spec.editionId),
    publication_id: spec.id,
    label: requiredText(spec.editionLabel, 'edition label', 1000),
    language: requiredText(spec.language, 'language', 64),
    market: null,
    status: optionalText(spec.status, 'status', 128),
    issn: null,
    issn_l: null,
  });
  return {id: spec.id, created: true};
}

export function applySupplements(bundle, files) {
  const added = [];
  for (const spec of SUPPLEMENTS) {
    const text = files[spec.source];
    if (typeof text !== 'string' || !spec.needles.every(needle => text.includes(needle))) continue;
    const aliases = (spec.aliases || []).filter(alias => {
      const source = files[alias.source];
      return typeof source === 'string' && source.includes(alias.needle);
    });
    const result = ensurePublication(bundle, {...spec, aliases});
    if (result.created) added.push(result.id);
  }
  const aliasSource = files[HISTORY_EXTRA_ALIAS.source];
  if (typeof aliasSource === 'string' && aliasSource.includes(HISTORY_EXTRA_ALIAS.needle)) {
    const target = bundle.publications.find(row => fold(row.title) === fold(HISTORY_EXTRA_ALIAS.title));
    if (target) addAlias(bundle, target.id, HISTORY_EXTRA_ALIAS.alias);
  }
  return added;
}

export function safeStatus(value, fallback) {
  return typeof value === 'string' && /^[a-z0-9-]{1,64}$/.test(value) ? value : fallback;
}

export function archiveIssueRows(issues, {publicationId, editionId, status, idFor}) {
  const rows = [];
  for (const issue of issues || []) {
    if (!issue || typeof issue !== 'object') continue;
    const id = idFor(issue);
    if (typeof id !== 'string' || !ID.test(id)) continue;
    if (!PRECISIONS.has(issue.datePrecision) || !KINDS.has(issue.kind)) continue;
    const label = typeof issue.coverLabel === 'string' ? collapse(issue.coverLabel) : '';
    if (!label || label.length > 1000) continue;
    let cover = null;
    if (issue.datePrecision === 'year' || issue.datePrecision === 'month' || issue.datePrecision === 'day') {
      if (typeof issue.coverDate !== 'string' || !COVER[issue.datePrecision].test(issue.coverDate)) continue;
      cover = issue.coverDate;
    }
    const number = issue.number == null || issue.number === '' ? null : collapse(String(issue.number));
    if (number && number.length > 64) continue;
    rows.push({
      id,
      publication_id: publicationId,
      edition_id: editionId,
      number: number || null,
      volume: null,
      cover_date: cover,
      cover_label: label,
      date_precision: issue.datePrecision,
      kind: issue.kind,
      status: safeStatus(status, 'publisher-metadata'),
      summary: null,
    });
  }
  return rows;
}

export function mergeIssues(bundle, rows) {
  const ids = new Set(bundle.issues.map(row => row.id));
  const labels = new Set(bundle.issues.map(row => row.publication_id + '\n' + fold(row.cover_label)));
  const numbers = new Set(bundle.issues.filter(row => row.number).map(row => row.publication_id + '\n' + row.number));
  let added = 0;
  for (const row of rows) {
    if (ids.has(row.id)) continue;
    if (!bundle.editions.some(edition => edition.id === row.edition_id && edition.publication_id === row.publication_id)) continue;
    const labelKey = row.publication_id + '\n' + fold(row.cover_label);
    if (labels.has(labelKey)) continue;
    if (row.number && numbers.has(row.publication_id + '\n' + row.number)) continue;
    bundle.issues.push(row);
    ids.add(row.id);
    labels.add(labelKey);
    if (row.number) numbers.add(row.publication_id + '\n' + row.number);
    added += 1;
  }
  return added;
}

// Adds titles collected by scripts/catalogue-ingest.mjs. The ingest database is only read.
// A curated title keeps its own record, and an unusable ingest row is skipped, not fatal.
export function mergeIngestTitles(bundle, db) {
  const curated = new Set(bundle.publications.flatMap(row => row.title_search.split('\n')));
  const ids = new Set(bundle.publications.map(row => row.id));
  const editionIds = new Set(bundle.editions.map(row => row.id));
  const counts = {added: 0, curated: 0, skipped: 0, updatedAt: null};
  const short = (value, limit) => typeof value === 'string' && collapse(value) ? collapse(value).slice(0, limit) : null;
  for (const row of db.prepare('SELECT id, title, aliases_json, publisher, issn, issn_l, language, country, source_url, updated_at FROM ingest_titles ORDER BY id').iterate()) {
    const title = collapse(row.title);
    const editionId = `${row.id}:ed`;
    if (!INGEST_ID.test(row.id) || !title || title.length > 1000 || ids.has(row.id) || editionIds.has(editionId)) { counts.skipped += 1; continue; }
    if (curated.has(fold(title))) { counts.curated += 1; continue; }
    let aliases = [];
    try { aliases = JSON.parse(row.aliases_json || '[]'); } catch { /* the title is still usable */ }
    aliases = (Array.isArray(aliases) ? aliases : []).map(alias => short(alias, 300)).filter(Boolean).slice(0, 12);
    bundle.publications.push({
      id: row.id,
      title,
      title_search: titleSearch(title, aliases),
      aliases_json: aliases.length ? JSON.stringify(aliases) : null,
      publisher: short(row.publisher, 1000),
      status: 'metadata-only',
      summary: null,
      source: 'mainstream',
      source_url: short(row.source_url, 2000),
    });
    bundle.editions.push({
      id: editionId,
      publication_id: row.id,
      label: short(row.language, 64) || 'Title record',
      language: short(row.language, 64) || 'und',
      market: short(row.country, 64),
      status: 'source-supplied',
      issn: short(row.issn, 16),
      issn_l: short(row.issn_l, 16),
    });
    ids.add(row.id);
    editionIds.add(editionId);
    counts.added += 1;
    if (typeof row.updated_at === 'string' && (!counts.updatedAt || row.updated_at > counts.updatedAt)) counts.updatedAt = row.updated_at;
  }
  return counts;
}

// The title feed an installed app loads into its local catalogue. Titles only: no issues.
// The same bundle always produces the same document.
export function titleFeed(bundle, generatedAt) {
  const editions = new Map();
  for (const row of bundle.editions) if (!editions.has(row.publication_id)) editions.set(row.publication_id, row);
  return {
    schemaVersion: 1,
    format: 'magarr-title-catalogue',
    generatedAt,
    titles: bundle.publications.map(row => {
      const edition = editions.get(row.id);
      const record = {
        id: row.id,
        title: row.title,
        aliases: row.aliases_json ? JSON.parse(row.aliases_json) : null,
        publisher: row.publisher,
        issn: edition?.issn,
        issnL: edition?.issn_l,
        language: edition?.language === 'und' ? null : edition?.language,
        country: edition?.market,
        sourceUrl: row.source_url,
      };
      return Object.fromEntries(Object.entries(record).filter(([, value]) => value != null));
    }),
  };
}

export function publicationByTitle(bundle, title) {
  const folded = fold(title);
  return bundle.publications.find(row => fold(row.title) === folded) || null;
}

export function editionFor(bundle, publicationId, preferred) {
  if (preferred && bundle.editions.some(row => row.id === preferred && row.publication_id === publicationId)) return preferred;
  return bundle.editions.find(row => row.publication_id === publicationId)?.id || null;
}

function itemFromRow(row) {
  return {
    id: row.id,
    title: row.title,
    publisher: row.publisher == null || row.publisher === '' ? null : row.publisher,
    source: 'mainstream',
    aliases: row.aliases_json ? JSON.parse(row.aliases_json) : [],
  };
}

function byTitle(a, b) {
  if (a.title < b.title) return -1;
  if (a.title > b.title) return 1;
  if (a.id < b.id) return -1;
  if (a.id > b.id) return 1;
  return 0;
}

// Broad words match hundreds of titles, so an exact title comes first,
// then titles that start with the query, then the rest alphabetically.
function rank(row, folded) {
  const search = String(row.title_search || '');
  if (search === folded || search.startsWith(folded + '\n')) return 0;
  return search.startsWith(folded) ? 1 : 2;
}

export function searchPublications(rows, query) {
  const raw = displayQuery(query);
  const folded = fold(raw);
  if (!folded) return {query: raw, total: 0, items: []};
  const matches = rows.filter(row => String(row.title_search || '').includes(folded)).sort((a, b) => rank(a, folded) - rank(b, folded) || byTitle(a, b));
  return {query: raw, total: matches.length, items: matches.slice(0, SEARCH_LIMIT).map(itemFromRow)};
}

export function openDatabase(filename) {
  const db = new DatabaseSync(filename);
  db.exec('PRAGMA foreign_keys=ON');
  db.exec(SQLITE_SCHEMA);
  return db;
}

export function replaceAll(db, bundle) {
  db.exec('PRAGMA foreign_keys=ON');
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec('DELETE FROM issues');
    db.exec('DELETE FROM editions');
    db.exec('DELETE FROM publications');
    const insertPublication = db.prepare(`INSERT INTO publications (id, title, title_search, aliases_json, publisher, status, summary, source)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'mainstream')`);
    for (const row of bundle.publications) {
      insertPublication.run(row.id, row.title, row.title_search, row.aliases_json, row.publisher, row.status, row.summary);
    }
    const insertEdition = db.prepare(`INSERT INTO editions (id, publication_id, label, language, market, status, issn, issn_l)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
    for (const row of bundle.editions) {
      insertEdition.run(row.id, row.publication_id, row.label, row.language, row.market, row.status, row.issn, row.issn_l);
    }
    const insertIssue = db.prepare(`INSERT INTO issues (id, publication_id, edition_id, number, volume, cover_date, cover_label, date_precision, kind, status, summary)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    for (const row of bundle.issues) {
      insertIssue.run(row.id, row.publication_id, row.edition_id, row.number, row.volume, row.cover_date, row.cover_label, row.date_precision, row.kind, row.status, row.summary);
    }
    db.exec('COMMIT');
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* keep the original failure */ }
    throw error;
  }
}

export function searchDatabase(db, query) {
  const raw = displayQuery(query);
  const folded = fold(raw);
  if (!folded) return {query: raw, total: 0, items: []};
  const total = Number(db.prepare('SELECT COUNT(*) AS total FROM publications WHERE INSTR(title_search, ?) > 0').get(folded).total);
  const rows = db.prepare(`SELECT id, title, publisher, aliases_json FROM publications
    WHERE INSTR(title_search, ?) > 0
    ORDER BY CASE WHEN title_search = ? OR INSTR(title_search, ?) = 1 THEN 0 WHEN INSTR(title_search, ?) = 1 THEN 1 ELSE 2 END, title, id
    LIMIT ${SEARCH_LIMIT}`).all(folded, folded, folded + '\n', folded);
  return {query: raw, total, items: rows.map(itemFromRow)};
}

export function recordsPhp(publications) {
  const payload = publications.map(row => ({
    id: row.id,
    title: row.title,
    publisher: row.publisher,
    title_search: row.title_search,
    aliases_json: row.aliases_json || null,
  }));
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64');
  return `<?php
declare(strict_types=1);
return json_decode(base64_decode('${encoded}'), true, 512, JSON_THROW_ON_ERROR);
`;
}

// ---------------------------------------------------------------------------
// Title database: data/title-database.sqlite, held by the metadata server and not shipped to clients.
//
// A compact, read-only build of the ingested titles (scripts/build-title-database.mjs).
// It holds only what Add New search and the add form read. Title ids are assigned in
// rank order (current before ended, then most complete and most linked first), so
// every index scan already returns the best title first and LIMIT stops early.
//   names     folded title and alias strings: exact and prefix lookups
//   name_fts  FTS5 over the same strings with 1-3 letter prefix indexes: word lookups
//   words     vocabulary and its reverse: one-edit corrections
//   issns     every ISSN and ISSN-L of a title
// Match order: exact title, exact alias, title prefix, word in title, alias prefix or
// word, one-edit correction.
import {existsSync, renameSync, rmSync} from 'node:fs';
import {pathToFileURL as fileUrl} from 'node:url';

export const TITLE_DATABASE_VERSION = 1;
export const TITLE_RESULT_LIMIT = 500;
export const TITLE_MATCHES = ['exact', 'alias', 'prefix', 'word', 'alias-word', 'fuzzy'];
const SLOTS = 16;

const TITLE_DATABASE_SCHEMA = `
CREATE TABLE titles (
  id INTEGER PRIMARY KEY, key TEXT NOT NULL, title TEXT NOT NULL, aliases TEXT, publisher TEXT, issn TEXT, issn_l TEXT,
  language TEXT, country TEXT, frequency TEXT, first_year INTEGER, last_year INTEGER, website TEXT, score INTEGER NOT NULL
);
CREATE TABLE names (norm TEXT NOT NULL, title_id INTEGER NOT NULL, kind INTEGER NOT NULL, PRIMARY KEY (norm, title_id)) WITHOUT ROWID;
CREATE TABLE issns (issn TEXT NOT NULL, title_id INTEGER NOT NULL, PRIMARY KEY (issn, title_id)) WITHOUT ROWID;
CREATE TABLE words (word TEXT PRIMARY KEY, rev TEXT NOT NULL, n INTEGER NOT NULL) WITHOUT ROWID;
CREATE INDEX words_rev ON words(rev);
CREATE VIRTUAL TABLE name_fts USING fts5(name, content='', columnsize=0, detail=none, tokenize='unicode61 remove_diacritics 2', prefix='1 2 3');
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;`;

export function foldTitle(value) {
  return String(value ?? '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/&/g, ' and ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

const LEADING_ARTICLE = /^(?:the|der|die|das|le|la|les|l|el|il|de|het) (?=.)/;
export function looseTitle(value) {
  return foldTitle(value).replace(LEADING_ARTICLE, '').replace(/(?<=.) (?:magazine|magazin)$/, '');
}

function nameForms(value) {
  const strict = foldTitle(value);
  const loose = looseTitle(value);
  const forms = new Set([strict, loose, strict.replace(/ /g, ''), loose.replace(/ /g, ''), strict.replace(/ and /g, ' ')]);
  forms.delete('');
  return [...forms];
}

// Chinese, Japanese, Korean, Thai, Lao, Khmer and Burmese names run words together, so every
// place a word could start is indexed too: "文春" finds "週刊文春".
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
export function searchWords(folded) {
  if (!UNSPACED.test(folded)) return folded;
  const words = [];
  for (const word of folded.split(' ')) {
    words.push(word);
    const letters = [...word].slice(0, 40);
    // A folded Korean syllable is two or three letters; only its first one starts a word.
    for (let start = 1; start < letters.length; start += 1) if (UNSPACED.test(letters[start]) && !/[\u1160-\u11ff]/.test(letters[start])) words.push(letters.slice(start).join(''));
  }
  return words.join(' ');
}

function parseList(value) {
  try { const parsed = JSON.parse(value || '[]'); return Array.isArray(parsed) ? parsed.filter(item => typeof item === 'string' && item.trim()) : []; } catch { return []; }
}

function parseRecord(value) {
  try { const parsed = JSON.parse(value || '{}'); return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}; } catch { return {}; }
}

const yearOf = value => { const year = Number(String(value || '').slice(0, 4)); return Number.isInteger(year) && year >= 1500 && year <= 2100 ? year : null; };

export function titleScore(row, identifiers = parseRecord(row.identifiers_json)) {
  const links = Math.min(Number(identifiers.sitelinks) || 0, 60);
  // A scanned run is weaker evidence of a mainstream title than Wikipedia coverage, so it counts for less.
  const archive = identifiers.archive && typeof identifiers.archive === 'object' ? identifiers.archive : null;
  const scanned = archive ? Math.min(Math.floor((Number(archive.issues) || 0) / 8), 12) + (archive.collection ? 3 : 0) : 0;
  return links * 3 + scanned + (row.issn ? 4 : 0) + (row.publisher ? 3 : 0) + (row.country ? 1 : 0) + (row.language ? 1 : 0) + (row.frequency ? 1 : 0) + (row.start_year ? 1 : 0) + (identifiers.website ? 1 : 0) + (row.aliases_json ? 1 : 0);
}

// A publisher feed records its latest issue as the end of the range, so only an end year
// more than a year in the past means the title has stopped.
export function endedYear(row, builtAt = new Date().toISOString()) {
  const year = yearOf(row.cover_end);
  return year && year < Number(builtAt.slice(0, 4)) - 1 ? year : null;
}

export function inMainstreamTier(row, identifiers, coverage = null, builtAt = undefined) {
  if (coverage?.has(looseTitle(row.title))) return true;
  if ((Number(identifiers.sitelinks) || 0) >= 5) return true;
  return !endedYear(row, builtAt) && Boolean(row.issn || row.publisher);
}

// Writes the compact database beside `filename` and renames it into place, so a reader
// never sees a half-built file. `ingest` is only read.
export function buildTitleDatabase(ingest, filename, {tier = 'full', coverage = null, builtAt = new Date().toISOString()} = {}) {
  const rows = [];
  let junk = 0;
  for (const row of ingest.prepare('SELECT id, title, aliases_json, publisher, issn, issn_l, language, country, frequency, start_year, cover_end, identifiers_json FROM ingest_titles').iterate()) {
    const identifiers = parseRecord(row.identifiers_json);
    const title = collapse(row.title);
    if (!title || !foldTitle(title)) continue;
    if (identifiers.junk) { junk += 1; continue; }
    if (tier === 'mainstream' && !inMainstreamTier(row, identifiers, coverage, builtAt)) continue;
    rows.push({row, identifiers, title, score: titleScore(row, identifiers), ended: endedYear(row, builtAt) ? 1 : 0});
  }
  rows.sort((a, b) => a.ended - b.ended || b.score - a.score || a.title.length - b.title.length || (a.row.id < b.row.id ? -1 : 1));
  const temporary = filename === ':memory:' ? filename : `${filename}.building`;
  if (temporary !== ':memory:') rmSync(temporary, {force: true});
  const db = new DatabaseSync(temporary);
  db.exec('PRAGMA page_size=4096; PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF;');
  db.exec(TITLE_DATABASE_SCHEMA);
  const insertTitle = db.prepare('INSERT INTO titles (id, key, title, aliases, publisher, issn, issn_l, language, country, frequency, first_year, last_year, website, score) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  const insertName = db.prepare('INSERT OR IGNORE INTO names (norm, title_id, kind) VALUES (?, ?, ?)');
  const insertIssn = db.prepare('INSERT OR IGNORE INTO issns (issn, title_id) VALUES (?, ?)');
  const insertFts = db.prepare('INSERT INTO name_fts (rowid, name) VALUES (?, ?)');
  const words = new Map();
  db.exec('BEGIN');
  let id = 0;
  for (const {row, identifiers, title, score} of rows) {
    id += 1;
    const aliases = parseList(row.aliases_json).map(collapse).filter(alias => alias && alias.length <= 120 && foldTitle(alias) && foldTitle(alias) !== foldTitle(title)).slice(0, SLOTS - 1);
    insertTitle.run(id, row.id, title, aliases.length ? JSON.stringify(aliases) : null, row.publisher || null, row.issn || null, row.issn_l || null, row.language || null, row.country || null, row.frequency || null,
      Number.isInteger(row.start_year) ? row.start_year : yearOf(identifiers.archive?.firstYear), endedYear(row, builtAt), typeof identifiers.website === 'string' ? identifiers.website : null, score);
    const seen = new Set();
    [title, ...aliases].forEach((name, slot) => {
      for (const form of nameForms(name)) { if (seen.has(form)) continue; seen.add(form); insertName.run(form, id, slot ? 1 : 0); }
      const folded = foldTitle(name);
      insertFts.run(id * SLOTS + slot, searchWords(folded));
      for (const word of new Set(folded.split(' '))) if (word.length >= 4 && !/\d/.test(word)) words.set(word, (words.get(word) || 0) + 1);
    });
    for (const issn of new Set([row.issn, row.issn_l, ...(Array.isArray(identifiers.issns) ? identifiers.issns : [])])) if (typeof issn === 'string' && /^\d{4}-\d{3}[\dX]$/.test(issn)) insertIssn.run(issn, id);
  }
  const insertWord = db.prepare('INSERT INTO words (word, rev, n) VALUES (?, ?, ?)');
  for (const [word, count] of words) insertWord.run(word, [...word].reverse().join(''), count);
  const insertMeta = db.prepare('INSERT INTO meta (key, value) VALUES (?, ?)');
  const meta = {version: String(TITLE_DATABASE_VERSION), tier, builtAt, titles: String(id)};
  for (const [key, value] of Object.entries(meta)) insertMeta.run(key, value);
  db.exec('COMMIT');
  db.exec("INSERT INTO name_fts(name_fts) VALUES('optimize')");
  if (temporary === ':memory:') return {db, titles: id, junk, words: words.size};
  db.exec('VACUUM');
  db.close();
  // The file being replaced may be open in a running server: wait for it, and leave the new
  // build beside it under its temporary name if it never frees.
  for (let attempt = 0; ; attempt += 1) {
    try { renameSync(temporary, filename); break; } catch (error) {
      if (attempt >= 40 || !['EBUSY', 'EPERM', 'EACCES'].includes(error.code)) throw Object.assign(error, {built: temporary});
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250);
    }
  }
  return {titles: id, junk, words: words.size};
}

// True when b is a by one insertion, deletion, substitution or adjacent swap.
export function oneEditApart(a, b) {
  if (a === b) return false;
  const gap = a.length - b.length;
  if (gap > 1 || gap < -1) return false;
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
  if (gap === 0) {
    if (a.slice(start + 1) === b.slice(start + 1)) return true;
    return a[start] === b[start + 1] && a[start + 1] === b[start] && a.slice(start + 2) === b.slice(start + 2);
  }
  return gap === 1 ? a.slice(start + 1) === b.slice(start) : a.slice(start) === b.slice(start + 1);
}

const ftsToken = word => `"${word.replace(/"/g, '')}"`;

export class TitleDatabase {
  // `source` is a file path, or an open DatabaseSync (tests and benchmarks).
  constructor(source) {
    this.filename = typeof source === 'string' ? source : '';
    this.db = source && typeof source === 'object' ? source : null;
    this.owned = Boolean(this.filename);
    this.statements = null;
    this.failed = false;
  }

  // The whole file held in memory: searches never touch the disk, and the file can be replaced at any time.
  static inMemory(bytes) {
    const db = new DatabaseSync(':memory:');
    try { db.deserialize(bytes); } catch (error) { db.close(); throw error; }
    const titles = new TitleDatabase(db);
    titles.owned = true;
    return titles;
  }

  available() {
    if (this.db) return true;
    return !this.failed && Boolean(this.filename) && existsSync(this.filename);
  }

  open() {
    if (this.statements) return true;
    if (!this.available()) return false;
    try {
      if (!this.db) {
        // The shipped file is never written by the app, so no lock or journal file is created beside it.
        const url = fileUrl(this.filename);
        url.searchParams.set('immutable', '1');
        this.db = new DatabaseSync(url, {readOnly: true});
      }
      const version = this.db.prepare("SELECT value FROM meta WHERE key='version'").get()?.value;
      if (version !== String(TITLE_DATABASE_VERSION)) throw new Error('unsupported title database');
      this.statements = {
        issn: this.db.prepare('SELECT title_id FROM issns WHERE issn=? ORDER BY title_id LIMIT 20'),
        exact: this.db.prepare('SELECT title_id, kind FROM names WHERE norm=? ORDER BY title_id LIMIT ?'),
        prefix: this.db.prepare('SELECT title_id, MIN(kind) AS kind FROM names WHERE norm>=? AND norm<? GROUP BY title_id ORDER BY title_id LIMIT ?'),
        word: this.db.prepare('SELECT rowid FROM name_fts WHERE name_fts MATCH ? LIMIT ?'),
        head: this.db.prepare('SELECT word, n FROM words WHERE word>=? AND word<? AND length(word) BETWEEN ? AND ?'),
        tail: this.db.prepare('SELECT word, n FROM words WHERE rev>=? AND rev<? AND length(word) BETWEEN ? AND ?'),
        known: this.db.prepare('SELECT 1 FROM words WHERE word=?'),
        title: this.db.prepare('SELECT * FROM titles WHERE id=?'),
        count: this.db.prepare('SELECT value FROM meta WHERE key=?'),
      };
      return true;
    } catch {
      this.failed = true;
      try { if (this.filename) this.db?.close(); } catch { /* nothing to release */ }
      this.db = null;
      return false;
    }
  }

  close() {
    this.statements = null;
    try { if (this.owned) this.db?.close(); } catch { /* already closed */ }
    if (this.owned) this.db = null;
  }

  info() {
    if (!this.open()) return null;
    const read = key => this.statements.count.get(key)?.value ?? null;
    return {version: Number(read('version')), tier: read('tier'), builtAt: read('builtAt'), titles: Number(read('titles'))};
  }

  corrections(word) {
    const half = Math.floor((word.length - 1) / 2);
    const upper = text => text.slice(0, -1) + String.fromCodePoint(text.codePointAt(text.length - 1) + 1);
    const head = word.slice(0, half);
    const tail = [...word.slice(word.length - half)].reverse().join('');
    const found = new Map();
    for (const row of this.statements.head.all(head, upper(head), word.length - 1, word.length + 1)) if (oneEditApart(word, row.word)) found.set(row.word, row.n);
    for (const row of this.statements.tail.all(tail, upper(tail), word.length - 1, word.length + 1)) if (oneEditApart(word, row.word)) found.set(row.word, row.n);
    return [...found].sort((a, b) => b[1] - a[1]).slice(0, 6).map(entry => entry[0]);
  }

  search(query, {limit = 50} = {}) {
    if (typeof query !== 'string' || query.length > 200) throw Object.assign(Error('invalid_catalogue_query'), {status: 400, code: 'invalid_catalogue_query'});
    if (!this.open()) return {items: [], available: false};
    const folded = foldTitle(query);
    if (!folded) return {items: [], available: true};
    const cap = Number.isInteger(limit) && limit >= 1 ? Math.min(limit, TITLE_RESULT_LIMIT) : 50;
    // Each lookup reads one row more than it may return, so a full read means more matches exist.
    const rows = cap + 1;
    const wordRows = rows * 3;
    let more = false;
    const read = (found, size) => { if (found.length >= size) more = true; return found; };
    const statements = this.statements;
    const best = new Map();
    const add = (id, match) => { const current = best.get(id); if (current === undefined || match < current) best.set(id, match); };
    const compact = query.toUpperCase().replace(/[^0-9X]/g, '');
    if (/^\d{7}[\dX]$/.test(compact) && /^[\dxX\s-]+$/.test(query.trim())) for (const row of statements.issn.all(`${compact.slice(0, 4)}-${compact.slice(4)}`)) add(row.title_id, 0);
    // "science et vie" also finds "Science & Vie": the conjunction is dropped on both sides.
    const forms = new Set([folded, looseTitle(query), folded.replace(/ /g, ''), folded.replace(/(?<=.) (?:and|et|und|y|e) (?=.)/g, ' ')]);
    forms.delete('');
    for (const form of forms) for (const row of read(statements.exact.all(form, rows), rows)) add(row.title_id, row.kind ? 1 : 0);
    for (const row of read(statements.prefix.all(folded, `${folded}\u{10FFFF}`, rows), rows)) add(row.title_id, row.kind ? 4 : 2);
    const words = folded.split(' ');
    const scan = (expression, fuzzy) => {
      for (const row of read(statements.word.all(expression, wordRows), wordRows)) {
        const slot = row.rowid % SLOTS;
        add((row.rowid - slot) / SLOTS, fuzzy ? 5 : slot ? 4 : 3);
      }
    };
    scan(words.map(word => `${ftsToken(word)}*`).join(' AND '), false);
    // Corrections are tried only when nothing matched a whole title or alias.
    let exact = false;
    for (const match of best.values()) if (match <= 1) { exact = true; break; }
    if (!exact && best.size < 5 && words.some(word => word.length >= 4)) {
      let corrected = false;
      const parts = words.map(word => {
        const options = word.length >= 4 && !/\d/.test(word) ? this.corrections(word) : [];
        if (!options.length) return `${ftsToken(word)}*`;
        corrected = true;
        return `(${[`${ftsToken(word)}*`, ...options.map(ftsToken)].join(' OR ')})`;
      });
      if (corrected) scan(parts.join(' AND '), true);
    }
    const ranked = [...best].sort((a, b) => a[1] - b[1] || a[0] - b[0]);
    const items = ranked.slice(0, cap).map(([id, match]) => {
      const row = statements.title.get(id);
      return {
        id: row.key,
        title: row.title,
        aliases: parseList(row.aliases),
        publisher: row.publisher || '',
        language: row.language || '',
        country: row.country || '',
        frequency: row.frequency || '',
        issn: row.issn || '',
        issnL: row.issn_l || '',
        firstYear: row.first_year ?? null,
        lastYear: row.last_year ?? null,
        website: row.website || '',
        source: 'title-database',
        sourceUrl: /^wd:Q\d+$/.test(row.key) ? `https://www.wikidata.org/wiki/${row.key.slice(3)}` : '',
        match: TITLE_MATCHES[match],
      };
    });
    return {items, available: true, limited: more || ranked.length > cap};
  }
}
