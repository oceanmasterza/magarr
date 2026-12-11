function words(value) {
  return String(value ?? '')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

export function planManualSearch({query, catalogueHits, libraryIssns} = {}) {
  const terms = words(query);
  if (!terms.some(term => term.length >= 2)) return {route: 'ignore'};
  const library = new Set(Array.isArray(libraryIssns) ? libraryIssns : []);
  const hits = (Array.isArray(catalogueHits) ? catalogueHits : []).flatMap(hit => {
    const titleWords = new Set(words(hit?.title));
    if (!terms.every(term => titleWords.has(term))) return [];
    return library.has(hit.issn) || library.has(hit.issnL) ? [{...hit, inLibrary: true}] : [{...hit}];
  });
  if (hits.length) return {route: 'catalogue', hits};
  return {
    route: 'manual',
    providers: ['internet-archive', 'annas-archive', 'libgen', 'openbooks'],
    reason: 'No mainstream title with this name is in the local catalogue.'
  };
}
