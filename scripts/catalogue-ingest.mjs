// Durable magazine-title ingest. Metadata only: no issue files, no download clients.
//
// Staging database (gitignored): runtime/catalogue-ingest.sqlite
// Checkpoint: runtime/catalogue-ingest.checkpoint.json
// Log: runtime/catalogue-ingest.log
//
// ingest_titles is the working catalogue. loadMysqlPage() maps each row onto the
// hosted schema in site/catalogue/v1/schema.sql:
//   publications (id, title, title_search, aliases_json, publisher, status, summary, source, updated_at)
//   editions (id, publication_id, label, language, market, status, issn, issn_l)
// Cover range, country, frequency, and start year stay on the staging row and are
// copied into publications.summary and the returned extra object. Issue rows are not
// invented from a date range.
//
// Resume is the checkpoint cursor. A later process keeps the original 24-hour deadline.

import {appendFile, mkdir, readFile, rename, unlink, writeFile} from 'node:fs/promises';
import {existsSync, mkdirSync, unlinkSync} from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {pathToFileURL, fileURLToPath} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import {readBoundedResponse} from '../src/bounded-response.mjs';
import {remoteMetadataTtlHours} from '../src/metadata-cache.mjs';

export const USER_AGENT = 'Magarr/0.1 (magazine title metadata; https://magarr.media)';
export const QID_CEILING = 250_000_000;
export const WIKIDATA_PAGE_LIMIT = 120;
const DAY_MS = 24 * 60 * 60 * 1000;
const PREFIX = {
  'mainstream-seed': 'ms',
  'publisher-adapter': 'pub',
  'library-of-congress': 'loc',
  'wikipedia-list': 'wl',
  wikidata: 'wd',
  'issn-portal': 'issn',
  'library-of-congress': 'loc',
  'wikipedia-list': 'wl',
  openlibrary: 'ol',
  'internet-archive': 'ia',
  pocketmags: 'pm',
  'google-books': 'gb',
};

export const INGEST_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS ingest_titles (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  title_norm TEXT NOT NULL,
  title_search TEXT NOT NULL,
  aliases_json TEXT,
  publisher TEXT,
  publisher_norm TEXT NOT NULL DEFAULT '',
  issn TEXT,
  issn_l TEXT,
  language TEXT,
  country TEXT,
  frequency TEXT,
  start_year INTEGER,
  source TEXT NOT NULL,
  source_url TEXT,
  cover_start TEXT,
  cover_end TEXT,
  external_id TEXT NOT NULL,
  identifiers_json TEXT,
  status TEXT NOT NULL,
  summary TEXT,
  issn_checked INTEGER NOT NULL DEFAULT 0,
  google_checked INTEGER NOT NULL DEFAULT 0,
  retrieved_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS ingest_aliases (
  source TEXT NOT NULL,
  external_id TEXT NOT NULL,
  title_id TEXT NOT NULL,
  PRIMARY KEY (source, external_id)
);
CREATE TABLE IF NOT EXISTS ingest_checkpoints (
  source TEXT PRIMARY KEY,
  status TEXT NOT NULL,
  cursor_json TEXT NOT NULL,
  accepted INTEGER NOT NULL,
  skipped INTEGER NOT NULL,
  errors INTEGER NOT NULL,
  note TEXT,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS ingest_meta (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  started_at TEXT NOT NULL,
  deadline_at TEXT NOT NULL,
  document TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ingest_titles_issn ON ingest_titles(issn);
CREATE INDEX IF NOT EXISTS ingest_titles_norm ON ingest_titles(title_norm, publisher_norm);
CREATE INDEX IF NOT EXISTS ingest_titles_issn_checked ON ingest_titles(issn_checked, id);
CREATE INDEX IF NOT EXISTS ingest_titles_google_checked ON ingest_titles(google_checked, id);
`;

export const wikidataClasses = [
  {id: 'Q41298', name: 'magazine'},
  {id: 'Q1002697', name: 'periodical'},
  {id: 'Q1153191', name: 'online-magazine'},
  {id: 'Q2365852', name: 'literary-magazine'},
  {id: 'Q5633421', name: 'scientific-journal'},
  {id: 'Q737498', name: 'academic-journal'},
];

export const openLibrarySubjects = [
  {name: 'periodicals', q: 'subject:periodicals'},
  {name: 'magazines', q: 'subject:magazines'},
  {name: 'journals', q: 'subject:journals'},
];

export const archivePhases = [
  {name: 'collections', query: 'mediatype:collection AND (subject:magazine OR subject:magazines OR subject:periodical OR subject:periodicals)'},
  {name: 'texts', query: 'mediatype:texts AND (subject:magazine OR subject:magazines OR subject:periodical OR subject:periodicals)'},
];

const monthNames = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const monthPattern = 'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?';
const issueTail = new RegExp(String.raw`(?:\s*[-–—|,:]\s*|\s+)\(?(?:vol(?:ume)?\.?\s*\d+[\w.-]*|n(?:o|um(?:ber)?)?\.?\s*\d+[\w.-]*|issue\s+\d+[\w.-]*|(?:${monthPattern})\.?\s+\d{4}|\d{1,2}\s+(?:${monthPattern})\.?\s+\d{4}|\d{4}(?:[-/]\d{2}){0,2})\)?\s*$`, 'i');

export function catalogueIngestPaths(root) {
  const runtime = path.join(root, 'runtime');
  return {
    database: path.join(runtime, 'catalogue-ingest.sqlite'),
    checkpoint: path.join(runtime, 'catalogue-ingest.checkpoint.json'),
    log: path.join(runtime, 'catalogue-ingest.log'),
    pid: path.join(runtime, 'catalogue-ingest.pid'),
    cache: path.join(runtime, 'catalogue-ingest-cache.sqlite'),
  };
}

export function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function normalizeTitle(value) {
  return String(value || '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

export function titlesCompatible(left, right) {
  const a = normalizeTitle(left);
  const b = normalizeTitle(right);
  if (!a || !b) return false;
  if (a === b || a.includes(b) || b.includes(a)) return true;
  const words = new Set(a.split(' ').filter((word) => word.length >= 4));
  return b.split(' ').some((word) => word.length >= 4 && words.has(word));
}

export function cleanText(value, max) {
  if (typeof value !== 'string') return null;
  const cleaned = value.replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!cleaned) return null;
  return cleaned.length > max ? cleaned.slice(0, max).trim() : cleaned;
}

export function tidyTitle(value) {
  const text = cleanText(value, 1000);
  if (!text || /\.(pdf|epub|cbz|cbr|mobi)$/i.test(text)) return null;
  if (/^[^.]+?\.$/.test(text)) return text.slice(0, -1).trim() || null;
  return text;
}

export function validIssn(value) {
  if (!/^\d{4}-\d{3}[\dX]$/.test(value || '')) return false;
  const digits = value.replace('-', '');
  let sum = 0;
  for (let index = 0; index < 8; index += 1) sum += (digits[index] === 'X' ? 10 : Number(digits[index])) * (8 - index);
  return sum % 11 === 0;
}

export function normalizeIssn(value) {
  if (typeof value !== 'string') return null;
  const compact = value.toUpperCase().replace(/[^0-9X]/g, '');
  if (!/^\d{7}[\dX]$/.test(compact)) return null;
  const issn = `${compact.slice(0, 4)}-${compact.slice(4)}`;
  return validIssn(issn) ? issn : null;
}

export function isBlockedBibliographicHost(hostname) {
  const host = String(hostname || '').toLowerCase().replace(/\.$/, '');
  return host.includes('annas-archive') || host === 'libgen.rs' || host === 'libgen.is' || host === 'libgen.li' || host === 'libgen.st' || host.endsWith('.libgen.rs') || host.endsWith('.libgen.is') || host.endsWith('.libgen.li') || host.startsWith('libgen.') || host.startsWith('z-lib.') || host.startsWith('zlib.') || host.includes('.z-lib.') || host.includes('.zlib.') || host.startsWith('1lib.');
}

export function isFileDownloadUrl(value) {
  try {
    const url = new URL(value);
    return /\.(pdf|epub|cbz|cbr|mobi|azw3?)($|\?)/i.test(url.pathname) || url.pathname.toLowerCase().includes('/download/');
  } catch {
    return false;
  }
}

export function safeSourceUrl(value) {
  const text = cleanText(value, 2000);
  if (!text) return null;
  try {
    const url = new URL(text);
    if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password) return null;
    if (isBlockedBibliographicHost(url.hostname) || isFileDownloadUrl(url.href)) return null;
    return url.href;
  } catch {
    return null;
  }
}

export function blockedRecordUrl(value) {
  try {
    return isBlockedBibliographicHost(new URL(value).hostname);
  } catch {
    return false;
  }
}

function hostAllowed(hostname) {
  const host = hostname.toLowerCase();
  const suffixes = ['wikidata.org', 'loc.gov', 'openlibrary.org', 'archive.org', 'issn.org', 'pocketmags.com', 'googleapis.com'];
  return suffixes.some((suffix) => host === suffix || host.endsWith('.' + suffix));
}

export function normalizeCover(value) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (day) {
    const year = Number(day[1]);
    const month = Number(day[2]);
    const date = Number(day[3]);
    if (year < 1000 || year > 2100 || month < 1 || month > 12 || date < 1 || date > 31) return null;
    return text;
  }
  const month = /^(\d{4})-(\d{2})$/.exec(text);
  if (month && Number(month[1]) >= 1000 && Number(month[1]) <= 2100 && Number(month[2]) >= 1 && Number(month[2]) <= 12) return text;
  if (/^\d{4}$/.test(text) && Number(text) >= 1000 && Number(text) <= 2100) return text;
  return null;
}

export function coverSpan(value) {
  if (typeof value !== 'string') return {start: null, end: null};
  const iso = value.match(/\b(\d{4}-\d{2}(?:-\d{2})?)\b/);
  if (iso) {
    const cover = normalizeCover(iso[1]);
    return {start: cover, end: cover};
  }
  const named = value.toLowerCase().match(new RegExp(`\\b(${monthPattern})\\.?\\s+(\\d{4})\\b`, 'i'));
  if (named) {
    const month = monthNames.findIndex((name) => name.startsWith(named[1].slice(0, 3)));
    if (month >= 0) {
      const cover = normalizeCover(`${named[2]}-${String(month + 1).padStart(2, '0')}`);
      return {start: cover, end: cover};
    }
  }
  const years = [...value.matchAll(/\b(1\d{3}|20\d{2})\b/g)].map((match) => match[1]);
  if (!years.length) return {start: null, end: null};
  const start = normalizeCover(years[0]);
  const end = normalizeCover(years.length > 1 ? years[years.length - 1] : years[0]);
  if (start && end && end < start) return {start: end, end: start};
  return {start, end};
}

export function periodicalStem(title) {
  const original = tidyTitle(title);
  if (!original) return null;
  let value = original;
  let cover = null;
  let issueLike = false;
  for (let count = 0; count < 4; count += 1) {
    const match = issueTail.exec(value);
    if (!match) break;
    issueLike = true;
    cover = cover || coverSpan(match[0]).start;
    value = value.slice(0, match.index).trim().replace(/[-–—|,:]\s*$/, '').trim();
  }
  const stemmed = tidyTitle(value);
  if (!stemmed || normalizeTitle(stemmed).length < 3) return issueLike ? null : {title: original, cover: null, issueLike: false};
  return {title: stemmed, cover, issueLike};
}

function earlier(left, right) {
  if (!left) return right || null;
  if (!right) return left;
  return left < right ? left : right;
}

function later(left, right) {
  if (!left) return right || null;
  if (!right) return left;
  return left > right ? left : right;
}

function unique(values) {
  const seen = new Set();
  const result = [];
  for (const value of values) {
    if (!value || seen.has(value)) continue;
    seen.add(value);
    result.push(value);
  }
  return result;
}

function parseArray(value) {
  if (!value) return [];
  if (Array.isArray(value)) return value;
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function parseObject(value) {
  if (!value) return {};
  if (typeof value === 'object' && !Array.isArray(value)) return value;
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function titleSearchText(record) {
  const parts = [record.title, record.publisher, record.issn, record.issnL, ...(record.aliases || [])];
  const folded = parts.filter(Boolean).map((value) => String(value).toLowerCase()).join(' ');
  const normalized = parts.filter(Boolean).map((value) => normalizeTitle(value)).join(' ');
  return `${folded} ${normalized}`.replace(/\s+/g, ' ').trim().slice(0, 4000);
}

export function buildSummary(record) {
  const parts = ['Title metadata only.'];
  if (record.country) parts.push(`Country: ${record.country}.`);
  if (record.frequency) parts.push(`Frequency: ${record.frequency}.`);
  if (record.startYear) parts.push(`Started: ${record.startYear}.`);
  if (record.coverStart || record.coverEnd) parts.push(`Covers: ${record.coverStart || '?'} to ${record.coverEnd || '?'}.`);
  if (record.sourceUrl) parts.push(record.sourceUrl);
  return parts.join(' ').slice(0, 1000);
}

function startYearOf(value) {
  const year = Number(value);
  if (!Number.isInteger(year) || year < 1000 || year > 2100) return null;
  return year;
}

function titleId(source, externalId) {
  const prefix = PREFIX[source] || 'src';
  const body = String(externalId).replace(/[^\w.-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 80);
  const hash = createHash('sha256').update(`${source}\n${externalId}`).digest('hex').slice(0, 32);
  if (!body) return `${prefix}:${hash}`;
  return `${prefix}:${body}`.slice(0, 120);
}

export function prepareTitle(input) {
  if (!input || typeof input !== 'object') return null;
  const source = typeof input.source === 'string' && /^[a-z0-9-]{2,32}$/.test(input.source) ? input.source : null;
  let externalId = cleanText(String(input.externalId || ''), 2000);
  if (externalId && externalId.length > 180) externalId = createHash('sha256').update(externalId).digest('hex');
  const title = tidyTitle(input.title);
  if (!source || !externalId || !title || normalizeTitle(title).length < 2) return null;
  if (input.sourceUrl && blockedRecordUrl(input.sourceUrl)) return {rejected: 'blocked-host'};
  const aliases = unique((Array.isArray(input.aliases) ? input.aliases : []).map((alias) => tidyTitle(alias)).filter(Boolean)).slice(0, 12);
  const issn = normalizeIssn(input.issn) || (validIssn(input.issn) ? input.issn : null);
  const issnL = normalizeIssn(input.issnL) || (validIssn(input.issnL) ? input.issnL : null);
  const extraIssns = unique([...(Array.isArray(input.issns) ? input.issns : []), issn, issnL].map((value) => normalizeIssn(value) || (validIssn(value) ? value : null)).filter(Boolean));
  const identifiers = {...parseObject(input.identifiers)};
  if (extraIssns.length) identifiers.issns = extraIssns;
  if (input.medium) identifiers.medium = cleanText(String(input.medium), 80);
  const cover = {
    start: normalizeCover(input.coverStart) || coverSpan(String(input.coverStart || '')).start,
    end: normalizeCover(input.coverEnd) || coverSpan(String(input.coverEnd || '')).end,
  };
  return {
    source,
    externalId,
    title,
    titleNorm: normalizeTitle(title),
    aliases,
    publisher: cleanText(input.publisher, 1000),
    publisherNorm: normalizeTitle(input.publisher || ''),
    issn,
    issnL,
    language: cleanText(input.language, 64),
    country: cleanText(input.country, 80),
    frequency: cleanText(input.frequency, 80),
    startYear: startYearOf(input.startYear),
    sourceUrl: safeSourceUrl(input.sourceUrl),
    coverStart: cover.start,
    coverEnd: cover.end && cover.start && cover.end < cover.start ? cover.start : cover.end,
    identifiers,
  };
}

function summaryOf(row) {
  return buildSummary({
    country: row.country,
    frequency: row.frequency,
    startYear: row.start_year,
    coverStart: row.cover_start,
    coverEnd: row.cover_end,
    sourceUrl: row.source_url,
  });
}

function mergeIdentifiers(left, right) {
  const merged = {...parseObject(left), ...parseObject(right)};
  merged.issns = unique([...(parseObject(left).issns || []), ...(parseObject(right).issns || [])].map((value) => normalizeIssn(value) || (validIssn(value) ? value : null)).filter(Boolean));
  if (!merged.issns.length) delete merged.issns;
  if (Array.isArray(parseObject(left).publishers) || Array.isArray(parseObject(right).publishers)) {
    merged.publishers = unique([...(parseObject(left).publishers || []), ...(parseObject(right).publishers || [])].map((value) => cleanText(value, 300)).filter(Boolean)).slice(0, 8);
  }
  return merged;
}

function changed(before, after) {
  const fields = ['publisher', 'publisher_norm', 'issn', 'issn_l', 'language', 'country', 'frequency', 'start_year', 'source_url', 'cover_start', 'cover_end', 'aliases_json', 'identifiers_json', 'summary', 'title_search', 'issn_checked', 'google_checked'];
  return fields.some((field) => before[field] !== after[field]);
}

const statements = new WeakMap();
// The same statements run for every title of a merge, so each is prepared once per database.
export function statement(db, sql) {
  let known = statements.get(db);
  if (!known) statements.set(db, known = new Map());
  let found = known.get(sql);
  if (!found) known.set(sql, found = db.prepare(sql));
  return found;
}

function applyPrepared(db, prepared, now, flags = {}) {
  const id = titleId(prepared.source, prepared.externalId);
  const alias = statement(db, 'SELECT title_id FROM ingest_aliases WHERE source=? AND external_id=?').get(prepared.source, prepared.externalId);
  let target = alias ? statement(db, 'SELECT * FROM ingest_titles WHERE id=?').get(alias.title_id) : null;
  let dropIssn = false;
  if (!target && prepared.issn) {
    const matches = statement(db, 'SELECT * FROM ingest_titles WHERE issn=? ORDER BY id LIMIT 3').all(prepared.issn);
    const compatible = matches.find((row) => titlesCompatible(row.title, prepared.title));
    if (compatible) target = compatible;
    else if (matches.length) dropIssn = true;
  }
  if (!target && prepared.publisherNorm) {
    target = statement(db, 'SELECT * FROM ingest_titles WHERE title_norm=? AND publisher_norm=? ORDER BY id LIMIT 1').get(prepared.titleNorm, prepared.publisherNorm) || null;
  }
  const stamp = typeof now === 'string' ? now : new Date(now).toISOString();
  if (!target) {
    const occupied = statement(db, 'SELECT source, external_id FROM ingest_titles WHERE id=?').get(id);
    const storedId = occupied && (occupied.source !== prepared.source || occupied.external_id !== prepared.externalId)
      ? `${(PREFIX[prepared.source] || 'src')}:${createHash('sha256').update(`${prepared.source}\n${prepared.externalId}`).digest('hex').slice(0, 32)}`
      : id;
    const issn = dropIssn ? null : prepared.issn;
    const identifiers = {...prepared.identifiers};
    if (dropIssn) identifiers.issnConflict = true;
    const row = {
      id: storedId,
      title: prepared.title,
      title_norm: prepared.titleNorm,
      publisher: prepared.publisher,
      publisher_norm: prepared.publisherNorm,
      issn,
      issn_l: prepared.issnL,
      language: prepared.language,
      country: prepared.country,
      frequency: prepared.frequency,
      start_year: prepared.startYear,
      source: prepared.source,
      source_url: prepared.sourceUrl,
      cover_start: prepared.coverStart,
      cover_end: prepared.coverEnd,
      external_id: prepared.externalId,
      aliases_json: prepared.aliases.length ? JSON.stringify(prepared.aliases) : null,
      identifiers_json: Object.keys(identifiers).length ? JSON.stringify(identifiers) : null,
      issn_checked: flags.issnChecked ? 1 : 0,
      google_checked: flags.googleChecked ? 1 : 0,
    };
    row.title_search = titleSearchText({title: row.title, publisher: row.publisher, issn: row.issn, issnL: row.issn_l, aliases: prepared.aliases});
    row.summary = summaryOf(row);
    statement(db, `INSERT INTO ingest_titles(id,title,title_norm,title_search,aliases_json,publisher,publisher_norm,issn,issn_l,language,country,frequency,start_year,source,source_url,cover_start,cover_end,external_id,identifiers_json,status,summary,issn_checked,google_checked,retrieved_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      row.id, row.title, row.title_norm, row.title_search, row.aliases_json, row.publisher, row.publisher_norm, row.issn, row.issn_l, row.language, row.country, row.frequency, row.start_year, row.source, row.source_url, row.cover_start, row.cover_end, row.external_id, row.identifiers_json, 'metadata-only', row.summary, row.issn_checked, row.google_checked, stamp, stamp,
    );
    statement(db, 'INSERT OR IGNORE INTO ingest_aliases(source, external_id, title_id) VALUES(?,?,?)').run(prepared.source, prepared.externalId, row.id);
    return {action: 'accepted', id: row.id};
  }
  const aliases = unique([...parseArray(target.aliases_json), ...prepared.aliases, prepared.title !== target.title ? prepared.title : null].map((value) => tidyTitle(value)).filter((value) => value && normalizeTitle(value) !== normalizeTitle(target.title))).slice(0, 12);
  const identifiers = mergeIdentifiers(target.identifiers_json, prepared.identifiers);
  if (dropIssn) identifiers.issnConflict = true;
  const next = {
    ...target,
    publisher: target.publisher || prepared.publisher,
    publisher_norm: target.publisher_norm || prepared.publisherNorm,
    issn: target.issn || (dropIssn ? null : prepared.issn),
    issn_l: target.issn_l || prepared.issnL,
    language: target.language || prepared.language,
    country: target.country || prepared.country,
    frequency: target.frequency || prepared.frequency,
    start_year: target.start_year && prepared.startYear ? Math.min(target.start_year, prepared.startYear) : (target.start_year || prepared.startYear),
    source_url: target.source_url || prepared.sourceUrl,
    cover_start: earlier(target.cover_start, prepared.coverStart),
    cover_end: later(target.cover_end, prepared.coverEnd),
    aliases_json: aliases.length ? JSON.stringify(aliases) : null,
    identifiers_json: Object.keys(identifiers).length ? JSON.stringify(identifiers) : null,
    issn_checked: flags.issnChecked ? 1 : (target.issn || !prepared.issn ? target.issn_checked : 0),
    google_checked: flags.googleChecked ? 1 : target.google_checked,
  };
  next.title_search = titleSearchText({title: next.title, publisher: next.publisher, issn: next.issn, issnL: next.issn_l, aliases});
  next.summary = summaryOf(next);
  statement(db, 'INSERT OR IGNORE INTO ingest_aliases(source, external_id, title_id) VALUES(?,?,?)').run(prepared.source, prepared.externalId, target.id);
  if (!changed(target, next)) return {action: 'skipped', id: target.id, reason: 'duplicate'};
  statement(db, `UPDATE ingest_titles SET title_search=?, aliases_json=?, publisher=?, publisher_norm=?, issn=?, issn_l=?, language=?, country=?, frequency=?, start_year=?, source_url=?, cover_start=?, cover_end=?, identifiers_json=?, summary=?, issn_checked=?, google_checked=?, updated_at=? WHERE id=?`).run(
    next.title_search, next.aliases_json, next.publisher, next.publisher_norm, next.issn, next.issn_l, next.language, next.country, next.frequency, next.start_year, next.source_url, next.cover_start, next.cover_end, next.identifiers_json, next.summary, next.issn_checked, next.google_checked, stamp, target.id,
  );
  return {action: 'accepted', id: target.id, merged: true};
}

function transact(db, fn) {
  // Inside a caller's own transaction the work simply joins it.
  if (db.isTransaction) return fn();
  db.exec('BEGIN IMMEDIATE');
  try {
    const value = fn();
    db.exec('COMMIT');
    return value;
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* keep the original failure */ }
    throw error;
  }
}

export function openCatalogueIngest(filename = ':memory:') {
  if (filename !== ':memory:') mkdirSync(path.dirname(filename), {recursive: true});
  const db = new DatabaseSync(filename);
  db.exec(filename === ':memory:' ? 'PRAGMA busy_timeout=5000;' : 'PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA busy_timeout=5000; PRAGMA cache_size=-262144;');
  db.exec(INGEST_SCHEMA_SQL);
  return db;
}

export function upsertCatalogueTitle(db, input, now = new Date().toISOString()) {
  const prepared = prepareTitle(input);
  if (!prepared) return {action: 'skipped', reason: 'invalid'};
  if (prepared.rejected) return {action: 'skipped', reason: prepared.rejected};
  return transact(db, () => applyPrepared(db, prepared, now));
}

export function upsertCatalogueTitles(db, records, now = new Date().toISOString()) {
  return transact(db, () => {
    let accepted = 0;
    let skipped = 0;
    for (const record of records) {
      const prepared = prepareTitle(record);
      if (!prepared || prepared.rejected) {
        skipped += 1;
        continue;
      }
      const result = applyPrepared(db, prepared, now);
      if (result.action === 'accepted') accepted += 1;
      else skipped += 1;
    }
    return {accepted, skipped};
  });
}

export function saveCheckpoint(db, source, fields, now = new Date().toISOString()) {
  const stamp = typeof now === 'string' ? now : new Date(now).toISOString();
  db.prepare(`INSERT INTO ingest_checkpoints(source, status, cursor_json, accepted, skipped, errors, note, updated_at)
    VALUES(?,?,?,?,?,?,?,?)
    ON CONFLICT(source) DO UPDATE SET status=excluded.status, cursor_json=excluded.cursor_json, accepted=excluded.accepted, skipped=excluded.skipped, errors=excluded.errors, note=excluded.note, updated_at=excluded.updated_at`)
    .run(source, fields.status, JSON.stringify(fields.cursor || {}), fields.accepted || 0, fields.skipped || 0, fields.errors || 0, fields.note || null, stamp);
}

export function readCheckpoint(db, source) {
  const row = db.prepare('SELECT * FROM ingest_checkpoints WHERE source=?').get(source);
  if (!row) return null;
  return {source: row.source, status: row.status, cursor: JSON.parse(row.cursor_json), accepted: row.accepted, skipped: row.skipped, errors: row.errors, note: row.note, updatedAt: row.updated_at};
}

export function ingestStatus(db) {
  const sources = db.prepare('SELECT * FROM ingest_checkpoints ORDER BY source').all().map((row) => ({
    source: row.source,
    status: row.status,
    cursor: JSON.parse(row.cursor_json),
    accepted: row.accepted,
    skipped: row.skipped,
    errors: row.errors,
    note: row.note,
    updatedAt: row.updated_at,
  }));
  const totals = sources.reduce((sum, source) => ({
    accepted: sum.accepted + source.accepted,
    skipped: sum.skipped + source.skipped,
    errors: sum.errors + source.errors,
  }), {accepted: 0, skipped: 0, errors: 0});
  const meta = db.prepare('SELECT started_at, deadline_at, document FROM ingest_meta WHERE id=1').get();
  return {
    stored: db.prepare('SELECT COUNT(*) AS n FROM ingest_titles').get().n,
    ...totals,
    sources,
    startedAt: meta?.started_at || null,
    deadlineAt: meta?.deadline_at || null,
    meta: meta ? JSON.parse(meta.document) : null,
  };
}

export async function writeCheckpointSnapshot(db, file, extra = {}) {
  const status = ingestStatus(db);
  const body = JSON.stringify({
    schemaVersion: 1,
    database: 'runtime/catalogue-ingest.sqlite',
    mysqlSchema: 'site/catalogue/v1/schema.sql',
    mysqlLoad: 'Call loadMysqlPage() and insert publications, then editions. Cover range is extra.coverStart/extra.coverEnd and publications.summary.',
    ...status,
    ...extra,
    writtenAt: new Date().toISOString(),
  }, null, 2) + '\n';
  await mkdir(path.dirname(file), {recursive: true});
  const temporary = `${file}.${process.pid}.tmp`;
  await writeFile(temporary, body);
  try {
    await rename(temporary, file);
  } catch (error) {
    if (error.code !== 'EPERM' && error.code !== 'EEXIST') throw error;
    await unlink(file);
    await rename(temporary, file);
  }
  return status;
}

export function loadMysqlPage(db, {afterId = '', limit = 500} = {}) {
  const size = Math.min(1000, Math.max(1, Number(limit) || 500));
  const rows = db.prepare('SELECT * FROM ingest_titles WHERE id > ? ORDER BY id LIMIT ?').all(String(afterId || ''), size);
  return rows.map(mysqlRowsFromTitle);
}

export function mysqlRowsFromTitle(row) {
  const aliases = parseArray(row.aliases_json);
  const publication = {
    id: String(row.id).slice(0, 128),
    title: String(row.title).slice(0, 1000),
    title_search: String(row.title_search || titleSearchText({title: row.title, publisher: row.publisher, issn: row.issn, issnL: row.issn_l, aliases})).slice(0, 4000),
    aliases_json: aliases.length ? JSON.stringify(aliases).slice(0, 65000) : null,
    publisher: row.publisher ? String(row.publisher).slice(0, 1000) : null,
    status: 'metadata-only',
    summary: row.summary ? String(row.summary).slice(0, 1000) : null,
    source: String(row.source).slice(0, 32),
    updated_at: row.updated_at,
  };
  const edition = {
    id: `${publication.id}:ed`.slice(0, 128),
    publication_id: publication.id,
    label: String(row.language || 'Title record').slice(0, 1000),
    language: String(row.language || 'und').slice(0, 64),
    market: row.country ? String(row.country).slice(0, 64) : null,
    status: 'source-supplied',
    issn: row.issn || null,
    issn_l: row.issn_l || null,
  };
  return {
    publication,
    edition,
    extra: {
      country: row.country || null,
      frequency: row.frequency || null,
      startYear: row.start_year || null,
      sourceUrl: row.source_url || null,
      coverStart: row.cover_start || null,
      coverEnd: row.cover_end || null,
      externalId: row.external_id,
    },
  };
}

export function wikidataSliceQuery({classId, low, high, limit}) {
  if (!/^Q[1-9]\d{0,11}$/.test(classId)) throw new Error('invalid_wikidata_class');
  if (!Number.isSafeInteger(low) || !Number.isSafeInteger(high) || !Number.isSafeInteger(limit) || low < 1 || high <= low || high > 300_000_000 || limit < 1 || limit > 500) throw new Error('invalid_wikidata_slice');
  // The inner limit is one row per item. Grouping collapses optional ISSNs and
  // labels so a full page still has `limit` bindings and is treated as truncated.
  return `SELECT ?item (SAMPLE(?preferred) AS ?itemLabel) (SAMPLE(?issn) AS ?issn) (SAMPLE(?issnL) AS ?issnL) (SAMPLE(?publisherLabel) AS ?publisherLabel) (SAMPLE(?countryLabel) AS ?countryLabel) (SAMPLE(?languageLabel) AS ?languageLabel) (SAMPLE(?inception) AS ?inception) (SAMPLE(?ended) AS ?ended) WHERE {
  {
    SELECT ?item WHERE {
      ?item wdt:P31 wd:${classId} .
      BIND(xsd:integer(STRAFTER(STR(?item), "http://www.wikidata.org/entity/Q")) AS ?qid)
      FILTER(?qid >= ${low} && ?qid < ${high})
    }
    LIMIT ${limit}
  }
  OPTIONAL { ?item rdfs:label ?en . FILTER(LANG(?en)="en") }
  OPTIONAL { ?item rdfs:label ?label }
  BIND(COALESCE(?en, ?label) AS ?preferred)
  OPTIONAL { ?item wdt:P236 ?issn }
  OPTIONAL { ?item wdt:P7363 ?issnL }
  OPTIONAL { ?item wdt:P123 ?publisher . ?publisher rdfs:label ?publisherLabel . FILTER(LANG(?publisherLabel)="en") }
  OPTIONAL { ?item wdt:P495 ?country . ?country rdfs:label ?countryLabel . FILTER(LANG(?countryLabel)="en") }
  OPTIONAL { ?item wdt:P407 ?language . ?language rdfs:label ?languageLabel . FILTER(LANG(?languageLabel)="en") }
  OPTIONAL { ?item wdt:P571 ?inception }
  OPTIONAL { ?item wdt:P576 ?ended }
}
GROUP BY ?item`;
}

export function wikidataPageTruncated(payload, limit = WIKIDATA_PAGE_LIMIT) {
  const bindings = payload?.results?.bindings;
  return Array.isArray(bindings) && bindings.length >= limit;
}

function bindingValue(row, key) {
  const value = row?.[key]?.value;
  return typeof value === 'string' ? value : null;
}

function qidOf(value) {
  const match = /^https?:\/\/www\.wikidata\.org\/entity\/(Q[1-9]\d*)$/.exec(value || '');
  return match ? match[1] : null;
}

function wikidataDate(value) {
  const match = /^(-?\d{1,6})-(\d{2})/.exec(String(value || '').trim());
  if (!match) return {year: null, cover: null};
  const year = Number(match[1]);
  if (!Number.isInteger(year) || year < 1000 || year > 2100) return {year: null, cover: null};
  const month = Number(match[2]);
  const cover = month >= 1 && month <= 12 ? `${year}-${String(month).padStart(2, '0')}` : String(year);
  return {year, cover};
}

function labelOrNull(value) {
  const text = cleanText(value, 500);
  if (!text || /^Q\d+$/.test(text)) return null;
  return text;
}

export function parseWikidataBindings(payload, {classId = null} = {}) {
  const rows = payload?.results?.bindings;
  if (!Array.isArray(rows)) throw new Error('invalid_wikidata_page');
  const grouped = new Map();
  for (const row of rows) {
    const qid = qidOf(bindingValue(row, 'item'));
    const title = tidyTitle(labelOrNull(bindingValue(row, 'itemLabel')));
    if (!qid || !title) continue;
    const current = grouped.get(qid) || {
      title,
      source: 'wikidata',
      externalId: qid,
      sourceUrl: `https://www.wikidata.org/wiki/${qid}`,
      issns: [],
      issnL: null,
      publishers: [],
      language: null,
      country: null,
      startYear: null,
      coverStart: null,
      coverEnd: null,
      identifiers: {wikidata: qid, ...(classId ? {wikidataClass: classId} : {})},
    };
    const issn = normalizeIssn(bindingValue(row, 'issn'));
    const issnL = normalizeIssn(bindingValue(row, 'issnL'));
    if (issn) current.issns.push(issn);
    if (issnL && !current.issnL) current.issnL = issnL;
    const publisher = labelOrNull(bindingValue(row, 'publisherLabel'));
    if (publisher) current.publishers.push(publisher);
    current.language = current.language || labelOrNull(bindingValue(row, 'languageLabel'));
    current.country = current.country || labelOrNull(bindingValue(row, 'countryLabel'));
    const started = wikidataDate(bindingValue(row, 'inception'));
    const ended = wikidataDate(bindingValue(row, 'ended'));
    if (started.year && (!current.startYear || started.year < current.startYear)) current.startYear = started.year;
    current.coverStart = earlier(current.coverStart, started.cover);
    current.coverEnd = later(current.coverEnd, ended.cover);
    grouped.set(qid, current);
  }
  return [...grouped.values()].map((record) => ({
    ...record,
    issn: record.issns[0] || null,
    publisher: record.publishers[0] || null,
    identifiers: {...record.identifiers, issns: unique(record.issns), publishers: unique(record.publishers).slice(0, 8)},
  }));
}

export function parseOpenLibraryPage(payload) {
  if (!payload || !Array.isArray(payload.docs)) throw new Error('invalid_openlibrary_page');
  const records = [];
  for (const doc of payload.docs) {
    const key = typeof doc?.key === 'string' ? doc.key.match(/^\/works\/(OL\d+W)$/)?.[1] : null;
    const title = tidyTitle(doc?.title);
    if (!key || !title) continue;
    const publisher = Array.isArray(doc.publisher) ? doc.publisher.find((value) => typeof value === 'string') : (typeof doc.publisher === 'string' ? doc.publisher : null);
    const language = Array.isArray(doc.language) ? doc.language.find((value) => typeof value === 'string') : (typeof doc.language === 'string' ? doc.language : null);
    const issn = Array.isArray(doc.issn) ? doc.issn.map(normalizeIssn).find(Boolean) : normalizeIssn(doc.issn);
    records.push({
      title,
      publisher: publisher || null,
      language: language || null,
      issn: issn || null,
      startYear: startYearOf(doc.first_publish_year),
      source: 'openlibrary',
      externalId: key,
      sourceUrl: `https://openlibrary.org/works/${key}`,
      identifiers: doc.cover_edition_key ? {openLibraryEdition: String(doc.cover_edition_key).slice(0, 40)} : {openLibrary: key},
    });
  }
  return {records, numFound: Number.isFinite(payload.numFound) ? payload.numFound : null};
}

function firstText(value) {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.find((item) => typeof item === 'string') || null;
  return null;
}

export function parseArchivePage(payload, {phase = 'texts'} = {}) {
  const docs = payload?.response?.docs;
  if (!Array.isArray(docs)) throw new Error('invalid_archive_page');
  const records = [];
  for (const doc of docs) {
    const identifier = typeof doc?.identifier === 'string' && /^[A-Za-z0-9._-]{1,200}$/.test(doc.identifier) ? doc.identifier : null;
    const rawTitle = firstText(doc?.title);
    if (!identifier || !rawTitle) continue;
    const stem = periodicalStem(rawTitle);
    if (!stem) continue;
    const publisher = firstText(doc.publisher);
    const language = firstText(doc.language);
    const span = coverSpan(firstText(doc.date) || '');
    const cover = stem.cover || span.start;
    const issueLike = phase === 'texts' && stem.issueLike;
    const externalId = issueLike ? `stem:${normalizeTitle(stem.title)}|${normalizeTitle(publisher || '')}|${normalizeTitle(language || '')}` : identifier;
    records.push({
      title: stem.title,
      publisher: publisher || null,
      language: language || null,
      issn: normalizeIssn(firstText(doc.issn)),
      source: 'internet-archive',
      externalId,
      sourceUrl: `https://archive.org/details/${identifier}`,
      coverStart: earlier(cover, span.start),
      coverEnd: later(cover, span.end),
      identifiers: {internetArchive: identifier},
    });
  }
  return {records, numFound: Number.isFinite(payload?.response?.numFound) ? payload.response.numFound : null};
}

export function parseLocResults(payload) {
  if (!payload || !Array.isArray(payload.results)) throw new Error('invalid_loc_page');
  const records = [];
  for (const result of payload.results) {
    const formats = [result?.original_format, result?.online_format].flat().filter((value) => typeof value === 'string').map((value) => value.toLowerCase());
    if (formats.length && !formats.some((value) => /periodical|magazine|journal|serial|newspaper/.test(value))) continue;
    const title = tidyTitle(firstText(result?.title) || result?.title);
    const id = typeof result?.id === 'string' ? result.id : (typeof result?.url === 'string' ? result.url : null);
    if (!title || !id) continue;
    let externalId = null;
    let sourceUrl = null;
    try {
      const url = new URL(id, 'https://www.loc.gov');
      if (!hostAllowed(url.hostname) || isFileDownloadUrl(url.href)) continue;
      externalId = `${url.pathname}${url.search}`.replace(/[^\w./:-]+/g, '-').slice(0, 180) || url.href;
      sourceUrl = url.href;
    } catch {
      continue;
    }
    const span = coverSpan(firstText(result?.date) || result?.date || '');
    const contributor = Array.isArray(result?.contributor) ? result.contributor.find((value) => typeof value === 'string') : null;
    const language = Array.isArray(result?.language) ? result.language.find((value) => typeof value === 'string') : null;
    records.push({
      title,
      publisher: contributor || null,
      language: language || null,
      source: 'library-of-congress',
      externalId,
      sourceUrl,
      coverStart: span.start,
      coverEnd: span.end,
      startYear: span.start ? startYearOf(Number(span.start.slice(0, 4))) : null,
    });
  }
  return {records, total: Number.isFinite(payload?.pagination?.of) ? payload.pagination.of : null, next: Boolean(payload?.pagination?.next)};
}

function countryFromSpatial(value) {
  const list = Array.isArray(value) ? value : (value ? [value] : []);
  for (const item of list) {
    if (typeof item !== 'string') continue;
    const iso = item.match(/iso:code:3166:([A-Z]{2})\b/);
    if (iso) return iso[1];
  }
  return null;
}

export function parseIssnLinkedData(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  if (payload.identifiedBy || payload['@context'] || payload.mainTitle) {
    const issn = normalizeIssn(payload.identifier || payload.issnBibo || payload.issnSchema || payload.identifiedBy?.['#ISSN']?.value);
    if (!issn) return null;
    const keyTitle = tidyTitle(payload.identifiedBy?.['#KeyTitle']?.value || payload.identifiedBy?.['#KeyTitle']?.mainTitle?.['@value'] || payload.mainTitle || (Array.isArray(payload.name) ? payload.name[0] : payload.name));
    return {
      title: keyTitle,
      issn,
      issnL: normalizeIssn(payload.identifiedBy?.['#ISSN-L']?.value),
      country: countryFromSpatial(payload.spatial),
      medium: typeof payload.format === 'string' ? cleanText(payload.format.replace(/^medium:/, ''), 80) : null,
      sourceUrl: `https://issn.org/resource/ISSN/${issn}?format=json`,
    };
  }
  const issn = normalizeIssn(payload.issn);
  const title = tidyTitle(payload.keyTitle || payload.title);
  if (!issn || !title) return null;
  return {title, issn, issnL: normalizeIssn(payload.issnL), country: cleanText(payload.country, 80), medium: cleanText(payload.medium, 80), sourceUrl: safeSourceUrl(payload.url)};
}

export function recordsFromMainstream(catalogue) {
  if (!catalogue || !Array.isArray(catalogue.publications)) return [];
  const editions = new Map((catalogue.editions || []).map((row) => [row.id, row.document || row]));
  const covers = new Map();
  for (const issue of catalogue.issues || []) {
    const document = issue.document || issue;
    const edition = editions.get(document.editionId);
    const cover = normalizeCover(document.coverDate);
    if (!edition?.publicationId || !cover) continue;
    const range = covers.get(edition.publicationId) || {start: cover, end: cover};
    range.start = earlier(range.start, cover);
    range.end = later(range.end, cover);
    covers.set(edition.publicationId, range);
  }
  return catalogue.publications.map((row) => {
    const document = row.document || row;
    const edition = [...editions.values()].find((item) => item.publicationId === row.id);
    const range = covers.get(row.id);
    return {
      title: document.title,
      publisher: document.publisher || null,
      language: edition?.language || null,
      country: edition?.market || null,
      aliases: Array.isArray(document.aliases) ? document.aliases : [],
      source: 'mainstream-seed',
      externalId: row.id,
      sourceUrl: `https://magarr.media/catalogue/mainstream-v1.json#${encodeURIComponent(row.id)}`,
      coverStart: range?.start || null,
      coverEnd: range?.end || null,
    };
  }).filter((record) => tidyTitle(record.title));
}

export async function readMainstreamRecords(root) {
  const file = path.join(root, 'site', 'catalogue', 'mainstream-v1.json');
  return recordsFromMainstream(JSON.parse(await readFile(file, 'utf8')));
}

function providerTitle(label) {
  return tidyTitle(String(label || '').split(/\s+—\s+|\s+\(/)[0]);
}

export async function defaultPublisherTitles({fetcher = fetch, sleep = delay} = {}) {
  const {PublisherIssues, magazineProviders} = await import('../src/publisher-issues.mjs');
  const client = new PublisherIssues({fetcher});
  const records = [];
  const errors = [];
  let first = true;
  for (const provider of magazineProviders) {
    if (typeof provider.url !== 'string' || !provider.url.startsWith('https://')) continue;
    if (!first) await sleep(2200);
    first = false;
    try {
      const preview = await client.preview({provider: provider.id, sourceUrl: provider.url});
      const covers = (preview.issues || []).map((issue) => normalizeCover(issue.coverDate)).filter(Boolean).sort();
      const title = providerTitle(provider.label);
      if (!title) continue;
      records.push({
        title,
        source: 'publisher-adapter',
        externalId: provider.id,
        sourceUrl: provider.url,
        coverStart: covers[0] || null,
        coverEnd: covers.at(-1) || null,
      });
    } catch (error) {
      errors.push({externalId: provider.id, code: error.code || 'publisher_unavailable'});
    }
  }
  return {records, errors};
}

function nowMs(now) {
  const value = now();
  return typeof value === 'number' ? value : Date.parse(value);
}

function stampOf(now) {
  return new Date(nowMs(now)).toISOString();
}

function readMeta(db) {
  return db.prepare('SELECT started_at, deadline_at, document FROM ingest_meta WHERE id=1').get() || null;
}

function writeMeta(db, started, deadline, document) {
  db.prepare('INSERT INTO ingest_meta(id, started_at, deadline_at, document) VALUES(1,?,?,?) ON CONFLICT(id) DO UPDATE SET document=excluded.document')
    .run(started, deadline, JSON.stringify(document || {}));
}

async function cachedJson(cache, provider, key, loader) {
  if (cache) {
    try {
      const hit = cache.get(provider, key);
      if (hit !== undefined) return {value: hit, network: false};
    } catch { /* the key is still fetched */ }
  }
  const value = await loader();
  if (cache) {
    try { cache.put(provider, key, value, {ttlHours: remoteMetadataTtlHours}); } catch { /* a page larger than the cache is still used once */ }
  }
  return {value, network: true};
}

function failureKind(error) {
  if (error?.name === 'TimeoutError' || error?.code === 'TimeoutError' || error?.name === 'AbortError') return 'timeout';
  if (error?.status === 429 || error?.status === 503 || error?.code === 'rate_limited' || error?.code === 'google_books_rate_limited') return 'rate';
  if (error?.status) return 'http';
  return 'other';
}

async function readResponse(response, maxBytes) {
  if (response.status === 429 || response.status === 503) {
    await response.body?.cancel().catch(() => {});
    const retryAfter = Number(response.headers.get('retry-after'));
    throw Object.assign(new Error('rate_limited'), {code: 'rate_limited', status: response.status, retryAfter: Number.isFinite(retryAfter) ? retryAfter : null});
  }
  const finalUrl = new URL(response.url || 'https://invalid.local/');
  if (response.url && (!hostAllowed(finalUrl.hostname) || isBlockedBibliographicHost(finalUrl.hostname) || isFileDownloadUrl(finalUrl.href))) {
    await response.body?.cancel().catch(() => {});
    throw Object.assign(new Error('host_not_allowed'), {code: 'host_not_allowed', status: response.status});
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw Object.assign(new Error(`http_${response.status}`), {code: `http_${response.status}`, status: response.status});
  }
  return (await readBoundedResponse(response, maxBytes)).toString('utf8');
}

async function fetchJson(fetchImpl, url, {method = 'GET', headers = {}, body = null, timeout = 30000, maxBytes = 4_000_000} = {}) {
  const target = new URL(url);
  if (!hostAllowed(target.hostname) || isBlockedBibliographicHost(target.hostname) || isFileDownloadUrl(target.href)) throw Object.assign(new Error('host_not_allowed'), {code: 'host_not_allowed'});
  const response = await fetchImpl(target, {method, redirect: 'follow', signal: AbortSignal.timeout(timeout), headers: {'User-Agent': USER_AGENT, Accept: 'application/json', ...headers}, body});
  const text = await readResponse(response, maxBytes);
  try {
    return JSON.parse(text);
  } catch {
    throw Object.assign(new Error('invalid_json'), {code: 'invalid_json'});
  }
}

async function fetchText(fetchImpl, url, {timeout = 20000, maxBytes = 2_000_000, accept = 'text/html'} = {}) {
  const target = new URL(url);
  if (!hostAllowed(target.hostname) || isFileDownloadUrl(target.href)) throw Object.assign(new Error('host_not_allowed'), {code: 'host_not_allowed'});
  const response = await fetchImpl(target, {redirect: 'follow', signal: AbortSignal.timeout(timeout), headers: {'User-Agent': USER_AGENT, Accept: accept}});
  return readResponse(response, maxBytes);
}

function cursorSummary(cursor) {
  if (!cursor || typeof cursor !== 'object') return null;
  if (Array.isArray(cursor.stack)) return {classIndex: cursor.classIndex, ranges: cursor.stack.length};
  if (cursor.offset != null) return {subjectIndex: cursor.subjectIndex, offset: cursor.offset};
  if (cursor.page != null) return {phaseIndex: cursor.phaseIndex ?? null, page: cursor.page};
  if (cursor.index != null) return {index: cursor.index};
  return null;
}

function fewerNote(note, accepted, minimum) {
  if (accepted >= minimum) return note;
  const text = `fewer than expected (${accepted})`;
  return note ? `${note}; ${text}` : text;
}

export async function runCatalogueIngest(options = {}) {
  const db = options.db;
  const now = options.now || (() => new Date().toISOString());
  const sleep = options.sleep || delay;
  const fetchImpl = options.fetchImpl || fetch;
  const log = options.log || (() => {});
  const cache = options.cache || null;
  const classes = options.wikidataClasses || wikidataClasses;
  const subjects = options.openLibrarySubjects || openLibrarySubjects;
  const phases = options.archivePhases || archivePhases;
  const terms = options.pocketmagsTerms || 'abcdefghijklmnopqrstuvwxyz'.split('');
  const mysql = options.mysql || {configured: false, missingUser: true};
  const hasGoogle = Boolean(options.hasGoogleBooksApiKey || options.googleSearch);
  const hasIssnSearch = Boolean(options.hasIssnSearchCredential);
  let meta = readMeta(db);
  if (!meta) {
    const started = stampOf(now);
    const deadline = options.deadlineAt || new Date(nowMs(now) + DAY_MS).toISOString();
    meta = {started_at: started, deadline_at: deadline, document: '{}'};
    writeMeta(db, started, deadline, {mysql: mysql.missingUser ? 'missing-user' : 'configured'});
  }
  const past = () => nowMs(now) >= Date.parse(meta.deadline_at);
  const emit = async (event) => {
    try { await log(event); } catch { /* a log failure must not stop the ingest */ }
  };
  const snap = async () => {
    if (!options.checkpointPath) return ingestStatus(db);
    return writeCheckpointSnapshot(db, options.checkpointPath, {mysql: mysql.missingUser ? 'missing-user' : 'configured'});
  };
  if (past()) {
    await emit({event: 'deadline', deadlineAt: meta.deadline_at});
    await snap();
    return ingestStatus(db);
  }
  const mark = (source, fields) => saveCheckpoint(db, source, fields, stampOf(now));
  const skipIfOpen = (source, note) => {
    const current = readCheckpoint(db, source);
    if (current && ['complete', 'skipped', 'blocked'].includes(current.status)) return;
    mark(source, {status: 'skipped', cursor: {}, note});
  };
  if (!hasIssnSearch) skipIfOpen('issn-portal', 'not configured');
  skipIfOpen('magzter', 'not configured');
  skipIfOpen('zinio', 'not configured');
  if (!hasGoogle) skipIfOpen('google-books', 'googleBooksApiKey not configured');

  const commitPage = async (source, state) => {
    mark(source, state);
    const status = await snap();
    await emit({event: 'page', source, status: state.status, accepted: state.accepted, skipped: state.skipped, errors: state.errors, stored: status.stored, cursor: cursorSummary(state.cursor), note: state.note || null});
    return status;
  };

  const finish = async (source, state, minimum) => {
    state.status = 'complete';
    if (minimum) state.note = fewerNote(state.note, state.accepted, minimum);
    await commitPage(source, state);
  };

  async function runSeed() {
    const current = readCheckpoint(db, 'mainstream-seed');
    if (current?.status === 'complete') return;
    let records = [];
    if (Array.isArray(options.mainstreamRecords)) records = options.mainstreamRecords;
    else if (options.root) records = await readMainstreamRecords(options.root);
    const counts = upsertCatalogueTitles(db, records, stampOf(now));
    await finish('mainstream-seed', {status: 'running', cursor: {done: true}, accepted: counts.accepted, skipped: counts.skipped, errors: records.length ? 0 : 1, note: records.length ? null : 'mainstream catalogue missing'}, 1);
  }

  async function runPublishers() {
    const current = readCheckpoint(db, 'publisher-adapters');
    if (current?.status === 'complete') return;
    const loader = options.loadPublisherTitles || defaultPublisherTitles;
    const loaded = await loader({fetcher: fetchImpl, sleep});
    const records = Array.isArray(loaded) ? loaded : (loaded.records || []);
    const errors = Array.isArray(loaded) ? [] : (loaded.errors || []);
    const counts = upsertCatalogueTitles(db, records, stampOf(now));
    await finish('publisher-adapters', {status: 'running', cursor: {done: true}, accepted: counts.accepted, skipped: counts.skipped, errors: errors.length, note: errors.length ? errors.map((error) => error.code || error.externalId).slice(0, 6).join(',') : null}, 1);
  }

  async function runWikidata() {
    let state = readCheckpoint(db, 'wikidata') || {status: 'running', cursor: {classIndex: 0, stack: [{low: 1, high: QID_CEILING}], delayMs: 8000}, accepted: 0, skipped: 0, errors: 0, note: null};
    if (!state.cursor?.delayMs || state.cursor.delayMs < 8000) state.cursor.delayMs = 8000;
    if (['complete', 'blocked'].includes(state.status)) return;
    let rateStreak = 0;
    while (!past()) {
      const cursor = state.cursor;
      if (cursor.classIndex >= classes.length) {
        await finish('wikidata', state, 5000);
        return;
      }
      if (!cursor.stack.length) {
        cursor.classIndex += 1;
        if (cursor.classIndex >= classes.length) {
          await finish('wikidata', state, 5000);
          return;
        }
        cursor.stack = [{low: 1, high: QID_CEILING}];
        await commitPage('wikidata', state);
        continue;
      }
      const range = cursor.stack[cursor.stack.length - 1];
      const classId = classes[cursor.classIndex].id;
      const query = wikidataSliceQuery({classId, low: range.low, high: range.high, limit: WIKIDATA_PAGE_LIMIT});
      try {
        const {value, network} = await cachedJson(cache, 'wikidata', query, async () => {
          let last = null;
          for (const endpoint of ['https://query.wikidata.org/sparql', 'https://query-next.wikidata.org/sparql']) {
            try {
              return await fetchJson(fetchImpl, endpoint, {method: 'POST', timeout: 40000, maxBytes: 6_000_000, headers: {Accept: 'application/sparql-results+json', 'Content-Type': 'application/x-www-form-urlencoded'}, body: new URLSearchParams({query})});
            } catch (error) {
              last = error;
              if (failureKind(error) === 'rate') throw error;
            }
          }
          throw last;
        });
        const records = parseWikidataBindings(value, {classId}).map((record) => ({...record, identifiers: {...record.identifiers, wikidataClass: classes[cursor.classIndex].name}}));
        const counts = upsertCatalogueTitles(db, records, stampOf(now));
        state.accepted += counts.accepted;
        state.skipped += counts.skipped;
        rateStreak = 0;
        if (state.note === 'rate limit') state.note = null;
        cursor.stack.pop();
        if (wikidataPageTruncated(value) && range.high - range.low > 1) {
          const mid = range.low + Math.floor((range.high - range.low) / 2);
          cursor.stack.push({low: mid, high: range.high}, {low: range.low, high: mid});
        }
        state.status = 'running';
        await commitPage('wikidata', state);
        if (network) await sleep(cursor.delayMs || 4000);
      } catch (error) {
        const kind = failureKind(error);
        if (kind === 'rate') {
          rateStreak += 1;
          cursor.delayMs = Math.min(60_000, (cursor.delayMs || 4000) * 2);
          state.errors += 1;
          state.note = 'rate limit';
          await commitPage('wikidata', state);
          if (rateStreak >= 6) {
            state.status = 'blocked';
            await commitPage('wikidata', state);
            return;
          }
          const wait = error.retryAfter && error.retryAfter > 0 && error.retryAfter < 900 ? error.retryAfter * 1000 : Math.min(900_000, 30_000 * rateStreak);
          await sleep(wait);
          continue;
        }
        if ((kind === 'timeout' || kind === 'http' || kind === 'other') && range.high - range.low > 1) {
          const mid = range.low + Math.floor((range.high - range.low) / 2);
          cursor.stack.pop();
          cursor.stack.push({low: mid, high: range.high}, {low: range.low, high: mid});
          state.errors += 1;
          await commitPage('wikidata', state);
          await sleep(2000);
          continue;
        }
        cursor.stack.pop();
        state.errors += 1;
        state.note = state.note || error.code || kind;
        await commitPage('wikidata', state);
      }
    }
  }

  async function runLoc() {
    let state = readCheckpoint(db, 'library-of-congress') || {status: 'running', cursor: {page: 1}, accepted: 0, skipped: 0, errors: 0, note: null};
    if (['complete', 'blocked'].includes(state.status)) return;
    let rateStreak = 0;
    while (!past()) {
      const page = state.cursor.page || 1;
      if (page > 5000) {
        state.note = 'stopped after 5000 pages';
        await finish('library-of-congress', state, 1000);
        return;
      }
      const url = `https://www.loc.gov/search/?fa=original-format:periodical&fo=json&c=100&sp=${page}`;
      try {
        const {value, network} = await cachedJson(cache, 'library-of-congress', url, () => fetchJson(fetchImpl, url, {timeout: 30000}));
        const parsed = parseLocResults(value);
        const counts = upsertCatalogueTitles(db, parsed.records, stampOf(now));
        state.accepted += counts.accepted;
        state.skipped += counts.skipped;
        rateStreak = 0;
        if (!parsed.records.length || parsed.records.length < 100 || (parsed.total != null && page * 100 >= parsed.total)) {
          await finish('library-of-congress', state, 1000);
          return;
        }
        state.cursor = {page: page + 1};
        await commitPage('library-of-congress', state);
        if (network) await sleep(2000);
      } catch (error) {
        const kind = failureKind(error);
        state.errors += 1;
        if (error.status === 403 || error.code === 'http_403') {
          state.status = 'blocked';
          state.note = 'www.loc.gov returned 403';
          await commitPage('library-of-congress', state);
          return;
        }
        if (kind === 'rate') {
          rateStreak += 1;
          state.note = 'rate limit';
          await commitPage('library-of-congress', state);
          if (rateStreak >= 4) {
            state.status = 'blocked';
            await commitPage('library-of-congress', state);
            return;
          }
          await sleep(60_000);
          continue;
        }
        state.status = 'blocked';
        state.note = error.code || kind;
        await commitPage('library-of-congress', state);
        return;
      }
    }
  }

  async function runOpenLibrary() {
    let state = readCheckpoint(db, 'openlibrary') || {status: 'running', cursor: {subjectIndex: 0, offset: 0}, accepted: 0, skipped: 0, errors: 0, note: null};
    if (['complete', 'blocked'].includes(state.status)) return;
    let rateStreak = 0;
    while (!past()) {
      if (state.cursor.subjectIndex >= subjects.length) {
        await finish('openlibrary', state, 5000);
        return;
      }
      const subject = subjects[state.cursor.subjectIndex];
      const offset = state.cursor.offset || 0;
      const url = `https://openlibrary.org/search.json?${new URLSearchParams({q: subject.q, limit: '100', offset: String(offset), fields: 'key,title,publisher,language,first_publish_year,issn'})}`;
      try {
        const {value, network} = await cachedJson(cache, 'openlibrary', url, () => fetchJson(fetchImpl, url, {timeout: 30000}));
        const parsed = parseOpenLibraryPage(value);
        const counts = upsertCatalogueTitles(db, parsed.records, stampOf(now));
        state.accepted += counts.accepted;
        state.skipped += counts.skipped;
        rateStreak = 0;
        const reported = parsed.numFound;
        if (offset >= 200000 || parsed.records.length < 100 || (reported != null && offset + parsed.records.length >= reported)) {
          if (reported != null && offset + parsed.records.length + 100 < reported) state.note = fewerNote(state.note, state.accepted, reported);
          state.cursor = {subjectIndex: state.cursor.subjectIndex + 1, offset: 0};
        } else state.cursor = {subjectIndex: state.cursor.subjectIndex, offset: offset + 100};
        await commitPage('openlibrary', state);
        if (network) await sleep(1100);
      } catch (error) {
        state.errors += 1;
        if (failureKind(error) === 'rate') {
          rateStreak += 1;
          state.note = 'rate limit';
          await commitPage('openlibrary', state);
          if (rateStreak >= 4) {
            state.status = 'blocked';
            await commitPage('openlibrary', state);
            return;
          }
          await sleep(60_000);
          continue;
        }
        state.status = 'blocked';
        state.note = error.code || failureKind(error);
        await commitPage('openlibrary', state);
        return;
      }
    }
  }

  async function runArchive() {
    let state = readCheckpoint(db, 'internet-archive') || {status: 'running', cursor: {phaseIndex: 0, page: 1}, accepted: 0, skipped: 0, errors: 0, note: null};
    if (['complete', 'blocked'].includes(state.status)) return;
    let rateStreak = 0;
    while (!past()) {
      if (state.cursor.phaseIndex >= phases.length) {
        await finish('internet-archive', state, 500);
        return;
      }
      const phase = phases[state.cursor.phaseIndex];
      const page = state.cursor.page || 1;
      if (page > 20000) {
        state.cursor = {phaseIndex: state.cursor.phaseIndex + 1, page: 1};
        state.note = 'page cap';
        await commitPage('internet-archive', state);
        continue;
      }
      const url = new URL('https://archive.org/advancedsearch.php');
      url.searchParams.set('q', phase.query);
      url.searchParams.set('output', 'json');
      url.searchParams.set('rows', '100');
      url.searchParams.set('page', String(page));
      url.searchParams.append('sort[]', 'identifier asc');
      for (const field of ['identifier', 'title', 'publisher', 'date', 'language', 'issn']) url.searchParams.append('fl[]', field);
      try {
        const {value, network} = await cachedJson(cache, 'internet-archive', url.href, () => fetchJson(fetchImpl, url, {timeout: 30000}));
        const parsed = parseArchivePage(value, {phase: phase.name});
        const counts = upsertCatalogueTitles(db, parsed.records, stampOf(now));
        state.accepted += counts.accepted;
        state.skipped += counts.skipped;
        rateStreak = 0;
        if (parsed.records.length < 100) state.cursor = {phaseIndex: state.cursor.phaseIndex + 1, page: 1};
        else state.cursor = {phaseIndex: state.cursor.phaseIndex, page: page + 1};
        await commitPage('internet-archive', state);
        if (network) await sleep(2000);
      } catch (error) {
        state.errors += 1;
        if (failureKind(error) === 'rate') {
          rateStreak += 1;
          state.note = 'rate limit';
          await commitPage('internet-archive', state);
          if (rateStreak >= 4) {
            state.status = 'blocked';
            await commitPage('internet-archive', state);
            return;
          }
          await sleep(90_000);
          continue;
        }
        state.cursor = {phaseIndex: state.cursor.phaseIndex + 1, page: 1};
        state.note = error.code || failureKind(error);
        await commitPage('internet-archive', state);
      }
    }
  }

  async function runPocket() {
    let state = readCheckpoint(db, 'pocketmags') || {status: 'running', cursor: {index: 0}, accepted: 0, skipped: 0, errors: 0, note: null};
    if (['complete', 'blocked'].includes(state.status)) return;
    const {pocketmagsTitles} = await import('../src/publication-discovery.mjs');
    let layoutErrors = 0;
    while (!past()) {
      if (state.cursor.index >= terms.length) {
        await finish('pocketmags', state, 10);
        return;
      }
      const term = terms[state.cursor.index];
      const url = new URL('https://pocketmags.com/search/results');
      url.searchParams.set('term', term);
      try {
        const html = await fetchText(fetchImpl, url);
        const items = pocketmagsTitles(html);
        const records = items.map((item) => ({title: item.title, source: 'pocketmags', externalId: item.sourceUrl || item.id, sourceUrl: item.sourceUrl}));
        const counts = upsertCatalogueTitles(db, records, stampOf(now));
        state.accepted += counts.accepted;
        state.skipped += counts.skipped;
        state.cursor = {index: state.cursor.index + 1};
        await commitPage('pocketmags', state);
        await sleep(3000);
      } catch (error) {
        state.errors += 1;
        if (error.code === 'publication_provider_layout_changed' || error.code === 'publication_provider_invalid') layoutErrors += 1;
        if (failureKind(error) === 'rate' || error.status === 403 || layoutErrors >= 2) {
          state.status = 'blocked';
          state.note = failureKind(error) === 'rate' ? 'rate limit' : (error.code || 'blocked');
          await commitPage('pocketmags', state);
          return;
        }
        state.cursor = {index: state.cursor.index + 1};
        state.note = error.code || failureKind(error);
        await commitPage('pocketmags', state);
        await sleep(3000);
      }
    }
  }

  async function runIssnEnrichment() {
    let state = readCheckpoint(db, 'issn-enrichment') || {status: 'running', cursor: {}, accepted: 0, skipped: 0, errors: 0, note: null};
    if (['complete', 'blocked'].includes(state.status)) return;
    const failures = new Map();
    while (!past()) {
      const row = db.prepare('SELECT * FROM ingest_titles WHERE issn IS NOT NULL AND issn_checked=0 ORDER BY id LIMIT 1').get();
      if (!row) {
        await finish('issn-enrichment', state, 0);
        return;
      }
      const url = `https://issn.org/resource/ISSN/${row.issn}?format=json`;
      try {
        const {value} = await cachedJson(cache, 'issn-portal', url, () => fetchJson(fetchImpl, url, {timeout: 20000, headers: {Accept: 'application/ld+json, application/json'}}));
        const parsed = parseIssnLinkedData(value);
        if (parsed) {
          const result = upsertCatalogueTitle(db, {
            title: row.title,
            source: row.source,
            externalId: row.external_id,
            publisher: row.publisher,
            issn: row.issn,
            issnL: parsed.issnL,
            country: parsed.country,
            language: row.language,
            aliases: parsed.title && normalizeTitle(parsed.title) !== normalizeTitle(row.title) ? [parsed.title] : [],
            medium: parsed.medium,
            sourceUrl: row.source_url,
          }, stampOf(now));
          if (result.action === 'accepted') state.accepted += 1;
          else state.skipped += 1;
        } else state.skipped += 1;
        db.prepare('UPDATE ingest_titles SET issn_checked=1, updated_at=? WHERE id=?').run(stampOf(now), row.id);
        await commitPage('issn-enrichment', state);
        await sleep(2000);
      } catch (error) {
        const count = (failures.get(row.id) || 0) + 1;
        failures.set(row.id, count);
        state.errors += 1;
        if (failureKind(error) === 'rate') {
          state.note = 'rate limit';
          state.status = 'blocked';
          await commitPage('issn-enrichment', state);
          return;
        }
        if (count >= 2 || error.status === 404) db.prepare('UPDATE ingest_titles SET issn_checked=1 WHERE id=?').run(row.id);
        state.note = error.code || failureKind(error);
        await commitPage('issn-enrichment', state);
        await sleep(2000);
      }
    }
  }

  async function runGoogle() {
    let state = readCheckpoint(db, 'google-books') || {status: 'running', cursor: {}, accepted: 0, skipped: 0, errors: 0, note: null};
    if (['complete', 'blocked', 'skipped'].includes(state.status)) return;
    if (!hasGoogle) {
      mark('google-books', {status: 'skipped', cursor: {}, note: 'googleBooksApiKey not configured'});
      return;
    }
    let client = null;
    if (options.googleSearch) client = {search: (query) => options.googleSearch(query)};
    else {
      const {GoogleBooks} = await import('../src/google-books.mjs');
      client = new GoogleBooks({fetcher: fetchImpl, getKey: options.getKey || (() => ''), metadataCache: cache || undefined});
    }
    while (!past()) {
      const row = db.prepare('SELECT * FROM ingest_titles WHERE google_checked=0 ORDER BY id LIMIT 1').get();
      if (!row) {
        await finish('google-books', state, 0);
        return;
      }
      const query = row.title.slice(0, 100);
      if (normalizeTitle(query).length < 2) {
        db.prepare('UPDATE ingest_titles SET google_checked=1 WHERE id=?').run(row.id);
        state.skipped += 1;
        continue;
      }
      try {
        const result = await client.search({query, maxResults: 5});
        const match = (result.items || []).find((item) => normalizeTitle(item.title) === normalizeTitle(row.title));
        if (match) {
          const outcome = upsertCatalogueTitle(db, {
            title: row.title,
            source: row.source,
            externalId: row.external_id,
            publisher: match.publisher || null,
            language: match.language || null,
            issn: row.issn,
            sourceUrl: row.source_url,
            coverStart: normalizeCover(match.publishedDate),
            coverEnd: normalizeCover(match.publishedDate),
            identifiers: {googleBooks: match.id},
          }, stampOf(now));
          if (outcome.action === 'accepted') state.accepted += 1;
          else state.skipped += 1;
        } else state.skipped += 1;
        db.prepare('UPDATE ingest_titles SET google_checked=1, updated_at=? WHERE id=?').run(stampOf(now), row.id);
        await commitPage('google-books', state);
        await sleep(1200);
      } catch (error) {
        if (error.code === 'google_books_rate_limited' && error.quota === false) {
          await sleep(1200);
          continue;
        }
        if (error.code === 'google_books_rate_limited' || failureKind(error) === 'rate') {
          state.errors += 1;
          state.status = 'blocked';
          state.note = 'rate limit';
          await commitPage('google-books', state);
          return;
        }
        if (error.code === 'google_books_key_or_access_rejected' || error.code === 'google_books_key_required') {
          state.status = 'blocked';
          state.note = error.code === 'google_books_key_required' ? 'googleBooksApiKey not configured' : 'googleBooksApiKey rejected';
          await commitPage('google-books', state);
          return;
        }
        db.prepare('UPDATE ingest_titles SET google_checked=1 WHERE id=?').run(row.id);
        state.errors += 1;
        state.note = error.code || 'google_books_unavailable';
        await commitPage('google-books', state);
      }
    }
  }

  const steps = [
    ['mainstream-seed', runSeed],
    ['publisher-adapters', runPublishers],
    ['wikidata', runWikidata],
    ['library-of-congress', runLoc],
    ['openlibrary', runOpenLibrary],
    ['internet-archive', runArchive],
    ['pocketmags', runPocket],
    ['issn-enrichment', runIssnEnrichment],
    ['google-books', runGoogle],
  ];
  await emit({event: 'start', deadlineAt: meta.deadline_at, mysql: mysql.missingUser ? 'missing-user' : 'configured', googleBooksApiKey: hasGoogle ? 'configured' : 'not configured', issnPortalSearch: hasIssnSearch ? 'configured' : 'not configured'});
  for (const [source, run] of steps) {
    if (past()) break;
    const current = readCheckpoint(db, source);
    if (current && ['complete', 'skipped', 'blocked'].includes(current.status)) continue;
    await emit({event: 'source', source, status: 'running'});
    await run();
  }
  const done = ingestStatus(db);
  if (!past()) writeMeta(db, meta.started_at, meta.deadline_at, {...(done.meta || {}), mysql: mysql.missingUser ? 'missing-user' : 'configured', note: 'sources exhausted before deadline'});
  await snap();
  await emit({event: 'done', stored: done.stored, accepted: done.accepted, skipped: done.skipped, errors: done.errors, deadlineAt: meta.deadline_at});
  return ingestStatus(db);
}

export function mysqlAvailability(root) {
  const present = (name) => typeof process.env[name] === 'string' && process.env[name].trim() !== '';
  const file = existsSync(path.join(root, 'magarr-private', 'catalogue-db.php'));
  const configured = file || (present('MAGARR_MYSQL_HOST') && present('MAGARR_MYSQL_DATABASE') && present('MAGARR_MYSQL_USER') && present('MAGARR_MYSQL_PASSWORD'));
  return {configured, missingUser: !configured};
}

export function issnSearchConfigured() {
  if ((process.env.ISSN_API_TOKEN || '').trim() || (process.env.ISSN_API_KEY || '').trim()) return true;
  const user = (process.env.ISSN_PORTAL_USERNAME || '').trim();
  const pass = (process.env.ISSN_PORTAL_PASS || process.env.ISSN_PORTAL_PASSWORD || '').trim();
  return Boolean(user && pass);
}

async function readGoogle(root) {
  try {
    const record = JSON.parse(await readFile(path.join(root, 'runtime', 'connection-secrets', 'publication-discovery.json'), 'utf8'));
    const key = typeof record?.googleBooksApiKey === 'string' ? record.googleBooksApiKey.trim() : '';
    const enabled = record?.settings?.enabledGoogleBooks !== false;
    return {configured: Boolean(key) && enabled, getKey: () => key};
  } catch {
    return {configured: false, getKey: () => ''};
  }
}

function invokedDirectly() {
  const entry = process.argv[1];
  if (!entry) return false;
  try { return import.meta.url === pathToFileURL(entry).href; } catch { return false; }
}

async function alreadyRunning(pidFile) {
  try {
    const pid = Number(await readFile(pidFile, 'utf8'));
    if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid) return null;
    process.kill(pid, 0);
    return pid;
  } catch {
    return null;
  }
}

async function main() {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const paths = catalogueIngestPaths(root);
  await mkdir(path.dirname(paths.database), {recursive: true});
  const existingPid = await alreadyRunning(paths.pid);
  if (existingPid) {
    console.log(JSON.stringify({event: 'already-running', pid: existingPid, checkpoint: 'runtime/catalogue-ingest.checkpoint.json'}));
    return;
  }
  await writeFile(paths.pid, String(process.pid));
  const removePid = () => { try { unlinkSync(paths.pid); } catch { /* already gone */ } };
  process.on('SIGINT', () => { removePid(); process.exit(0); });
  process.on('SIGTERM', () => { removePid(); process.exit(0); });
  const google = await readGoogle(root);
  const secret = google.configured ? google.getKey() : '';
  const log = async (event) => {
    let text = JSON.stringify({at: new Date().toISOString(), ...event});
    if (secret.length >= 8) text = text.split(secret).join('[redacted]');
    await appendFile(paths.log, `${text}\n`);
    if (event.event !== 'page' || (event.cursor && (event.cursor.page === 1 || event.cursor.offset === 0 || event.cursor.ranges))) console.log(text);
  };
  let cache = null;
  try {
    const {MetadataCache} = await import('../src/metadata-cache.mjs');
    cache = new MetadataCache({filename: paths.cache});
  } catch {
    cache = null;
  }
  const db = openCatalogueIngest(paths.database);
  try {
    let failures = 0;
    while (Date.now() < Date.parse((readMeta(db) || {deadline_at: new Date(Date.now() + DAY_MS).toISOString()}).deadline_at)) {
      try {
        const status = await runCatalogueIngest({
          db,
          root,
          checkpointPath: paths.checkpoint,
          cache,
          log,
          mysql: mysqlAvailability(root),
          hasGoogleBooksApiKey: google.configured,
          getKey: google.getKey,
          hasIssnSearchCredential: issnSearchConfigured(),
        });
        const unfinished = status.sources.some((source) => source.status === 'running');
        if (!unfinished || Date.now() >= Date.parse(status.deadlineAt)) break;
        failures = 0;
      } catch (error) {
        failures += 1;
        await log({event: 'restart', code: error.code || error.name || 'error'});
        if (failures >= 20) break;
        await delay(Math.min(60_000, 5000 * failures));
      }
    }
  } finally {
    try { cache?.close(); } catch { /* cache busy */ }
    try { db.close(); } catch { /* already closed */ }
    removePid();
  }
}

if (invokedDirectly()) {
  main().catch((error) => {
    console.log(JSON.stringify({event: 'fatal', code: error.code || error.name || 'error'}));
    process.exitCode = 1;
  });
}
