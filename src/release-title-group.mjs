const months = 'january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec';
const video = /\b(?:hdtv|webrip|web[- ]?dl|bluray|blu-ray|x26[45]|[hs]drip|1080p|720p|2160p|s\d{2}e\d{2})\b/i;

export function normalizeTitle(value) {
  return String(value || '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

export function queryTerms(query) {
  return normalizeTitle(query).split(' ').filter(term => term.length >= 2);
}

export function titleMatchesQuery(title, query, aliases = []) {
  const terms = queryTerms(query);
  if (!terms.length) return false;
  return [title, ...aliases].some(label => {
    const haystack = normalizeTitle(label);
    return haystack && terms.every(term => haystack.includes(term));
  });
}

export function isVideoRelease(title) {
  return video.test(String(title || ''));
}

export function publicationTitleFromRelease(raw) {
  let text = String(raw || '').split(/\s+by\s+/i)[0];
  text = text.replace(/\.(?:pdf|epub|cbz|cbr|rar|zip|7z)$/i, '');
  text = text.replace(/^\s*\[(?:magazine|mag)\]\s*/i, '');
  text = text.replace(/\[[^\]]*\]|\([^)]*\)/g, ' ');
  text = text.replace(/[._]+/g, ' ');
  text = text.replace(/\b(?:19|20)\d{2}\s*[-–/]\s*(?:19|20)\d{2}\b/g, ' ');
  text = text.replace(new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)?\\s+(?:${months})\\s+(?:19|20)\\d{2}\\b`, 'ig'), ' ');
  text = text.replace(new RegExp(`\\b(?:${months})\\s+\\d{1,2}(?:st|nd|rd|th)?[,]?\\s+(?:19|20)\\d{2}\\b`, 'ig'), ' ');
  text = text.replace(new RegExp(`\\b(?:${months})\\s+(?:19|20)\\d{2}\\b`, 'ig'), ' ');
  text = text.replace(/\b(?:spring|summer|autumn|fall|winter|christmas)\s+(?:19|20)\d{2}\b/ig, ' ');
  text = text.replace(/\b(?:19|20)\d{2}[- /.]+(?:0?[1-9]|1[0-2])(?:[- /.]+(?:0?[1-9]|[12]\d|3[01]))?\b/g, ' ');
  text = text.replace(/\b(?:issues?|iss|nos?|nr|vols?|volumes?|editions?)\.?\s*#?\s*\d{1,6}\b/ig, ' ');
  text = text.replace(/\b#\d{1,6}\b/g, ' ');
  text = text.replace(/\b(?:19|20)\d{2}\b/g, ' ');
  text = text.replace(/\b(?:pdf|epub|cbz|cbr|rar|zip|ebook|truepdf|retail|scan|c2c|hq|chm|mobi|azw3)\b/ig, ' ');
  return text.replace(/[^\p{L}\p{N}]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 300);
}

export function groupReleaseTitles(releases, query) {
  const groups = new Map();
  for (const release of releases || []) {
    const raw = typeof release === 'string' ? release : release?.title;
    if (!raw || isVideoRelease(raw)) continue;
    const title = publicationTitleFromRelease(raw);
    const key = normalizeTitle(title);
    if (key.length < 2 || !titleMatchesQuery(title, query)) continue;
    const existing = groups.get(key);
    if (existing) existing.count += 1;
    else groups.set(key, {title, count: 1});
  }
  return [...groups.values()].sort((a, b) => b.count - a.count || a.title.localeCompare(b.title));
}
