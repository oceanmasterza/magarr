const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const monthPattern = new RegExp(`^(${months.join('|')}) (\\d{4})$`, 'i');

const reject = () => {
  throw new Error('invalid_current_release');
};

const optionalText = value => typeof value === 'string' && value.trim() ? value.trim() : null;

function calendarDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(5, 7));
  const day = Number(value.slice(8, 10));
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return value;
}

function coverFromLabel(label) {
  const match = typeof label === 'string' ? monthPattern.exec(label) : null;
  if (!match) return {cover_precision: 'unknown', cover_date: null};
  const month = months.findIndex(name => name.toLowerCase() === match[1].toLowerCase()) + 1;
  return {cover_precision: 'month', cover_date: `${match[2]}-${String(month).padStart(2, '0')}`};
}

function latestRow(latestIssue) {
  const label = typeof latestIssue.coverLabel === 'string' ? latestIssue.coverLabel : '';
  const releaseDate = calendarDay(latestIssue.onSaleDate);
  return {
    label,
    source: 'pocketmags',
    ...coverFromLabel(label),
    release_status: releaseDate ? 'confirmed' : 'unknown',
    release_date: releaseDate,
    number: null,
    isbn: null,
  };
}

function nextRow(nextIssue) {
  if (!nextIssue || typeof nextIssue !== 'object' || Array.isArray(nextIssue)) return null;
  const releaseDate = calendarDay(nextIssue.estimatedOnSaleDate);
  if (!releaseDate) return null;
  return {
    label: 'Next issue',
    source: 'pocketmags',
    cover_precision: 'unknown',
    cover_date: null,
    release_status: 'estimated',
    release_date: releaseDate,
    number: null,
    isbn: null,
  };
}

export function planCurrentRelease(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) reject();
  const title = optionalText(input.title);
  if (!title) reject();
  if (input.source != null && String(input.source).toLowerCase() !== 'pocketmags') reject();
  if (input.tier != null && input.tier !== 'current') reject();
  const latestIssue = input.latestIssue;
  if (!latestIssue || typeof latestIssue !== 'object' || Array.isArray(latestIssue)) reject();
  const next = nextRow(input.nextIssue);
  return {
    title: {
      tier: 'current',
      source: 'pocketmags',
      title,
      issn: optionalText(input.issn),
      issnL: optionalText(input.issnL),
      publisher: optionalText(input.publisher),
      sourceUrl: typeof input.sourceUrl === 'string' ? input.sourceUrl : null,
    },
    issues: [latestRow(latestIssue), ...(next ? [next] : [])],
    coverage: 'This is a retailer latest-issue record, not a complete back catalogue. The on-sale date is not a cover date.',
  };
}
