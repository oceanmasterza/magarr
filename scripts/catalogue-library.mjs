// Popular magazines from the Library of Congress. Its overseas offices collect the newsstand
// titles of Africa, Asia and Latin America, which Wikipedia covers thinly. Metadata only; the
// records are in the public domain.
//
//   node scripts/catalogue-library.mjs read <Serials.2016.combined.xml.gz>   stage titles from the file (offline)
//   node scripts/catalogue-library.mjs apply                                 merge staged titles into ingest_titles
//
// The file is the library's free bulk copy of its serials catalogue:
// https://www.loc.gov/cds/products/MDSConnect-serials.html. Do not page through the library's
// search service instead: it allows 30 requests a minute and blocks a client that asks for more
// for 72 hours, counted again from every further request.
// A record is kept only when parseMarc() finds a periodical that a newsstand would sell: on a
// popular subject, not from a government, university, church or society, and issued at least
// quarterly.
import {createReadStream} from 'node:fs';
import {createGunzip} from 'node:zlib';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {catalogueIngestPaths, normalizeIssn, normalizeTitle, openCatalogueIngest, tidyTitle, titlesCompatible, upsertCatalogueTitle} from './catalogue-ingest.mjs';

// Library of Congress subject headings of the magazines people buy. A record without one is
// kept when it is shelved under AP, the class for general-interest periodicals.
const POPULAR = /\b(?:popular culture|women's|fashion|beauty|celebrit|lifestyles?|motion pictures?|television|popular music|rock music|jazz|automobiles?|motorcycles?|bicycles?|cycling|children's|youth|teenage|men's|cooking|cookery|food|wine|restaurants|gardening|gardens|home economics|interior decoration|dwellings|travel|tourism|sports?|soccer|football|cricket|golf|tennis|physical fitness|health|parenting|weddings|photography|microcomputers|video games|computer games|technology|science|astronomy|airplanes|aeronautics|yachting|boats|boating|fishing|hunting|horses|dogs|cats|pets|hobbies|handicraft|needlework|knitting|crocheting|sewing|quilting|woodwork|comic books|wit and humor|finance, personal|current events|design|railroads|antiques|collectibles|surfing|skating|martial arts|wildlife|natural history|astrology|entertainment|performing arts|homosexuality|gay)\b/i;

const pairs = text => Object.fromEntries(text.split('|').map(item => { const cut = item.indexOf(' '); return [item.slice(0, cut), item.slice(cut + 1)]; }));
const MARC_COUNTRY = pairs('aa Albania|ae Algeria|af Afghanistan|ag Argentina|ai Armenia|aj Azerbaijan|am Anguilla|an Andorra|ao Angola|aq Antigua and Barbuda|at Australia|au Austria|aw Aruba|ba Bahrain|bb Barbados|bd Burundi|be Belgium|bf Bahamas|bg Bangladesh|bh Belize|bl Brazil|bm Bermuda|bn Bosnia and Herzegovina|bo Bolivia|br Myanmar|bs Botswana|bt Bhutan|bu Bulgaria|bw Belarus|bx Brunei|cb Cambodia|cc China|cd Chad|ce Sri Lanka|cf Republic of the Congo|cg Democratic Republic of the Congo|ch Taiwan|ci Croatia|ck Colombia|cl Chile|cm Cameroon|cq Comoros|cr Costa Rica|cu Cuba|cv Cape Verde|cx Central African Republic|cy Cyprus|dk Denmark|dm Benin|dq Dominica|dr Dominican Republic|ea Eritrea|ec Ecuador|eg Equatorial Guinea|em East Timor|er Estonia|es El Salvador|et Ethiopia|fi Finland|fj Fiji|fr France|ft Djibouti|gb Kiribati|gd Grenada|gh Ghana|gi Gibraltar|gl Greenland|gm The Gambia|go Gabon|gp Guadeloupe|gr Greece|gs Georgia|gt Guatemala|gu Guam|gv Guinea|gw Germany|gy Guyana|hk Hong Kong|ho Honduras|ht Haiti|hu Hungary|ic Iceland|ie Ireland|ii India|io Indonesia|iq Iraq|ir Iran|is Israel|it Italy|iv Ivory Coast|ja Japan|jm Jamaica|jo Jordan|ke Kenya|kg Kyrgyzstan|kn North Korea|ko South Korea|ku Kuwait|kv Kosovo|kz Kazakhstan|lb Liberia|le Lebanon|li Lithuania|lo Lesotho|ls Laos|lu Luxembourg|lv Latvia|ly Libya|mc Monaco|mg Madagascar|mh Macau|mj Montserrat|ml Mali|mm Malta|mo Montenegro|mp Mongolia|mq Martinique|mr Morocco|mu Mauritania|mv Moldova|mw Malawi|mx Mexico|my Malaysia|mz Mozambique|ne Netherlands|ng Niger|no Norway|np Nepal|nq Nicaragua|nr Nigeria|nu Nauru|nw Northern Mariana Islands|nz New Zealand|pe Peru|pg Guinea-Bissau|ph Philippines|pk Pakistan|pl Poland|pn Panama|po Portugal|pp Papua New Guinea|pr Puerto Rico|py Paraguay|qa Qatar|rb Serbia|rh Zimbabwe|rm Romania|ru Russia|rw Rwanda|sa South Africa|sd South Sudan|se Seychelles|sg Senegal|si Singapore|sj Sudan|sl Sierra Leone|sm San Marino|so Somalia|sp Spain|sq Eswatini|sr Suriname|ss Western Sahara|su Saudi Arabia|sw Sweden|sx Namibia|sy Syria|sz Switzerland|ta Tajikistan|tg Togo|th Thailand|ti Tunisia|tk Turkmenistan|to Tonga|tr Trinidad and Tobago|ts United Arab Emirates|tu Turkey|tz Tanzania|ua Egypt|ug Uganda|un Ukraine|uv Burkina Faso|uy Uruguay|uz Uzbekistan|vc Vatican City|ve Venezuela|vm Vietnam|vp Various|ws Samoa|xc Maldives|xk Saint Lucia|xm Saint Vincent and the Grenadines|xn North Macedonia|xo Slovakia|xr Czech Republic|xv Slovenia|ye Yemen|za Zambia');
const MARC_LANGUAGE = pairs('afr Afrikaans|alb Albanian|amh Amharic|ara Arabic|arm Armenian|asm Assamese|aze Azerbaijani|baq Basque|bel Belarusian|ben Bangla|bos Bosnian|bul Bulgarian|bur Burmese|cat Catalan|chi Chinese|cze Czech|dan Danish|dut Dutch|eng English|est Estonian|fin Finnish|fre French|geo Georgian|ger German|glg Galician|gre Greek|guj Gujarati|hau Hausa|heb Hebrew|hin Hindi|hrv Croatian|hun Hungarian|ice Icelandic|ind Indonesian|ita Italian|jav Javanese|jpn Japanese|kan Kannada|kaz Kazakh|khm Khmer|kin Kinyarwanda|kor Korean|kur Kurdish|lao Lao|lav Latvian|lit Lithuanian|mac Macedonian|mal Malayalam|mar Marathi|may Malay|mlg Malagasy|mon Mongolian|nep Nepali|nor Norwegian|ori Odia|pan Punjabi|per Persian|pol Polish|por Portuguese|pus Pashto|rum Romanian|rus Russian|sin Sinhala|slo Slovak|slv Slovene|snd Sindhi|som Somali|spa Spanish|srp Serbian|swa Swahili|swe Swedish|tam Tamil|tel Telugu|tgl Tagalog|tha Thai|tur Turkish|ukr Ukrainian|urd Urdu|uzb Uzbek|vie Vietnamese|wel Welsh|yor Yoruba|zul Zulu');
const FREQUENCY = {c: 'semiweekly', w: 'weekly', j: 'three times a month', e: 'fortnightly', s: 'semimonthly', m: 'monthly', b: 'bimonthly', q: 'quarterly'};
// Words that mark a publisher or title no newsstand carries. Checked after folding accents.
const INSTITUTION = /\b(?:univers\w*|college|school|faculty|institut\w*|instytut|academ\w*|akadem\w*|ministr\w*|minister\w*|departe?ment\w*|directorate|government|govt|gobierno|governo|secretari\w*|embassy|embajada|council|commission|commissioner|bureau|authority|parliament|police|army|bank|church|mission|diocese|iglesia|igreja|temple|society|societe|sociedad|sociedade|association|asociacion|associacao|assoc|federation|federacion|union|league|foundation|fundacion|fundacao|yayasan|centre for|center for|museum|museo|library|biblioteca|chamber of|camara|club|party|partido|trust|corporation of|municipal\w*|instituto|sangha?m?|sabha|parishad|samiti|dinas|departemen|kementerian|research|studies|estudios|estudos|science press|printing office|g p o)\b/;
const NOT_NEWSSTAND = /\b(?:journal of|journal|bulletin|boletin|boletim|bollettino|buletin|newsletter|proceedings|transactions|annals|anales|anais|annual|yearbook|report|reports|abstracts?|index|statistics|statistical|directory|catalogue?|bibliography|bibliographic|research|studies|estudios|estudos|law|legal|quarterly review|gazette|papers|memoirs?|archives?|digest of|circular|program(?:me)?|proces|handbook|acta|zeitschrift|jahrbuch|xue bao|xuebao|yanjiu|kenkyu|kiyo|yongu|nonmunjip|list|supplement|calendar|guidebook|price guide)\b/;

function decode(text) {
  return text.replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(Number.parseInt(code, 16))).replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code))).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&').normalize('NFC');
}

const trimMark = value => tidyTitle(String(value || '').replace(/[\s/:;=,]+$/, '').replace(/^[\s[(]+|[\])]+$/g, '').replace(/\s*\((?:[^()]*:\s*)?(?:online|print)\)$/i, ''));

// Library titles are written in sentence case: "Now playing" is sold as "Now Playing".
const SMALL = new Set(['a', 'an', 'and', 'as', 'at', 'by', 'for', 'from', 'in', 'of', 'on', 'or', 'the', 'to', 'with']);
const capitalised = title => title.split(' ').map((word, index) => (index && SMALL.has(word) ? word : /^[a-z]/.test(word) ? word[0].toUpperCase() + word.slice(1) : word)).join(' ');

export function marcCountry(code) {
  const text = String(code || '').trim().toLowerCase();
  if (MARC_COUNTRY[text]) return MARC_COUNTRY[text];
  if (/^[a-z]{2}u$/.test(text) || text === 'xxu') return 'United States';
  if (/^[a-z]{2}k$/.test(text)) return 'United Kingdom';
  if (/^[a-z]{2}c$/.test(text)) return 'Canada';
  if (/^[a-z]{2}a$/.test(text)) return 'Australia';
  return null;
}

// One MARCXML record as a title, or {rejected: reason}.
export function parseMarc(xml, thisYear = new Date().getUTCFullYear()) {
  const control = tag => decode(new RegExp(`<controlfield tag="${tag}">([^<]*)<`).exec(xml)?.[1] || '');
  const fields = [...xml.matchAll(/<datafield tag="(\d{3})"[^>]*>([\s\S]*?)<\/datafield>/g)].map(match => ({tag: match[1], sub: [...match[2].matchAll(/<subfield code="(.)">([^<]*)</g)].map(part => [part[1], decode(part[2]).trim()])}));
  const value = (tag, code) => fields.filter(field => field.tag === tag).flatMap(field => field.sub.filter(part => part[0] === code).map(part => part[1])).filter(Boolean);
  const fixed = control('008').padEnd(40, ' ');
  const id = control('001').trim();
  if (!id || !/<leader>.{7}s/.test(xml) || fixed[21] !== 'p') return {rejected: 'not-a-periodical'};
  if (!/[ |u]/.test(fixed[28])) return {rejected: 'government'};
  const country = marcCountry(fixed.slice(15, 18));
  const frequency = FREQUENCY[fixed[18]] || null;
  // An unknown interval is common in records made abroad; at home it usually means a newsletter.
  if (!frequency && !(/[ u|]/.test(fixed[18]) && country && country !== 'United States')) return {rejected: 'infrequent'};
  const title = trimMark(value('245', 'a')[0]);
  const folded = normalizeTitle(title || '');
  if (!title || folded.length < 2 || title.length > 80 || value('245', 'n').length || value('245', 'p').length) return {rejected: 'title'};
  if (NOT_NEWSSTAND.test(folded) || INSTITUTION.test(folded)) return {rejected: 'not-newsstand'};
  const named = trimMark([...value('264', 'b'), ...value('260', 'b')].at(-1));
  const publisher = named && !/not identified|^s\.?\s?n\.?$|^publisher$/i.test(named) ? named : null;
  const author = [...value('110', 'a'), ...value('710', 'a')].join(' ');
  if (INSTITUTION.test(normalizeTitle(`${publisher || ''} ${author}`))) return {rejected: 'institution'};
  const year = text => (/^\d{4}$/.test(text) && Number(text) >= 1700 && Number(text) <= thisYear ? Number(text) : null);
  const ended = fixed[6] === 'd' ? year(fixed.slice(11, 15)) : null;
  if (fixed[6] === 'd' && (!ended || ended < 1980)) return {rejected: 'long-ended'};
  const subjects = [...value('650', 'a'), ...value('655', 'a')].map(subject => subject.replace(/[.,;]+$/, ''));
  if (!subjects.some(subject => POPULAR.test(subject)) && ![...value('050', 'a'), ...value('090', 'a')].some(shelf => /^AP\d/.test(shelf))) return {rejected: 'subject'};
  const vernacular = fields.filter(field => field.tag === '880' && field.sub.some(part => part[0] === '6' && part[1].startsWith('245'))).flatMap(field => field.sub.filter(part => part[0] === 'a').map(part => part[1]));
  const aliases = [...new Set([...vernacular, ...value('246', 'a').slice(0, 4)].map(trimMark).filter(alias => alias && alias.length <= 80 && normalizeTitle(alias).length >= 2 && normalizeTitle(alias) !== folded))].slice(0, 8);
  return {
    id, lccn: (value('010', 'a')[0] || '').replace(/\s+/g, '') || null, title: fixed.slice(35, 38) === 'eng' ? capitalised(title) : title, aliases, publisher, country, frequency,
    issn: value('022', 'a').map(normalizeIssn).find(Boolean) || null, issnL: value('022', 'l').map(normalizeIssn).find(Boolean) || null,
    language: MARC_LANGUAGE[fixed.slice(35, 38)] || null, startYear: year(fixed.slice(7, 11)), endYear: ended, current: fixed[6] === 'c',
    subjects: subjects.slice(0, 6),
  };
}

export const LIBRARY_SQL = 'CREATE TABLE IF NOT EXISTS library_titles (id TEXT PRIMARY KEY, record TEXT NOT NULL);';

// Records of a MARCXML file, one at a time; the file is far larger than memory should hold.
export async function* marcRecords(stream) {
  const decoder = new TextDecoder();
  let rest = '';
  for await (const chunk of stream) {
    rest += decoder.decode(chunk, {stream: true});
    let start = 0;
    for (;;) {
      const end = rest.indexOf('</record>', start);
      if (end < 0) break;
      yield rest.slice(start, end + 9);
      start = end + 9;
    }
    rest = rest.slice(start);
  }
}

export async function readLibrary(db, file, {log = console.log} = {}) {
  db.exec(LIBRARY_SQL);
  const counts = {read: 0, kept: 0, rejected: {}};
  const save = db.prepare('INSERT OR REPLACE INTO library_titles(id, record) VALUES(?, ?)');
  const source = createReadStream(file);
  const stream = file.endsWith('.gz') ? source.pipe(createGunzip()) : source;
  source.on('error', error => stream.destroy(error));
  db.exec('BEGIN IMMEDIATE');
  try {
    for await (const xml of marcRecords(stream)) {
      counts.read += 1;
      const record = parseMarc(xml);
      if (record.rejected) counts.rejected[record.rejected] = (counts.rejected[record.rejected] || 0) + 1;
      else { save.run(record.id, JSON.stringify(record)); counts.kept += 1; }
      if (counts.read % 100000 === 0) log(JSON.stringify({read: counts.read, kept: counts.kept}));
    }
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }
  return counts;
}

// A staged title joins the row with the same ISSN, or the same name in the same country.
// The same name with a different or unknown country stays a title of its own only when it
// has an ISSN or a publisher to tell them apart.
export function applyLibrary(db, now = new Date().toISOString()) {
  const counts = {merged: 0, added: 0, unclear: 0};
  const byIssn = db.prepare('SELECT * FROM ingest_titles WHERE issn=?');
  const byName = db.prepare('SELECT * FROM ingest_titles WHERE title_norm=?');
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const {record: text} of db.prepare('SELECT record FROM library_titles ORDER BY CAST(id AS INTEGER)').all()) {
      const record = JSON.parse(text);
      const norm = normalizeTitle(record.title);
      const sameName = byName.all(norm);
      const target = (record.issn && byIssn.all(record.issn).find(row => titlesCompatible(row.title, record.title)))
        || sameName.find(row => row.country && row.country === record.country && !(row.issn && record.issn && row.issn !== record.issn))
        || (sameName.length === 1 && !sameName[0].country && (!sameName[0].language || sameName[0].language === record.language) && !(sameName[0].issn && record.issn) ? sameName[0] : null);
      if (!target && sameName.length && !record.issn && !record.publisher) { counts.unclear += 1; continue; }
      if (target) db.prepare('INSERT OR IGNORE INTO ingest_aliases(source, external_id, title_id) VALUES(?, ?, ?)').run('library-of-congress', record.id, target.id);
      const result = upsertCatalogueTitle(db, {
        source: 'library-of-congress', externalId: record.id, title: record.title, aliases: record.aliases, issn: record.issn, issnL: record.issnL, publisher: record.publisher,
        country: record.country, language: record.language, frequency: record.frequency, startYear: record.startYear,
        coverEnd: record.endYear && !target ? `${record.endYear}-12` : null, sourceUrl: record.lccn ? `https://lccn.loc.gov/${encodeURIComponent(record.lccn)}` : null,
        identifiers: {libraryOfCongress: record.id},
      }, now);
      if (target || result.merged) counts.merged += 1; else if (result.action === 'accepted') counts.added += 1; else counts.unclear += 1;
    }
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }
  return counts;
}

async function main() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const [command, ...rest] = process.argv.slice(2);
  const db = openCatalogueIngest(catalogueIngestPaths(root).database);
  try {
    if (command === 'read' && rest[0]) console.log(JSON.stringify(await readLibrary(db, path.resolve(rest[0]))));
    else if (command === 'apply') console.log(JSON.stringify(applyLibrary(db)));
    else { console.error('usage: catalogue-library.mjs read <serials file> | apply'); process.exitCode = 2; }
  } finally { db.close(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
