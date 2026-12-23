import { DatabaseSync } from 'node:sqlite';
import { TextIndex } from './text-index.mjs';

const tiers = new Set(['current', 'historic']);
const precisions = new Set(['unknown', 'year', 'month', 'day']);
const releaseStatuses = new Set(['unknown', 'estimated', 'confirmed']);
const coverPatterns = {
  year: /^\d{4}$/,
  month: /^\d{4}-(0[1-9]|1[0-2])$/,
  day: /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/,
};

function recordOf(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid catalogue record');
  return value;
}

function pick(record, ...keys) {
  for (const key of keys) if (Object.prototype.hasOwnProperty.call(record, key)) return record[key];
  return undefined;
}

function identity(value) {
  if (typeof value !== 'string' || value.length < 1 || value.length > 200 || value.trim() !== value || /[\u0000-\u001f\u007f]/.test(value)) throw new Error('Invalid catalogue identity');
  return value;
}

function requiredText(value, name) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 1000) throw new Error(`Missing ${name}`);
  return value.trim();
}

function optionalText(value, name, limit = 1000) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || value.trim().length > limit) throw new Error(`Invalid ${name}`);
  const text = value.trim();
  return text || null;
}

function timestamp(value) {
  if (value == null || value === '') return new Date().toISOString();
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) throw new Error('Invalid updated at');
  return new Date(value).toISOString();
}

function checksumIssn(text) {
  const digits = text.replace('-', '');
  let sum = 0;
  for (let i = 0; i < 8; i++) sum += (digits[i] === 'X' ? 10 : Number(digits[i])) * (8 - i);
  return sum % 11 === 0;
}

function parseIssn(value) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string') throw new Error('Invalid ISSN');
  const text = value.trim().toUpperCase();
  if (!/^\d{4}-\d{3}[\dX]$/.test(text)) throw new Error('Invalid ISSN');
  if (!checksumIssn(text)) throw new Error('Invalid ISSN checksum');
  return text;
}

function lookupIssn(value) {
  if (value == null || value === '') return null;
  let text = String(value).trim().toUpperCase();
  const compact = text.replace(/[\s-]/g, '');
  if (/^\d{7}[\dX]$/.test(compact)) text = `${compact.slice(0, 4)}-${compact.slice(4)}`;
  try { return parseIssn(text); } catch { return null; }
}

function calendarDay(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
}

function coverFields(precision, coverDate) {
  if (!precisions.has(precision)) throw new Error('Invalid cover precision');
  if (precision === 'unknown') {
    if (!(coverDate == null || coverDate === '')) throw new Error('Cover date disagrees with precision');
    return { cover_precision: 'unknown', cover_date: null };
  }
  if (typeof coverDate !== 'string' || !coverPatterns[precision].test(coverDate)) throw new Error('Cover date disagrees with precision');
  if (precision === 'day' && !calendarDay(coverDate)) throw new Error('Invalid calendar day');
  return { cover_precision: precision, cover_date: coverDate };
}

function releaseFields(status, releaseDate) {
  if (!releaseStatuses.has(status)) throw new Error('Invalid release status');
  const absent = releaseDate == null || releaseDate === '';
  if (status === 'unknown') {
    if (!absent) throw new Error('Invalid release date');
    return { release_status: 'unknown', release_date: null };
  }
  if (absent || !calendarDay(releaseDate)) throw new Error('Invalid release date');
  return { release_status: status, release_date: releaseDate };
}

function isbnOf(value) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string') throw new Error('Invalid ISBN');
  const text = value.trim();
  if (!text) return null;
  const digits = text.replace(/-/g, '');
  if (!/^(?:\d{10}|\d{13})$/.test(digits)) throw new Error('Invalid ISBN');
  return text;
}

function tokens(value) {
  return String(value || '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
}

// The title's words between single spaces, so " word " finds a whole word. Most titles are plain ASCII,
// which needs no decomposition.
function wordLine(title) {
  if (typeof title === 'string' && /^[\x00-\x7f]*$/.test(title)) return ` ${title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `;
  return ` ${tokens(title).join(' ')} `;
}

function queryWords(query) {
  if (typeof query !== 'string') return null;
  const words = tokens(query);
  if (!words.length || words.join('').length < 2) return null;
  return words;
}

function titleFromRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    title: row.title,
    issn: row.issn,
    issnL: row.issn_l,
    publisher: row.publisher,
    country: row.country,
    language: row.language,
    tier: row.tier,
    source: row.source,
    sourceUrl: row.source_url,
    updatedAt: row.updated_at,
  };
}

function issueFromRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    titleId: row.title_id,
    label: row.label,
    coverDate: row.cover_date,
    coverPrecision: row.cover_precision,
    releaseDate: row.release_date,
    releaseStatus: row.release_status,
    isbn: row.isbn,
    number: row.number,
    source: row.source,
    updatedAt: row.updated_at,
  };
}

function titleRow(record) {
  const value = recordOf(record);
  const tier = pick(value, 'tier');
  if (!tiers.has(tier)) throw new Error('Invalid tier');
  return {
    id: identity(pick(value, 'id')),
    title: requiredText(pick(value, 'title'), 'title'),
    issn: parseIssn(pick(value, 'issn')),
    issn_l: parseIssn(pick(value, 'issnL', 'issn_l')),
    publisher: optionalText(pick(value, 'publisher'), 'publisher'),
    country: optionalText(pick(value, 'country'), 'country'),
    language: optionalText(pick(value, 'language'), 'language'),
    tier,
    source: requiredText(pick(value, 'source'), 'source'),
    source_url: optionalText(pick(value, 'sourceUrl', 'source_url'), 'source URL', 2000),
    updated_at: timestamp(pick(value, 'updatedAt', 'updated_at')),
  };
}

function issueRow(record) {
  const value = recordOf(record);
  const cover = coverFields(pick(value, 'coverPrecision', 'cover_precision'), pick(value, 'coverDate', 'cover_date'));
  const release = releaseFields(pick(value, 'releaseStatus', 'release_status'), pick(value, 'releaseDate', 'release_date'));
  return {
    id: identity(pick(value, 'id')),
    title_id: identity(pick(value, 'titleId', 'title_id')),
    label: requiredText(pick(value, 'label'), 'label'),
    cover_date: cover.cover_date,
    cover_precision: cover.cover_precision,
    release_date: release.release_date,
    release_status: release.release_status,
    isbn: isbnOf(pick(value, 'isbn')),
    number: optionalText(pick(value, 'number'), 'number'),
    source: requiredText(pick(value, 'source'), 'source'),
    updated_at: timestamp(pick(value, 'updatedAt', 'updated_at')),
  };
}

function transact(db, fn) {
  // Part of a larger write: the caller commits or rolls back.
  if (db.isTransaction) return fn();
  db.exec('BEGIN IMMEDIATE');
  try {
    fn();
    db.exec('COMMIT');
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* keep the original failure */ }
    throw error;
  }
}

export class MagazineCatalogue {
  constructor(database) {
    if (!(database instanceof DatabaseSync)) throw new Error('Catalogue database required');
    this.db = database;
    this.db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
    this.db.exec(`CREATE TABLE IF NOT EXISTS catalogue_titles (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      issn TEXT,
      issn_l TEXT,
      publisher TEXT,
      country TEXT,
      language TEXT,
      tier TEXT NOT NULL CHECK (tier IN ('current', 'historic')),
      source TEXT NOT NULL,
      source_url TEXT,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS catalogue_issues (
      id TEXT PRIMARY KEY,
      title_id TEXT NOT NULL,
      label TEXT NOT NULL,
      cover_date TEXT,
      cover_precision TEXT NOT NULL CHECK (cover_precision IN ('unknown', 'year', 'month', 'day')),
      release_date TEXT,
      release_status TEXT NOT NULL CHECK (release_status IN ('unknown', 'estimated', 'confirmed')),
      isbn TEXT,
      number TEXT,
      source TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (title_id) REFERENCES catalogue_titles(id)
    );
    CREATE INDEX IF NOT EXISTS catalogue_titles_issn ON catalogue_titles(issn);
    CREATE INDEX IF NOT EXISTS catalogue_titles_issn_l ON catalogue_titles(issn_l);
    CREATE INDEX IF NOT EXISTS catalogue_issues_title ON catalogue_issues(title_id);`);
  }

  upsertTitle(record) {
    const row = titleRow(record);
    transact(this.db, () => {
      this.db.prepare(`INSERT INTO catalogue_titles(id,title,issn,issn_l,publisher,country,language,tier,source,source_url,updated_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET title=excluded.title,issn=excluded.issn,issn_l=excluded.issn_l,publisher=excluded.publisher,country=excluded.country,language=excluded.language,tier=excluded.tier,source=excluded.source,source_url=excluded.source_url,updated_at=excluded.updated_at`)
        .run(row.id, row.title, row.issn, row.issn_l, row.publisher, row.country, row.language, row.tier, row.source, row.source_url, row.updated_at);
    });
    return titleFromRow(this.db.prepare('SELECT * FROM catalogue_titles WHERE id=?').get(row.id));
  }

  upsertIssue(record) {
    const row = issueRow(record);
    transact(this.db, () => {
      if (!this.db.prepare('SELECT 1 AS ok FROM catalogue_titles WHERE id=?').get(row.title_id)) throw new Error('Catalogue title does not exist');
      this.db.prepare(`INSERT INTO catalogue_issues(id,title_id,label,cover_date,cover_precision,release_date,release_status,isbn,number,source,updated_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET title_id=excluded.title_id,label=excluded.label,cover_date=excluded.cover_date,cover_precision=excluded.cover_precision,release_date=excluded.release_date,release_status=excluded.release_status,isbn=excluded.isbn,number=excluded.number,source=excluded.source,updated_at=excluded.updated_at`)
        .run(row.id, row.title_id, row.label, row.cover_date, row.cover_precision, row.release_date, row.release_status, row.isbn, row.number, row.source, row.updated_at);
    });
    return issueFromRow(this.db.prepare('SELECT * FROM catalogue_issues WHERE id=?').get(row.id));
  }

  searchTitles(query, options = {}) {
    const words = queryWords(query);
    if (!words) return [];
    const limit = Number.isInteger(options) ? options : options?.limit;
    const substring = !Number.isInteger(options) && options?.substring === true;
    const cap = Number.isInteger(limit) && limit >= 1 && limit <= 1000 ? limit : 25;

    const wanted = (substring ? words : words.map(word => ` ${word} `)).sort((a, b) => b.length - a.length);
    this.titleIndex ??= new TextIndex(this.db, {
      table: 'catalogue_titles',
      all: 'SELECT rowid AS row, title FROM catalogue_titles ORDER BY updated_at DESC, id ASC',
      one: 'SELECT rowid AS row, title FROM catalogue_titles WHERE rowid=?',
      lines: row => [wordLine(row.title)],
      entry: row => row.row,
    });
    const {ordered, fresh} = this.titleIndex.select([{column: 0, needle: wanted[0], accept: line => wanted.every(word => line(0).includes(word))}], {limit: cap});
    this.titleRows ??= this.db.prepare('SELECT * FROM catalogue_titles WHERE rowid IN (SELECT value FROM json_each(?)) ORDER BY updated_at DESC, id ASC LIMIT ?');
    return this.titleRows.all(JSON.stringify([...ordered, ...fresh]), cap).map(titleFromRow);
  }

  titleByIssn(issn) {
    const key = lookupIssn(issn);
    if (!key) return null;
    return titleFromRow(this.db.prepare('SELECT * FROM catalogue_titles WHERE issn=? OR issn_l=? ORDER BY updated_at DESC, id ASC LIMIT 1').get(key, key));
  }

  issuesFor(titleId) {
    if (typeof titleId !== 'string' || !titleId) return [];
    return this.db.prepare('SELECT * FROM catalogue_issues WHERE title_id=? ORDER BY cover_date IS NULL, cover_date, id').all(titleId).map(issueFromRow);
  }

  hasIssn(issn) {
    const key = lookupIssn(issn);
    if (!key) return false;
    return !!this.db.prepare('SELECT 1 AS ok FROM catalogue_titles WHERE issn=? OR issn_l=? LIMIT 1').get(key, key);
  }
}
