// Manual import only offers a catalogue issue when the file or folder name
// is the same magazine. Significant words must match as a whole set.
// Dates, issue numbers, and generic release words are ignored. A shorter
// alias of a longer title is used only when the name also looks like a
// magazine (a month, a year, or the words issue or magazine). Otherwise the
// dropdown stays on an empty or no-match choice.

const NOISE = new Set([
  'a','an','the','and','of','for','issue','issues','no','number','num','vol','volume','part',
  'magazine','magazines','mag','pdf','epub','cbz','cbr','truepdf','retail','ebook','scan','ocr',
  'hq','hd','web','repack','p2p','uk','us','usa','au','eu','english','british','american',
  'international','edition','special','presents','annual','handbook','bookazine','supplement',
  'january','february','march','april','may','june','july','august','september','october','november','december',
  'jan','feb','mar','apr','jun','jul','aug','sep','sept','oct','nov','dec',
  'spring','summer','autumn','fall','winter','christmas'
]);

function normalizedText(value){
  return String(value ?? '').normalize('NFKD').replace(/\p{M}/gu,'').toLocaleLowerCase('en').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
}

export function importNameTokens(value){
  const tokens = [];
  for (const token of normalizedText(value).split(' ')) {
    if (token.length < 2 || NOISE.has(token) || /^\d+$/.test(token) || tokens.includes(token)) continue;
    tokens.push(token);
  }
  tokens.sort();
  return tokens;
}

function sameTokens(left, right){
  return left.length === right.length && left.every((token, index) => token === right[index]);
}

function properSubset(alias, title){
  return alias.length > 0 && alias.length < title.length && alias.every(token => title.includes(token));
}

export function importHasMagazineSignal(value){
  const text = normalizedText(value);
  return /\b(?:issue|issues|magazine|magazines)\b/.test(text) || /\b(?:19|20)\d{2}\b/.test(text) || /\b(?:january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)\b/.test(text);
}

export function publicationMatchesImportName(name, publication){
  const nameTokens = importNameTokens(name);
  if (!nameTokens.length || !nameTokens.some(token => token.length >= 3)) return false;
  const document = publication?.document || publication || {};
  const titleTokens = importNameTokens(document.title);
  const labels = [document.title, ...(Array.isArray(document.aliases) ? document.aliases : [])];
  const signal = importHasMagazineSignal(name);
  return labels.some(label => {
    const aliasTokens = importNameTokens(label);
    if (!aliasTokens.length || !aliasTokens.some(token => token.length >= 3) || !sameTokens(aliasTokens, nameTokens)) return false;
    if (!titleTokens.length || sameTokens(aliasTokens, titleTokens) || !properSubset(aliasTokens, titleTokens)) return true;
    return signal;
  });
}

export function matchingImportIssues(name, {issues = [], editions = [], publications = []} = {}){
  const editionById = new Map(editions.map(edition => [edition.id, edition]));
  const publicationById = new Map(publications.map(publication => [publication.id, publication]));
  const matched = new Set(publications.filter(publication => publicationMatchesImportName(name, publication)).map(publication => publication.id));
  const choices = [];
  for (const issue of issues) {
    const edition = editionById.get(issue.document?.editionId);
    const publication = edition && publicationById.get(edition.document?.publicationId);
    if (!publication || !matched.has(publication.id)) continue;
    choices.push({
      id: issue.id,
      publicationId: publication.id,
      label: [publication.document?.title || 'Unknown publication', edition.document?.label || 'Unknown edition', issue.document?.coverLabel || issue.id].join(' · ')
    });
  }
  choices.sort((a, b) => a.label.localeCompare(b.label, 'en', {numeric: true, sensitivity: 'base'}));
  return choices;
}

export function importIssuePlaceholder(name, choiceCount){
  const raw = String(name ?? '').trim();
  if (!raw) return 'Enter a file name to see similar magazines';
  if (!importNameTokens(raw).length) return 'No magazine name found in this file';
  if (!choiceCount) return 'No similar catalogue title';
  return 'Choose the matching magazine issue';
}

export function fillImportIssueSelect(select, name, catalogue, {createOption, emptyLabel} = {}){
  const choices = matchingImportIssues(name, catalogue);
  const custom = typeof emptyLabel === 'function' ? emptyLabel(choices) : emptyLabel;
  const blank = createOption(custom || importIssuePlaceholder(name, choices.length));
  blank.value = '';
  select.replaceChildren(blank);
  for (const choice of choices) {
    const option = createOption(choice.label);
    option.value = choice.id;
    select.append(option);
  }
  select.value = '';
  return choices;
}
