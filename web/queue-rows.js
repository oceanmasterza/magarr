// qBittorrent uses 8640000 seconds when it does not know the ETA.
const UNKNOWN_ETA_SECONDS = 8640000;
const UNITS = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB'];

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function formatOneDecimal(value) {
  const rounded = Math.round(value * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

function formatBytes(bytes) {
  const sign = bytes < 0 ? '-' : '';
  let size = Math.abs(bytes);
  let unit = 0;
  while (unit < UNITS.length - 1 && size >= 1024) {
    size /= 1024;
    unit += 1;
  }
  if (unit === 0) return `${sign}${Math.round(size)} ${UNITS[unit]}`;
  let rounded = Math.round(size * 10) / 10;
  if (rounded >= 1024 && unit < UNITS.length - 1) {
    rounded = Math.round((rounded / 1024) * 10) / 10;
    unit += 1;
  }
  return `${sign}${formatOneDecimal(rounded)} ${UNITS[unit]}`;
}

function formatEta(seconds) {
  if (seconds < 90) return `${Math.round(seconds)}s`;
  if (seconds < 90 * 60) return `${formatOneDecimal(seconds / 60)} min`;
  return `${formatOneDecimal(seconds / 3600)} hr`;
}

function statusText(item) {
  return typeof item?.status === 'string' ? item.status.trim() : '';
}

export function formatQueueProgress(item) {
  const percent = isFiniteNumber(item?.percent) ? item.percent : null;
  const primary = percent === null ? (statusText(item) || 'Waiting') : `${percent.toFixed(1)}%`;
  const parts = [];
  if (isFiniteNumber(item?.bytesDone) && isFiniteNumber(item?.bytesTotal)) parts.push(`${formatBytes(item.bytesDone)} / ${formatBytes(item.bytesTotal)}`);
  if (isFiniteNumber(item?.speedBytesPerSecond) && item.speedBytesPerSecond > 0) parts.push(`${formatBytes(item.speedBytesPerSecond)}/s`);
  if (isFiniteNumber(item?.etaSeconds) && item.etaSeconds >= 0 && item.etaSeconds < UNKNOWN_ETA_SECONDS) parts.push(formatEta(item.etaSeconds));
  return {primary, detail: parts.join(' · ')};
}

export function renderQueueProgress(host, item, document) {
  const {primary, detail} = formatQueueProgress(item);
  const root = document.createElement('div');
  root.className = 'queue-progress';
  const percent = isFiniteNumber(item?.percent) ? item.percent : null;
  if (percent !== null) {
    const meter = document.createElement('progress');
    const value = Math.min(100, Math.max(0, percent));
    // Default max is 1; set max before value or the browser clamps the value to 1.
    meter.max = 100;
    meter.setAttribute('max', '100');
    meter.value = value;
    meter.setAttribute('value', String(value));
    meter.setAttribute('aria-label', primary);
    meter.setAttribute('title', primary);
    meter.textContent = primary;
    root.append(meter);
  } else {
    const label = document.createElement('span');
    label.textContent = primary;
    root.append(label);
  }
  const line = document.createElement('span');
  line.className = 'queue-detail';
  line.textContent = detail;
  root.append(line);
  host.replaceChildren(root);
}

// The address that takes a stopped direct, IRC or Relay download off the list, or null when the queue offers no
// Remove for this job. The server says which jobs can go (removable): never a torrent or a Usenet job.
export function queueRemoveRoute(item) {
  const base = {direct: 'direct-downloads', irc: 'irc-downloads', relay: 'relay-downloads'}[item?.protocol];
  return base && item.removable === true ? `${base}/${encodeURIComponent(item.id)}/remove` : null;
}
