import { createHash } from 'node:crypto';
import path from 'node:path';

export const normalize = text => String(text).normalize('NFKC').toLowerCase().replace(/[._]/g, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/\s+/g, ' ');
const monthNames = ['january','february','march','april','may','june','july','august','september','october','november','december'];
const monthPattern = monthNames.join('|');
const pad = n => String(n).padStart(2, '0');
const month = s => monthNames.indexOf(s.toLowerCase()) + 1;

export function parseCoverDate(title) {
  const abbreviations={jan:'january',feb:'february',mar:'march',apr:'april',jun:'june',jul:'july',aug:'august',sep:'september',sept:'september',oct:'october',nov:'november',dec:'december'};
  const text = title.toLowerCase().replace(/[._]/g, ' ').replace(/\b(jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)\b/g,value=>abbreviations[value]);
  let m = text.match(new RegExp(`\\b(${monthPattern})\\s*[-–/]+\\s*(${monthPattern})\\s+(\\d{4})\\b`));
  if (m) return { label: `${m[1]}-${m[2]} ${m[3]}`, value: `${m[3]}-${pad(month(m[1]))}/${m[3]}-${pad(month(m[2]))}`, precision: 'range' };
  m = text.match(/\b(spring|summer|autumn|fall|winter|christmas|new year)\s+(\d{4})\b/);
  if (m) return { label: `${m[1]} ${m[2]}`, value: null, year: m[2], precision: 'label' };
  m = text.match(new RegExp(`\\b(\\d{1,2})\\s+(${monthPattern})\\s+(\\d{4})\\b`));
  if (m) return checkedDay(m[3], month(m[2]), m[1]);
  m = text.match(new RegExp(`\\b(${monthPattern})\\s+(\\d{1,2})(?:st|nd|rd|th)?[,]?\\s+(\\d{4})\\b`));
  if (m) return checkedDay(m[3], month(m[1]), m[2]);
  // Date ranges with day numbers are intentionally unresolved, never truncated to a month.
  if (/\b\d{1,2}\s*[-–]\s*\d{1,2}\b/.test(text)) return { label: title, value: null, precision: 'unparsed-range' };
  m = text.match(new RegExp(`\\b(${monthPattern})\\s+(\\d{4})\\b`));
  if (m) return { label: `${m[1]} ${m[2]}`, value: `${m[2]}-${pad(month(m[1]))}`, precision: 'month' };
  m = text.match(new RegExp(`\\b(\\d{4})\\s+(${monthPattern})\\b`));
  if (m) return { label: `${m[2]} ${m[1]}`, value: `${m[1]}-${pad(month(m[2]))}`, precision: 'month' };
  m = text.match(/\b((?:19|20)\d{2})[- /](0?[1-9]|1[0-2])(?:[- /](0?[1-9]|[12]\d|3[01]))?\b/);
  if (m) return m[3] ? checkedDay(m[1], m[2], m[3]) : { label: m[0], value: `${m[1]}-${pad(m[2])}`, precision: 'month' };
  return null;
}

function checkedDay(y, m, d) {
  const value = `${y}-${pad(m)}-${pad(d)}`;
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.valueOf()) || date.toISOString().slice(0,10) !== value) return { label: value, value: null, precision: 'invalid' };
  return { label: value, value, precision: 'day' };
}

const definitions = [
  ['pilot-new-scientist', ['new scientist'], []],
  ['pilot-pc-gamer', ['pc gamer'], []],
  ['pilot-science-focus', ['bbc science focus','bbc focus bbc science focus'], []],
  ['pilot-digital-camera', ['digital camera world', 'digital camera'], ['digital camera user']],
  ['pilot-economist', ['the economist'], ['the economist intelligence unit']],
  ['pilot-good-food', ['bbc good food', 'good food'], []],
  ['pilot-bbc-history', ['bbc history magazine', 'bbc history'], ['bbc history revealed', 'bbc history italia']],
  ['pilot-magpi', ['the magpi', 'magpi', 'raspberry pi official magazine'], []],
  ['pilot-linux-format', ['linux format'], []],
  ['pilot-national-geographic', ['national geographic'], ['national geographic kids','national geographic little kids','national geographic traveller','national geographic traveler','national geographic history','national geographic historia']]
];
const starts = (text, alias) => text === alias || text.startsWith(alias + ' ');

export function parseRelease(release, catalogue = []) {
  const raw = String(release.title || '');
  const title = raw.split(/\s+by\s+/i)[0].replace(/^\s*\[magazine\]\s*/i, '').replace(/[._]/g,' ');
  const normalized = normalize(title);
  let publicationId = null, excludedSibling = false;
  const dynamic=[];
  for(const issue of catalogue){
    const aliases=[issue.publicationTitle,...(issue.publicationAliases||[])].filter(alias=>typeof alias==='string'&&alias.trim()).map(normalize);
    for(const alias of aliases)if(starts(normalized,alias))dynamic.push({id:issue.publicationId,length:alias.length});
  }
  const longest=Math.max(0,...dynamic.map(d=>d.length));
  const dynamicIds=[...new Set(dynamic.filter(d=>d.length===longest).map(d=>d.id))];
  const excludedLength=Math.max(0,...definitions.flatMap(([, ,excludes])=>excludes.filter(alias=>starts(normalized,alias)).map(alias=>alias.length)));
  if(longest&&longest>=excludedLength){if(dynamicIds.length===1)publicationId=dynamicIds[0];}
  else {
  for (const [id, aliases, excludes] of definitions) {
    if (excludes.some(alias => starts(normalized, alias))) { excludedSibling = true; break; }
    if (aliases.some(alias => starts(normalized, alias))) { publicationId = id; break; }
  }
  }
  // The publisher renamed The MagPi to Raspberry Pi Official Magazine. Some
  // indexers shorten that title to Raspberry Pi. Only magazine-shaped suffixes
  // qualify; the hardware brand alone must not absorb manuals and other books.
  if (!publicationId && !excludedSibling && new RegExp(`^raspberry pi official (?:${monthPattern}) (?:19|20)\\d{2}\\b`).test(normalized)) {
    publicationId = 'pilot-magpi';
  }
  if (!publicationId && !excludedSibling && /^raspberry pi (?:issue (?:no )?\d+\b|no \d+\b|(?:19|20)\d{2} (?:0?[1-9]|1[0-2])\b|magazine (?:19|20)\d{2}\b)/.test(normalized)) {
    publicationId = 'pilot-magpi';
  }
  const editions = [];
  for (const [name, regex] of [['US', /\b(?:us|usa|united states)\b/], ['UK', /\b(?:uk|united kingdom)\b/], ['International', /\binternational\b/], ['Middle East', /\bmiddle east\b/], ['Europe', /\beurope\b/], ['Australia', /\b(?:australia|australian|au)\b/]]) {
    if (regex.test(normalized)) editions.push(name);
  }
  const languages={eng:'en',english:'en',en:'en',spa:'es',spanish:'es',es:'es',ita:'it',italian:'it',it:'it',fre:'fr',fra:'fr',french:'fr',fr:'fr',ger:'de',deu:'de',german:'de',de:'de',dut:'nl',nld:'nl',dutch:'nl',nl:'nl',afr:'af',afrikaans:'af',af:'af',por:'pt',portuguese:'pt',pt:'pt'};
  const signals=[];
  for(const bracket of raw.matchAll(/\[([^\]]+)\]/g))for(const token of bracket[1].toLowerCase().split(/[^a-z]+/))if(languages[token])signals.push(languages[token]);
  for(const token of title.toLowerCase().match(/\b(?:spanish|italian|french|german|dutch|afrikaans|portuguese)\b/g)||[])signals.push(languages[token]);
  const uniqueLanguages=[...new Set(signals)],language=uniqueLanguages.length===1?uniqueLanguages[0]:uniqueLanguages.length>1?'conflicting':null;
  const pack = /\b(pack|collection|complete|full year|all issues|issues collection)\b/i.test(title) || /\b(?:19|20)\d{2}\s*[-–]\s*(?:19|20)\d{2}\b/.test(title);
  const special = /\b(annual|special|presents|handbook|bookazine|outlook|supplement)\b/i.test(title) || /\bpart\s+\d+\b/i.test(title);
  const combined = /\b(?:issues?\s*(?:no\.?\s*)?|no\.?\s*)\d+\s*[-–/&]\s*\d+\b/i.test(title);
  const number = title.match(/\b(?:issue\s*(?:no\.?\s*)?|no\.?\s*)(\d+)\b/i)?.[1] || null;
  return { rawTitle: raw, publicationId, excludedSibling, editions, language, number, date: parseCoverDate(title.replace(/\b(?:issue\s*(?:no\.?\s*)?|no\.?\s*)\d+\b/gi,'')),
    years: [...new Set(title.match(/\b(?:19|20)\d{2}\b/g) || [])],
    kind: pack ? 'pack' : combined ? 'combined' : special ? 'special' : 'regular',
    format: /\bpdf\b/i.test(raw) ? 'pdf-claimed' : null,
    audioOrVideo: /\b(audio edition|audiobook|hdtv|webrip|web dl|bluray|x26[45]|s\d{2}e\d{2})\b/i.test(normalized),
    vip: /\[VIP\]/i.test(raw), seeders: release.seeders ?? null };
}

export function resolveRelease(release, verifiedIssues = [], preference = {}) {
  const parsed = parseRelease(release, verifiedIssues);
  const reasons = [];
  let decision = 'review', issue = null;
  if (!parsed.publicationId || parsed.excludedSibling || parsed.audioOrVideo || (parsed.language && parsed.language !== (preference.language || 'en'))) {
    decision = 'rejected'; reasons.push(!parsed.publicationId ? 'unrecognized-or-sibling-publication' : parsed.audioOrVideo ? 'not-document-release' : 'language-mismatch');
  } else if (preference.publicationId && parsed.publicationId !== preference.publicationId) {
    decision = 'rejected'; reasons.push('publication-mismatch');
  } else if (parsed.editions.length > 1) reasons.push('conflicting-editions');
  else if (preference.edition && parsed.editions.length && parsed.editions[0] !== preference.edition) { decision = 'rejected'; reasons.push('edition-mismatch'); }
  else if (parsed.kind !== 'regular') reasons.push(`${parsed.kind}-requires-review`);
  else if (parsed.date && ['invalid','unparsed-range','range','label'].includes(parsed.date.precision)) reasons.push('nonstandard-date-requires-review');
  else {
    const candidates = verifiedIssues.filter(i => i.publicationId === parsed.publicationId && ['publisher-verified','user-verified'].includes(i.status));
    const dateMatches = i => parsed.date?.value && i.coverDate === parsed.date.value;
    const possible = candidates.filter(i => (parsed.number && i.number === parsed.number) || dateMatches(i));
    const consistent = possible.filter(i => i.language === parsed.language && (!i.kind || i.kind === 'regular') && (!parsed.number || i.number === parsed.number) && (!parsed.date?.value || dateMatches(i)) &&
      (!parsed.years.length || (parsed.years.length === 1 && parsed.years[0] === i.coverDate?.slice(0,4))) &&
      (!parsed.editions.length || i.edition === parsed.editions[0]) && (!preference.edition || i.edition === preference.edition));
    if (consistent.length === 1 && parsed.language && parsed.language === (preference.language || 'en')) {
      decision = 'catalogue-matched'; issue = consistent[0]; reasons.push(issue.status==='user-verified'?'user-verified-issue-identity-matched':'publisher-issue-identity-matched');
    } else if (possible.length) reasons.push('conflicting-or-incomplete-catalogue-evidence');
    else if (!parsed.number && !parsed.date?.value) reasons.push('issue-identity-missing');
    else reasons.push('issue-not-yet-verified-in-catalogue');
  }
  if (parsed.vip) reasons.push('VIP-access-unverified');
  if (parsed.seeders === 0) reasons.push('no-seeders-reported');
  if (!parsed.language) reasons.push('language-unverified');
  if (!parsed.editions.length && !issue) reasons.push('edition-unverified');
  return { decision, reasons, parsed, issueId: issue?.id || null, autoDownload: false, payloadVerified: false };
}

export function safeSegment(value) {
  let s = String(value).normalize('NFKC').replace(/[<>:"/\\|?*\x00-\x1f]/g, '-').replace(/[. ]+$/g, '').trim();
  if (!s || s === '.' || s === '..') s = 'Unknown';
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(s)) s = '_' + s;
  return s.slice(0, 90).replace(/[. ]+$/g, '');
}

export function validateNamingTemplate(template){
  if(typeof template!=='string'||template.length>300||!template||path.win32.isAbsolute(template)||path.posix.isAbsolute(template)||/[<>:"|?*\x00-\x1f]/.test(template))throw new Error('Invalid naming template');
  const segments=template.split(/[\\/]/);if(segments.length>8||segments.some(s=>!s||s==='.'||s==='..'))throw new Error('Invalid naming template segments');
  const tokens=['Publication','Edition','Year','Issue','Number'];
  const stripped=template.replace(/\{([^{}]+)\}/g,(_,token)=>{if(!tokens.includes(token))throw new Error('Invalid naming template token');return '';});
  if(/[{}]/.test(stripped))throw new Error('Invalid naming template braces');return template;
}
export function previewPath(root, publication, issue, extension = 'pdf', template = null) {
  if (!/^[a-z0-9]{1,8}$/i.test(extension)) throw new Error('Invalid extension');
  if (!path.isAbsolute(root)) throw new Error('Library root must be absolute');
  const year = issue.coverDate?.match(/^\d{4}/)?.[0] || 'Undated';
  const suffix = createHash('sha256').update(issue.id).digest('hex').slice(0,12);
  let segments = [safeSegment(publication), safeSegment(issue.edition || 'Edition unverified'), year,
    `${safeSegment(publication)} - ${safeSegment(issue.coverLabel || issue.number || 'Unknown issue')} - ${suffix}.${extension}`];
  if(template){validateNamingTemplate(template);const values={Publication:publication,Edition:issue.edition||'Edition unverified',Year:year,Issue:issue.coverLabel||issue.number||'Unknown issue',Number:issue.number||'Unnumbered'};
    segments=template.split(/[\\/]/).map(segment=>safeSegment(segment.replace(/\{([^{}]+)\}/g,(_,key)=>safeSegment(values[key]))));
    segments[segments.length-1]+=` - ${suffix}.${extension}`;
  }
  const full = path.resolve(root, ...segments);
  const relative = path.relative(root, full);
  if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative) || full.length > 240) throw new Error('Unsafe or overlong library path');
  return full;
}
