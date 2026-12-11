// Schedules mainstream catalogue refresh only.
// Current issues refresh on a short interval for tracked titles.
// Historic issues refresh on a long interval for titles that have an ISSN.
// This planner returns title ids. It does not name providers, build URLs, or list manual searches.

const CURRENT_INTERVAL_MS = 6 * 60 * 60 * 1000;
const HISTORIC_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000;

function intervalMs(value, fallback) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback;
}

function checkedIsDue(checkedAt, now, interval) {
  if (checkedAt == null) return true;
  if (typeof checkedAt !== 'number' || !Number.isFinite(checkedAt) || typeof now !== 'number' || !Number.isFinite(now)) return false;
  return now - checkedAt >= interval;
}

export function planCatalogueRefresh({now, titles, currentIntervalMs, historicIntervalMs} = {}) {
  const currentInterval = intervalMs(currentIntervalMs, CURRENT_INTERVAL_MS);
  const historicInterval = intervalMs(historicIntervalMs, HISTORIC_INTERVAL_MS);
  const current = [];
  const historic = [];
  for (const title of Array.isArray(titles) ? titles : []) {
    if (!title || typeof title !== 'object') continue;
    if (title.trackCurrent === true && checkedIsDue(title.currentCheckedAt, now, currentInterval)) current.push(title.id);
    if (typeof title.issn === 'string' && title.issn.length > 0 && checkedIsDue(title.historicCheckedAt, now, historicInterval)) historic.push(title.id);
  }
  return {current, historic};
}
