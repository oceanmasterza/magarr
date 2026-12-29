import { createHash } from 'node:crypto';
import path from 'node:path';

export const normalize = text => String(text).normalize('NFKC').toLowerCase().replace(/[._]/g, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/\s+/g, ' ');
const monthNames = ['january','february','march','april','may','june','july','august','september','october','november','december'];
const monthPattern = monthNames.join('|');
const pad = n => String(n).padStart(2, '0');
const month = s => monthNames.indexOf(s.toLowerCase()) + 1;
const datePatterns = {
  monthRange: new RegExp(`\\b(${monthPattern})\\s*[-–/]+\\s*(${monthPattern})\\s+(\\d{4})\\b`),
  dayFirst: new RegExp(`\\b(\\d{1,2})\\s+(${monthPattern})\\s+(\\d{4})\\b`),
  monthFirst: new RegExp(`\\b(${monthPattern})\\s+(\\d{1,2})(?:st|nd|rd|th)?[,]?\\s+(\\d{4})\\b`),
  dayRange: new RegExp(`\\b\\d{1,2}\\s*[-–]\\s*\\d{1,2}\\s+(?:${monthPattern})\\b|\\b(?:${monthPattern})\\s+\\d{1,2}\\s*[-–]\\s*\\d{1,2}\\b`),
  monthYear: new RegExp(`\\b(${monthPattern})\\s+(\\d{4})\\b`),
  yearMonth: new RegExp(`\\b(\\d{4})\\s+(${monthPattern})\\b`),
};

// A season and its year, from a release name or a catalogue label: "Spring 2026", "Fall 2024",
// "Winter 2026/27". Labels are also written "Autumn-26" and "Winter 26/27"; a release name must give
// the first year in full, because a bare two-digit number there is as likely an issue number.
export function seasonOf(value, shortYear = false) {
  const text = String(value ?? '').toLowerCase().replace(/[._]/g, ' ');
  const m = (shortYear
    ? /\b(spring|summer|autumn|fall|winter)(?:\s*[-–]\s*|\s+)((?:19|20)\d{2}|\d{2})(?:\s*[\/–-]\s*((?:19|20)\d{2}|\d{2}))?(?!\d)/
    : /\b(spring|summer|autumn|fall|winter)(?:\s*[-–]\s*|\s+)((?:19|20)\d{2})(?:\s*[\/–-]\s*((?:19|20)\d{2}|\d{2}))?(?!\d)/).exec(text);
  if (!m) return null;
  const full = digits => digits.length === 4 ? Number(digits) : Number(digits) + (Number(digits) >= 70 ? 1900 : 2000);
  const first = full(m[2]), second = m[3] ? (m[3].length === 4 ? Number(m[3]) : Math.floor(first / 100) * 100 + Number(m[3])) : null;
  // Only a winter-style span of consecutive years counts; any other trailing number is something else.
  return { word: m[1], season: m[1] === 'fall' ? 'autumn' : m[1], years: second === first + 1 ? [first, second] : [first] };
}

export function parseCoverDate(title) {
  const abbreviations={jan:'january',feb:'february',mar:'march',apr:'april',jun:'june',jul:'july',aug:'august',sep:'september',sept:'september',oct:'october',nov:'november',dec:'december'};
  const text = title.toLowerCase().replace(/[._]/g, ' ').replace(/\b(jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)\b/g,value=>abbreviations[value]);
  let m = text.match(datePatterns.monthRange);
  if (m) return { label: `${m[1]}-${m[2]} ${m[3]}`, value: `${m[3]}-${pad(month(m[1]))}/${m[3]}-${pad(month(m[2]))}`, precision: 'range' };
  const seasonal = seasonOf(text);
  if (seasonal) return { label: `${seasonal.word} ${seasonal.years[0]}`, value: null, year: String(seasonal.years[0]), precision: 'label', season: seasonal.season, seasonYears: seasonal.years };
  m = text.match(/\b(spring|summer|autumn|fall|winter|christmas|new year)\s+(\d{4})\b/);
  if (m) return { label: `${m[1]} ${m[2]}`, value: null, year: m[2], precision: 'label' };
  m = text.match(datePatterns.dayFirst);
  if (m) return checkedDay(m[3], month(m[2]), m[1]);
  m = text.match(datePatterns.monthFirst);
  if (m) return checkedDay(m[3], month(m[1]), m[2]);
  // Date ranges with day numbers are intentionally unresolved, never truncated to a month.
  m = text.match(/\b((?:19|20)\d{2})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])\b/);
  if (m) return checkedDay(m[1], m[2], m[3]);
  if (datePatterns.dayRange.test(text)) return { label: title, value: null, precision: 'unparsed-range' };
  m = text.match(datePatterns.monthYear);
  if (m) return { label: `${m[1]} ${m[2]}`, value: `${m[2]}-${pad(month(m[1]))}`, precision: 'month' };
  m = text.match(datePatterns.yearMonth);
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
// Title comparison ignores what release names routinely change: a leading
// "The", apostrophes, accents and "&" written as "and".
export const titleKey = text => String(text).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/['’`]/g, '').replace(/&/g, ' and ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/\s+/g, ' ').replace(/^the (?=\S)/, '');
// After the title, a release name carries issue details. Another title word
// there ("Flower Arranging", "... Kids") means a different magazine.
// Every word between the title and the first issue detail (a number, a month,
// "Issue", "No", "Vol") must be a known tag. "Elle Decoration", "Elle New
// Zealand" and "Elle Summer Living" are not Elle.
const detailStart = new Set([...monthNames, 'jan','feb','mar','apr','jun','jul','aug','sep','sept','oct','nov','dec','issue','issues','iss','no','nr','number','vol','volume']);
const tagWords = new Set(['magazine','mag','uk','us','usa','au','australia','australian','international','europe','edition','pdf','truepdf','epub','cbz','cbr','hybrid','retail','ebook','hq','scan','english','eng','spanish','italian','french','german','dutch','afrikaans','portuguese','annual','special','presents','handbook','bookazine','outlook','supplement','part','pack','collection','complete','full','double','audio','audiobook','vip']);
// Words that are a tag in these pairs, before a number or month ("Summer 2026"), or before another tag;
// followed by any other word ("Summer Living", "New Zealand") they belong to a different title.
const tagPairs = [['true','pdf'],['middle','east'],['united','states'],['united','kingdom'],['new','year'],['all','issues'],['digital','edition']];
const datedWords = new Set(['spring','summer','autumn','fall','winter','christmas','new','all','digital','true','middle','united']);
const isDetail = token => token !== undefined && (/^\d/.test(token) || detailStart.has(token));
const issueDetail = rest => {
  const tokens = rest.trim().split(' ').filter(Boolean);
  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index], next = tokens[index + 1];
    if (isDetail(token)) return true;
    if (tagPairs.some(([first, second]) => first === token && second === next)) { index++; continue; }
    // On their own these words decide nothing: what follows must be an issue detail or another tag, never a further title word.
    if (datedWords.has(token)) continue;
    if (!tagWords.has(token)) return false;
  }
  return true;
};
const regionRules = [['US', /\b(?:us|usa|united states)\b/], ['UK', /\b(?:uk|united kingdom)\b/], ['International', /\binternational\b/], ['Middle East', /\bmiddle east\b/], ['Europe', /\beurope\b/], ['Australia', /\b(?:australia|australian|au)\b/]];
const regionsOf = text => regionRules.filter(([, regex]) => regex.test(normalize(text || ''))).map(([name]) => name);
const issueNumber = value => String(value ?? '').replace(/^0+(?=\d)/, '');
// The comparison forms of one title. A search compares every release with every title in the catalogue, so they are kept.
const titleForms = new Map();
function formsOf(alias) {
  let forms = titleForms.get(alias);
  if (!forms) {
    const value = titleKey(alias);
    // "Flower Magazine" is released as "Flower", and the reverse.
    forms = !value ? [] : value.endsWith(' magazine') && value.length > 9 ? [value, value.slice(0, -9)] : [value];
    if (titleForms.size >= 20000) titleForms.clear();
    titleForms.set(alias, forms);
  }
  return forms;
}
const numberToken = '(?:\\b(?:issue\\s*(?:no\\.?\\s*)?|no\\.?\\s*|nr\\.?\\s*)#?\\s*|#)';

export function parseRelease(release, catalogue = []) {
  const raw = String(release.title || '');
  const title = raw.split(/\s+by\s+/i)[0].replace(/^\s*\[magazine\]\s*/i, '').replace(/[._]/g,' ');
  const normalized = normalize(title), key = titleKey(title);
  let publicationId = null, excludedSibling = false, editionText = normalized;
  const dynamic=[],seenAliases=new Map();
  for(const issue of catalogue){
    let aliases=seenAliases.get(issue.publicationId);
    if(!aliases){
      aliases=new Set();
      for(const alias of [issue.publicationTitle,...(issue.publicationAliases||[])]){
        if(typeof alias!=='string'||!alias.trim())continue;
        for(const form of formsOf(alias))aliases.add(form);
      }
      seenAliases.set(issue.publicationId,aliases);
      for(const alias of aliases)if(starts(key,alias)&&issueDetail(key.slice(alias.length)))dynamic.push({id:issue.publicationId,length:alias.length});
    }
  }
  const longest=Math.max(0,...dynamic.map(d=>d.length));
  const dynamicIds=[...new Set(dynamic.filter(d=>d.length===longest).map(d=>d.id))];
  const excludedLength=Math.max(0,...definitions.flatMap(([, ,excludes])=>excludes.map(alias=>formsOf(alias)[0]).filter(alias=>starts(key,alias)).map(alias=>alias.length)));
  if(longest&&longest>=excludedLength){if(dynamicIds.length===1){publicationId=dynamicIds[0];editionText=key.slice(longest);}}
  else {
  for (const [id, aliases, excludes] of definitions) {
    if (excludes.some(alias => starts(key, titleKey(alias)))) { excludedSibling = true; break; }
    if (aliases.some(alias => starts(key, titleKey(alias)))) { publicationId = id; break; }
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
  // Region words inside the magazine's own title ("Australian Geographic") are not an edition tag.
  for (const [name, regex] of regionRules) {
    if (regex.test(editionText)) editions.push(name);
  }
  const languages={eng:'en',english:'en',en:'en',spa:'es',spanish:'es',es:'es',ita:'it',italian:'it',it:'it',fre:'fr',fra:'fr',french:'fr',fr:'fr',ger:'de',deu:'de',german:'de',de:'de',dut:'nl',nld:'nl',dutch:'nl',nl:'nl',afr:'af',afrikaans:'af',af:'af',por:'pt',portuguese:'pt',pt:'pt'};
  const signals=[];
  for(const bracket of raw.matchAll(/\[([^\]]+)\]/g))for(const token of bracket[1].toLowerCase().split(/[^a-z]+/))if(languages[token])signals.push(languages[token]);
  for(const token of title.toLowerCase().match(/\b(?:spanish|italian|french|german|dutch|afrikaans|portuguese)\b/g)||[])signals.push(languages[token]);
  const uniqueLanguages=[...new Set(signals)],language=uniqueLanguages.length===1?uniqueLanguages[0]:uniqueLanguages.length>1?'conflicting':null;
  const pack = /\b(pack|collection|complete|full year|all issues|issues collection)\b/i.test(title) || /\b(?:19|20)\d{2}\s*[-–]\s*(?:19|20)\d{2}\b/.test(title);
  const special = /\b(annual|special|presents|handbook|bookazine|outlook|supplement)\b/i.test(title) || /\bpart\s+\d+\b/i.test(title);
  // "Issues 137-138" is a combined issue. "Issue 1501 - 21 March" is an issue number followed by a day.
  const pair = title.match(/\b(?:issues?\s*(?:no\.?\s*)?|no\.?\s*)(\d+)\s*[-–/&]\s*(\d+)\b/i);
  const combined = !!pair && Number(pair[2]) > Number(pair[1]) && Number(pair[2]) - Number(pair[1]) <= 12;
  const number = title.match(new RegExp(numberToken+'(\\d+)\\b','i'))?.[1] || null;
  return { rawTitle: raw, publicationId, excludedSibling, editions, language, number, date: parseCoverDate(title.replace(new RegExp(numberToken+'\\d+\\b','gi'),' ')),
    years: [...new Set(title.match(/\b(?:19|20)\d{2}\b/g) || [])],
    kind: pack ? 'pack' : combined ? 'combined' : special ? 'special' : 'regular',
    format: /\bpdf\b/i.test(raw) ? 'pdf-claimed' : null,
    audioOrVideo: /\b(audio edition|audiobook|hdtv|webrip|web dl|bluray|x26[45]|s\d{2}e\d{2})\b/i.test(normalized),
    vip: /\[VIP\]/i.test(raw), seeders: release.seeders ?? null };
}

// A region tag must be the catalogue edition's own region ("UK" fits "UK" and "UK edition").
const editionConflict = (editions, label) => editions.length === 1 && label !== editions[0] && !regionsOf(label).includes(editions[0]);

export function resolveRelease(release, verifiedIssues = [], preference = {}) {
  const parsed = parseRelease(release, verifiedIssues);
  const reasons = [];
  let decision = 'review', issue = null, suggested = null;
  if (!parsed.publicationId || parsed.excludedSibling || parsed.audioOrVideo || (parsed.language && parsed.language !== (preference.language || 'en'))) {
    decision = 'rejected'; reasons.push(!parsed.publicationId ? 'unrecognized-or-sibling-publication' : parsed.audioOrVideo ? 'not-document-release' : 'language-mismatch');
  } else if (preference.publicationId && parsed.publicationId !== preference.publicationId) {
    decision = 'rejected'; reasons.push('publication-mismatch');
  } else if (parsed.editions.length > 1) reasons.push('conflicting-editions');
  else if (preference.edition && editionConflict(parsed.editions, preference.edition)) { decision = 'rejected'; reasons.push('edition-mismatch'); }
  // A region tag that none of the title's catalogue editions carries is another regional edition.
  else if (parsed.editions.length === 1 && verifiedIssues.some(i => i.publicationId === parsed.publicationId) && verifiedIssues.every(i => i.publicationId !== parsed.publicationId || editionConflict(parsed.editions, i.edition))) { decision = 'rejected'; reasons.push('edition-mismatch'); }
  else if (parsed.kind !== 'regular') reasons.push(`${parsed.kind}-requires-review`);
  else if (parsed.date && ['invalid','unparsed-range'].includes(parsed.date.precision)) reasons.push('nonstandard-date-requires-review');
  else {
    const candidates = verifiedIssues.filter(i => i.publicationId === parsed.publicationId && ['publisher-verified','user-verified','forecast'].includes(i.status));
    const wantedLanguage = preference.language || 'en', date = parsed.date, dated = !!date && (!!date.value || date.precision === 'label');
    const season = value => normalize(value || '').replace(/\bfall\b/, 'autumn');
    // A double issue ("July-August") fits the issue dated to either month.
    // A month and a day in that month are the same issue only for a magazine that is not weekly or
    // fortnightly. With the frequency unknown, a month-dated release fits a day-dated issue only when
    // it is the title's one issue that month, and a day-dated release (the mark of a weekly) never
    // fits a month-dated issue.
    // Where no frequency is stored it is read from the catalogue: two regular issues of one edition in a
    // calendar month mean weekly or fortnightly; six or more dated issues with never two in a month mean
    // monthly or slower. Forecast rows are estimates made from an assumed frequency, so they do not count.
    let inferred;
    const inferFrequency = () => {
      if (inferred !== undefined) return inferred;
      const months = new Map(); let known = 0;
      for (const other of verifiedIssues) {
        if (other.publicationId !== parsed.publicationId || other.status === 'forecast' || (other.kind && other.kind !== 'regular') || typeof other.coverDate !== 'string' || !/^\d{4}-\d{2}/.test(other.coverDate)) continue;
        known++; const key = (other.edition || '') + '|' + other.coverDate.slice(0, 7); months.set(key, (months.get(key) || 0) + 1);
      }
      return inferred = [...months.values()].some(count => count >= 2) ? 'weekly' : known >= 6 ? 'monthly' : '';
    };
    const frequency = i => String(i.publicationFrequency || '').toLowerCase() || inferFrequency(), frequent = i => /week|fortnight|daily|days|semimonthly|a month/.test(frequency(i));
    const issuesInMonth = month => verifiedIssues.filter(other => other.publicationId === parsed.publicationId && typeof other.coverDate === 'string' && other.coverDate.slice(0, 7) === month).length;
    // The year an issue belongs to: its cover date, else a year field or the year in its label.
    const issueYear = i => typeof i.coverDate === 'string' && /^(?:19|20)\d{2}/.test(i.coverDate) ? i.coverDate.slice(0, 4) : (String(i.year ?? '').match(/^(?:19|20)\d{2}$/) || String(i.coverLabel || '').match(/\b(?:19|20)\d{2}\b/) || [null])[0];
    const dateMatches = i => {
      if (!dated) return false;
      if (date.precision === 'label') {
        // Same season, and the years meet: "Winter 2026" and "Winter 2027" both fit a "Winter 26/27" issue; two spans must be the same span.
        const own = date.season ? seasonOf(i.coverLabel, true) || seasonOf(i.coverDate, true) : null;
        if (own) return own.season === date.season && (own.years.length === 2 && date.seasonYears.length === 2 ? own.years[0] === date.seasonYears[0] : own.years.some(year => date.seasonYears.includes(year)));
        return !!i.coverLabel && season(i.coverLabel) === season(date.label);
      }
      if (typeof i.coverDate !== 'string') return false;
      if (i.coverDate === date.value) return true;
      if (date.precision === 'range') return date.value.split('/').includes(i.coverDate.slice(0, 7));
      if (date.precision === 'month') return i.coverDate.length === 10 && i.coverDate.startsWith(date.value + '-') && !frequent(i) && (!!frequency(i) || issuesInMonth(date.value) === 1);
      return date.precision === 'day' && i.coverDate.length === 7 && date.value.startsWith(i.coverDate + '-') && !!frequency(i) && !frequent(i);
    };
    const numberMatches = i => !!parsed.number && issueNumber(i.number) === issueNumber(parsed.number);
    const possible = candidates.filter(i => numberMatches(i) || dateMatches(i));
    // A release with no language tag stays in review unless the caller opts in
    // (preference.assumeUntaggedLanguage) to reading it as the wanted language.
    const releaseLanguage = parsed.language || (preference.assumeUntaggedLanguage === true ? wantedLanguage : null);
    const fits = language => possible.filter(i => i.language === language && (!i.kind || i.kind === 'regular') && (!parsed.number || numberMatches(i)) && (!dated || dateMatches(i) || !i.coverDate && numberMatches(i)) &&
      // A year in the release name must be the issue's year. An issue with no year information is left for review.
      // For a season the years were compared above, where a label may write them in short form.
      (date?.season ? parsed.years.every(year => date.seasonYears.includes(Number(year))) : !parsed.years.length || (parsed.years.length === 1 && parsed.years[0] === issueYear(i))) &&
      !editionConflict(parsed.editions, i.edition) && (!preference.edition || i.edition === preference.edition));
    const consistent = fits(releaseLanguage);
    // An untagged release is not accepted, but the one issue it would be is named for the review screen.
    if (!parsed.language && !releaseLanguage) { const would = fits(wantedLanguage); if (would.length === 1) suggested = would[0]; }
    if (consistent.length === 1 && releaseLanguage && releaseLanguage === wantedLanguage) {
      decision = 'catalogue-matched'; issue = consistent[0]; reasons.push(issue.status==='forecast'?'forecast-issue-period-matched':issue.status==='user-verified'?'user-verified-issue-identity-matched':'publisher-issue-identity-matched');
    } else if (suggested) { /* only the missing language tag holds it back */ }
    else if (date && ['range','label'].includes(date.precision)) reasons.push('nonstandard-date-requires-review');
    else if (possible.length) reasons.push('conflicting-or-incomplete-catalogue-evidence');
    else if (!parsed.number && !parsed.date?.value) reasons.push('issue-identity-missing');
    else reasons.push('issue-not-yet-verified-in-catalogue');
  }
  if (parsed.vip) reasons.push('VIP-access-unverified');
  if (parsed.seeders === 0) reasons.push('no-seeders-reported');
  if (!parsed.language && !issue) reasons.push('language-unverified');
  // With one edition of the title in the catalogue, a release that names no region leaves no doubt which edition it is.
  const editionCount = parsed.publicationId ? new Set(verifiedIssues.filter(i => i.publicationId === parsed.publicationId).map(i => i.edition)).size : 0;
  if (!parsed.editions.length && !issue && !suggested && editionCount !== 1) reasons.push('edition-unverified');
  return { decision, reasons, parsed, issueId: issue?.id || suggested?.id || null, autoDownload: false, payloadVerified: false };
}

export function safeSegment(value) {
  let s = String(value).normalize('NFKC').replace(/[<>:"/\\|?*\x00-\x1f]/g, '-').replace(/[. ]+$/g, '').trim();
  if (!s || s === '.' || s === '..') s = 'Unknown';
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(s)) s = '_' + s;
  return s.slice(0, 90).replace(/[. ]+$/g, '');
}

export function validateNamingTemplate(template){
  if(typeof template!=='string'||template.length>300||!template||path.win32.isAbsolute(template)||path.posix.isAbsolute(template)||/[<>:"|?*\x00-\x1f]/.test(template))throw Object.assign(new Error('Invalid naming template'),{code:'invalid_naming_format'});
  const segments=template.split(/[\\/]/);if(segments.length>8||segments.some(s=>!s||s==='.'||s==='..'))throw Object.assign(new Error('Invalid naming template segments'),{code:'invalid_naming_format'});
  // {Magazine} is the name shown on the settings page; {Publication} is the older name for the same value.
  const tokens=['Magazine','Publication','Edition','Year','Issue','Number'];
  const stripped=template.replace(/\{([^{}]+)\}/g,(_,token)=>{if(!tokens.includes(token))throw Object.assign(new Error('Invalid naming template token'),{code:'invalid_naming_token'});return '';});
  if(/[{}]/.test(stripped))throw Object.assign(new Error('Invalid naming template braces'),{code:'invalid_naming_token'});return template;
}
export function previewPath(root, publication, issue, extension = 'pdf', template = null) {
  if (!/^[a-z0-9]{1,8}$/i.test(extension)) throw new Error('Invalid extension');
  if (!path.isAbsolute(root)) throw new Error('Library root must be absolute');
  const year = issue.coverDate?.match(/^\d{4}/)?.[0] || 'Undated';
  const suffix = createHash('sha256').update(issue.id).digest('hex').slice(0,12);
  let segments = [safeSegment(publication), safeSegment(issue.edition || 'Edition unverified'), year,
    `${safeSegment(publication)} - ${safeSegment(issue.coverLabel || issue.number || 'Unknown issue')} - ${suffix}.${extension}`];
  if(template){validateNamingTemplate(template);const values={Magazine:publication,Publication:publication,Edition:issue.edition||'Edition unverified',Year:year,Issue:issue.coverLabel||issue.number||'Unknown issue',Number:issue.number||'Unnumbered'};
    segments=template.split(/[\\/]/).map(segment=>safeSegment(segment.replace(/\{([^{}]+)\}/g,(_,key)=>safeSegment(values[key]))));
    segments[segments.length-1]+=` - ${suffix}.${extension}`;
  }
  const full = path.resolve(root, ...segments);
  const relative = path.relative(root, full);
  if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative) || full.length > 240) throw Object.assign(new Error('Unsafe or overlong library path'), {status: 400, code: 'library_path_too_long'});
  return full;
}
