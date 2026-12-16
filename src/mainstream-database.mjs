// Public mainstream catalogue store: publications, editions, issues, and a
// case-folded title search column. The read API matches this query shape.
import {DatabaseSync} from 'node:sqlite';

export const SEARCH_LIMIT = 50;
export const MYSQL_KEYS = ['mysqlHost', 'mysqlDatabase', 'mysqlUser', 'mysqlPassword'];

const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const PRECISIONS = new Set(['unknown', 'year', 'month', 'day', 'season', 'range']);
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
  };
}

function byTitle(a, b) {
  if (a.title < b.title) return -1;
  if (a.title > b.title) return 1;
  if (a.id < b.id) return -1;
  if (a.id > b.id) return 1;
  return 0;
}

export function searchPublications(rows, query) {
  const raw = displayQuery(query);
  const folded = fold(raw);
  if (!folded) return {query: raw, total: 0, items: []};
  const matches = rows.filter(row => String(row.title_search || '').includes(folded)).sort(byTitle);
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
  const rows = db.prepare(`SELECT id, title, publisher FROM publications
    WHERE INSTR(title_search, ?) > 0
    ORDER BY title, id
    LIMIT ${SEARCH_LIMIT}`).all(folded);
  return {query: raw, total, items: rows.map(itemFromRow)};
}

export function recordsPhp(publications) {
  const payload = publications.map(row => ({
    id: row.id,
    title: row.title,
    publisher: row.publisher,
    title_search: row.title_search,
  }));
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64');
  return `<?php
declare(strict_types=1);
return json_decode(base64_decode('${encoded}'), true, 512, JSON_THROW_ON_ERROR);
`;
}
