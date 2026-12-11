// Reports whether a file modified timestamp agrees with a cover date.
// Year, month, and day use the UTC calendar. The file itself is left untouched.

const NOTES = {
  unknown: 'File modified date could not be compared with the cover date. The file was not changed.',
  match: 'File modified date agrees with the cover date at the recorded precision. The file was not changed.',
  differs: 'File modified date does not agree with the cover date. The file was not changed.'
};

const COVER = {
  year: /^\d{4}$/,
  month: /^\d{4}-(0[1-9]|1[0-2])$/,
  day: /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/
};

function report(status) {
  return {status, note: NOTES[status]};
}

function coverMatchesPrecision(coverDate, coverPrecision) {
  if (!COVER[coverPrecision].test(coverDate)) return false;
  if (coverPrecision !== 'day') return true;
  const parsed = Date.parse(coverDate + 'T00:00:00Z');
  return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === coverDate;
}

function utcCalendarDay(fileModifiedAt) {
  const parsed = Date.parse(fileModifiedAt);
  if (!Number.isFinite(parsed)) return null;
  return new Date(parsed).toISOString().slice(0, 10);
}

export function compareFileDate({fileModifiedAt, coverDate, coverPrecision} = {}) {
  if (typeof fileModifiedAt !== 'string' || typeof coverDate !== 'string' || typeof coverPrecision !== 'string') return report('unknown');
  if (coverPrecision === 'unknown' || !Object.hasOwn(COVER, coverPrecision)) return report('unknown');
  if (!coverMatchesPrecision(coverDate, coverPrecision)) return report('unknown');
  const utcDay = utcCalendarDay(fileModifiedAt);
  if (!utcDay) return report('unknown');
  const observed = coverPrecision === 'day' ? utcDay : coverPrecision === 'month' ? utcDay.slice(0, 7) : utcDay.slice(0, 4);
  return report(observed === coverDate ? 'match' : 'differs');
}
