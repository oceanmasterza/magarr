// Historic identity plans only. Callers supply records they already hold.
// The free ISSN Portal record has no issue dates, and title lookup there is paid.

const issnPattern = /^\d{4}-\d{3}[\dX]$/;
const issnCoverage = 'Title identity only. Issue dates are not in the free ISSN record.';
const wikidataCoverage = 'Title identity only.';
const googleCoverage = 'Historical volume dates, not a live newsstand feed.';

function validIssn(value) {
  if (typeof value !== 'string' || !issnPattern.test(value)) return false;
  const digits = value.replace('-', '');
  let sum = 0;
  for (let index = 0; index < 8; index += 1) sum += (digits[index] === 'X' ? 10 : Number(digits[index])) * (8 - index);
  return sum % 11 === 0;
}

function readIssn(value) {
  if (typeof value !== 'string') return null;
  const issn = value.trim();
  return validIssn(issn) ? issn : null;
}

function optionalIssn(value) {
  if (value == null) return null;
  if (typeof value !== 'string') throw new Error('invalid_issn_record');
  const issn = value.trim();
  if (!issn) return null;
  if (!validIssn(issn)) throw new Error('invalid_issn_record');
  return issn;
}

function clean(value, max = 500) {
  if (typeof value !== 'string') return null;
  const cleaned = value.replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!cleaned || cleaned.length > max) return null;
  return cleaned;
}

function httpUrl(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 2000 || /[\u0000-\u001f\s]/.test(trimmed)) return null;
  try {
    const url = new URL(trimmed);
    if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password) return null;
  } catch {
    return null;
  }
  return trimmed;
}

function firstIssn(entries) {
  if (!Array.isArray(entries)) return null;
  for (const entry of entries) {
    const issn = entry && typeof entry === 'object' ? readIssn(entry.value) : null;
    if (issn) return issn;
  }
  return null;
}

function copyPublishers(value) {
  if (!Array.isArray(value)) return [];
  const publishers = [];
  for (const item of value) {
    if (typeof item === 'string') publishers.push(item);
    else if (item && typeof item === 'object' && !Array.isArray(item)) publishers.push({...item});
    if (publishers.length === 50) break;
  }
  return publishers;
}

function realDay(year, month, day) {
  if (year < 1 || month < 1 || month > 12 || day < 1) return false;
  return day <= new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function classifyPublishedDate(value) {
  const publishedDate = typeof value === 'string' ? value.trim() : '';
  const stored = publishedDate && publishedDate.length <= 32 && !/[\u0000-\u001f]/.test(publishedDate) ? publishedDate : null;
  if (!stored) return {publishedDate: null, coverDate: null, cover_precision: 'unknown'};
  if (/^\d{4}$/.test(stored) && Number(stored) >= 1) return {publishedDate: stored, coverDate: stored, cover_precision: 'year'};
  const month = /^(\d{4})-(\d{2})$/.exec(stored);
  if (month && Number(month[1]) >= 1 && Number(month[2]) >= 1 && Number(month[2]) <= 12) {
    return {publishedDate: stored, coverDate: stored, cover_precision: 'month'};
  }
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(stored);
  if (day && realDay(Number(day[1]), Number(day[2]), Number(day[3]))) {
    return {publishedDate: stored, coverDate: stored, cover_precision: 'day'};
  }
  return {publishedDate: stored, coverDate: null, cover_precision: 'unknown'};
}

function volumeId(value) {
  if (typeof value !== 'string') return null;
  const id = value.trim();
  return /^[-a-zA-Z0-9_]{1,100}$/.test(id) ? id : null;
}

export function issnResourceUrl(issn) {
  const normalized = readIssn(issn);
  if (!normalized) throw new Error('invalid_issn');
  return `https://issn.org/resource/ISSN/${normalized}?format=json`;
}

export function planIssnRecord(record) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) throw new Error('invalid_issn_record');
  const issn = readIssn(record.issn);
  if (!issn) throw new Error('invalid_issn_record');
  return {
    tier: 'historic',
    source: 'issn-portal',
    title: clean(record.keyTitle) || clean(record.title),
    issn,
    issnL: optionalIssn(record.issnL),
    country: clean(record.country, 100),
    medium: clean(record.medium, 100),
    sourceUrl: httpUrl(record.url) || issnResourceUrl(issn),
    issues: [],
    coverage: issnCoverage,
  };
}

export function planWikidataIdentity(candidate) {
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) throw new Error('invalid_wikidata_identity');
  const title = clean(candidate.title);
  if (!title) throw new Error('invalid_wikidata_identity');
  return {
    tier: 'historic',
    source: 'wikidata',
    title,
    issn: firstIssn(candidate.issns),
    issnL: firstIssn(candidate.issnL),
    sourceUrl: httpUrl(candidate.sourceUrl),
    publishers: copyPublishers(candidate.publishers),
    issues: [],
    coverage: wikidataCoverage,
  };
}

export function planGoogleVolumes(items) {
  if (!Array.isArray(items)) throw new Error('invalid_google_volumes');
  const issues = [];
  for (const item of items) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const id = volumeId(item.id);
    const title = clean(item.title);
    if (!id && !title) continue;
    issues.push({
      id,
      title,
      sourceUrl: httpUrl(item.sourceUrl) || (id ? `https://books.google.com/books?id=${encodeURIComponent(id)}` : null),
      ...classifyPublishedDate(item.publishedDate),
    });
  }
  return {tier: 'historic', source: 'google-books', issues, coverage: googleCoverage};
}
