// Decides whether a library file belongs to one catalogue issue.
// A filename, a page count, or a PDF title is not enough on its own.
// Acceptance needs a unique ISBN, or two independent signals that name the same issue.
import {normalize, parseCoverDate} from './matcher.mjs';
import {parseImportFilename} from '../web/import-recognition.js';

const packPattern = /\b(pack|collection|complete|full year|all issues|issues collection)\b/i;

function isbn13Valid(digits) {
  if (!/^97[89]\d{10}$/.test(digits)) return false;
  let sum = 0;
  for (let index = 0; index < 12; index += 1) sum += Number(digits[index]) * (index % 2 ? 3 : 1);
  return (10 - (sum % 10)) % 10 === Number(digits[12]);
}

function isbn10Valid(digits) {
  if (!/^\d{9}[\dX]$/.test(digits)) return false;
  let sum = 0;
  for (let index = 0; index < 10; index += 1) sum += (digits[index] === 'X' ? 10 : Number(digits[index])) * (10 - index);
  return sum % 11 === 0;
}

function collectIsbns(text) {
  const found = new Set();
  const labeled = text.matchAll(/ISBN(?:-1[03])?[^0-9]{0,8}([0-9][0-9\-\s]{8,20}[0-9Xx])/gi);
  for (const match of labeled) {
    const digits = match[1].replace(/[^0-9Xx]/g, '').toUpperCase();
    if (isbn13Valid(digits) || isbn10Valid(digits)) found.add(digits);
  }
  for (const match of text.matchAll(/(?<![0-9])(97[89](?:[-\s]?\d){10})(?![0-9])/g)) {
    const digits = match[1].replace(/\D/g, '');
    if (isbn13Valid(digits)) found.add(digits);
  }
  return [...found];
}

function issnValid(value) {
  if (!/^\d{4}-\d{3}[\dX]$/.test(value)) return false;
  const digits = value.replace('-', '');
  let sum = 0;
  for (let index = 0; index < 8; index += 1) sum += (digits[index] === 'X' ? 10 : Number(digits[index])) * (8 - index);
  return sum % 11 === 0;
}

function collectIssns(text) {
  const withoutIsbn = text.replace(/ISBN(?:-1[03])?[^0-9]{0,8}[0-9][0-9\-\s]{8,20}[0-9Xx]/gi, ' ');
  const found = new Set();
  for (const match of withoutIsbn.matchAll(/\b(\d{4}-\d{3}[\dX])\b/g)) if (issnValid(match[1])) found.add(match[1]);
  for (const match of withoutIsbn.matchAll(/ISSN[^0-9]{0,6}(\d{4}-?\d{3}[\dX])/gi)) {
    const compact = match[1].replace('-', '').toUpperCase();
    const hyphenated = `${compact.slice(0, 4)}-${compact.slice(4)}`;
    if (issnValid(hyphenated)) found.add(hyphenated);
  }
  return [...found];
}

function pdfFields(text) {
  const fields = {};
  // Spaces only after the colon: an empty field must not take the next line as its value.
  for (const match of String(text || '').matchAll(/^([A-Za-z][A-Za-z ]{0,40}):[ \t]*(.*)$/gm)) fields[match[1].toLowerCase()] = match[2].trim();
  return fields;
}

function issueNumber(text) {
  const match = String(text || '').match(/\b(?:issue\s*(?:no\.?\s*)?|no\.?\s*|#\s*)(\d{1,6})\b/i);
  if (!match) return null;
  return String(Number(match[1]));
}

// Every issue of a magazine repeats its titles, so each title is prepared once instead of once per issue.
function titlesOf(issues) {
  const titles = new Map();
  for (const issue of issues) {
    for (const phrase of [issue?.publicationTitle, ...(issue?.aliases || [])]) {
      if (typeof phrase !== 'string') continue;
      if (!titles.has(phrase)) titles.set(phrase, {alias: normalize(phrase), publicationIds: new Set()});
      titles.get(phrase).publicationIds.add(issue.publicationId);
    }
  }
  return [...titles.values()].filter(title => title.alias.length >= 2);
}

function publicationIdFor(text, titles) {
  const normalized = normalize(text);
  let bestLength = 0;
  let ids = new Set();
  for (const {alias, publicationIds} of titles) {
    if (alias.length < bestLength || !normalized.includes(alias)) continue;
    const atStart = normalized === alias || normalized.startsWith(`${alias} `);
    const inside = normalized.includes(` ${alias} `) || normalized.endsWith(` ${alias}`);
    if (!atStart && !inside) continue;
    if (alias.length > bestLength) {
      bestLength = alias.length;
      ids = new Set(publicationIds);
    } else for (const id of publicationIds) ids.add(id);
  }
  return ids.size === 1 ? [...ids][0] : null;
}

// A file name is read the way Library Import reads it when the release-name reader finds no date or number in it:
// other languages' month names, 14th, 2026.11.14, a bare number before the date.
function nameDate(name) {
  const release = parseCoverDate(name), file = parseImportFilename(name);
  const fuller = file.coverDate && file.datePrecision !== 'year' && (!release?.value || file.coverDate.length > release.value.length && file.coverDate.startsWith(release.value));
  return fuller ? {label: file.coverLabel, value: file.coverDate, precision: file.datePrecision} : release;
}

function nameNumber(name) {
  const marked = issueNumber(name);
  if (marked) return marked;
  const file = parseImportFilename(name);
  return /^\d{1,6}$/.test(file.number) ? String(Number(file.number)) : null;
}

function sameDate(parsed, issue) {
  return Boolean(parsed?.value && issue?.coverDate && parsed.value === issue.coverDate);
}

function withinMonth(parsed, issue) {
  return Boolean(parsed?.precision === 'day' && issue?.datePrecision === 'month' && issue.coverDate && parsed.value?.startsWith(`${issue.coverDate}-`));
}

function sameNumber(number, issue) {
  if (!number || issue?.number == null || issue.number === '') return false;
  return number === String(Number(issue.number));
}

function digitsOf(value) {
  return String(value || '').replace(/[^0-9Xx]/g, '').toUpperCase();
}

export function extractFileSignals({name = '', text = '', pages = null} = {}) {
  const fields = pdfFields(text);
  const pageText = fields.pages;
  const parsedPages = Number(pageText);
  return {
    name: String(name || ''),
    title: fields.title || '',
    subject: fields.subject || '',
    keywords: fields.keywords || '',
    isbns: collectIsbns(`${name}\n${text}`),
    issns: collectIssns(`${name}\n${text}`),
    pages: Number.isInteger(pages) && pages > 0 ? pages : Number.isInteger(parsedPages) && parsedPages > 0 ? parsedPages : null,
  };
}

function signalsFor(issue, file, {filenamePublication, metadataPublication, filenameDate, metadataDate, filenameNumber, metadataNumber}) {
  const signals = [];
  const isbn = digitsOf(issue.isbn);
  if (isbn && file.isbns.includes(isbn)) signals.push('isbn');
  const issn = issue.issn || issue.issnL;
  if (issn && file.issns.includes(issn) && (sameDate(filenameDate, issue) || sameDate(metadataDate, issue))) signals.push('issn-date');
  if (issn && file.issns.includes(issn) && (sameNumber(filenameNumber, issue) || sameNumber(metadataNumber, issue))) signals.push('issn-number');
  if (filenamePublication === issue.publicationId && sameDate(filenameDate, issue)) signals.push('filename-date');
  if (filenamePublication === issue.publicationId && sameNumber(filenameNumber, issue)) signals.push('filename-number');
  if (metadataPublication === issue.publicationId && sameDate(metadataDate, issue)) signals.push('metadata-date');
  if (metadataPublication === issue.publicationId && sameNumber(metadataNumber, issue)) signals.push('metadata-number');
  if (filenamePublication === issue.publicationId && withinMonth(filenameDate, issue)) signals.push('date-within-month');
  const candidate = filenamePublication === issue.publicationId || metadataPublication === issue.publicationId || signals.includes('isbn') || signals.some(signal => signal.startsWith('issn-'));
  if (candidate && Number.isInteger(issue.pages) && Number.isInteger(file.pages)) signals.push(issue.pages === file.pages ? 'pages' : 'pages-conflict');
  const identified = signals.some(signal => signal === 'isbn' || signal.startsWith('issn-') || signal.startsWith('filename-') || signal.startsWith('metadata-'));
  const namedElsewhere = (filenamePublication && filenamePublication !== issue.publicationId) || (metadataPublication && metadataPublication !== issue.publicationId);
  if (identified && namedElsewhere) signals.push('title-conflict');
  return signals;
}

function strength(signals) {
  if (signals.includes('pages-conflict') || signals.includes('title-conflict')) return 0;
  if (signals.includes('isbn')) return 3;
  const filename = signals.some(signal => signal.startsWith('filename-'));
  const metadata = signals.some(signal => signal.startsWith('metadata-'));
  const coded = signals.some(signal => signal.startsWith('issn-'));
  if (filename && metadata) return 2;
  if ((filename || metadata) && (coded || signals.includes('pages'))) return 2;
  if (coded && (filename || metadata || signals.includes('date-within-month'))) return 2;
  if (filename || metadata || coded) return 1;
  return 0;
}

export function identifyFile({name = '', text = '', pages = null, issues = []} = {}) {
  const file = extractFileSignals({name, text, pages});
  if (packPattern.test(file.name) || packPattern.test(file.title)) {
    return {decision: 'review', issueId: null, reasons: ['pack-requires-review'], signals: [], file};
  }
  const list = Array.isArray(issues) ? issues : [];
  const titles = titlesOf(list);
  const metadataText = [file.title, file.subject, file.keywords].filter(Boolean).join(' ');
  const named = {
    filenamePublication: publicationIdFor(file.name, titles),
    metadataPublication: publicationIdFor(metadataText, titles),
    filenameDate: nameDate(file.name),
    metadataDate: parseCoverDate(metadataText),
    filenameNumber: nameNumber(file.name),
    metadataNumber: issueNumber(metadataText),
  };
  const scored = list.map(issue => {
    const signals = signalsFor(issue, file, named);
    return {issue, signals, strength: strength(signals)};
  }).filter(item => item.strength > 0 || item.signals.includes('pages-conflict') || item.signals.includes('title-conflict'));
  const conflicting = scored.filter(item => item.signals.includes('pages-conflict') || item.signals.includes('title-conflict'));
  if (conflicting.length) {
    const reasons = [...new Set(conflicting.flatMap(item => item.signals.filter(signal => signal.endsWith('conflict'))))];
    return {decision: 'review', issueId: null, reasons, signals: reasons, file};
  }
  const accepted = scored.filter(item => item.strength >= 2);
  if (accepted.length === 1 && !scored.some(item => item.issue.id !== accepted[0].issue.id && item.strength >= accepted[0].strength)) {
    return {decision: 'accept', issueId: accepted[0].issue.id, reasons: accepted[0].signals, signals: accepted[0].signals, file};
  }
  if (scored.length) {
    const reasons = [...new Set(scored.flatMap(item => item.signals))];
    if (accepted.length > 1) reasons.push('ambiguous-issue');
    else reasons.push('single-signal');
    return {decision: 'review', issueId: scored.length === 1 ? scored[0].issue.id : null, reasons, signals: reasons, file};
  }
  return {decision: 'unknown', issueId: null, reasons: ['no-catalogue-issue'], signals: [], file};
}
