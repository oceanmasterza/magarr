import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {formatQueueProgress, renderQueueProgress} from '../web/queue-rows.js';

class El {
  constructor(tag) {
    this.tagName = String(tag).toUpperCase();
    this.children = [];
    this.className = '';
    this.attributes = {};
    this._text = '';
  }
  get textContent() {
    return this._text + this.children.map(child => child.textContent).join('');
  }
  set textContent(value) {
    this._text = value == null ? '' : String(value);
    this.children = [];
  }
  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }
  getAttribute(name) {
    return Object.hasOwn(this.attributes, name) ? this.attributes[name] : null;
  }
  append(...nodes) {
    this.children.push(...nodes);
  }
  replaceChildren(...nodes) {
    this._text = '';
    this.children = [...nodes];
  }
  querySelector(selector) {
    return find(this, selector);
  }
  querySelectorAll(selector) {
    const found = [];
    collect(this, selector, found);
    return found;
  }
}

function matches(node, selector) {
  if (selector.startsWith('.')) return node.className.split(/\s+/).includes(selector.slice(1));
  return node.tagName === selector.toUpperCase();
}
function find(node, selector) {
  for (const child of node.children || []) {
    if (matches(child, selector)) return child;
    const nested = find(child, selector);
    if (nested) return nested;
  }
  return null;
}
function collect(node, selector, found) {
  for (const child of node.children || []) {
    if (matches(child, selector)) found.push(child);
    collect(child, selector, found);
  }
}

function render(item) {
  const previous = globalThis.document;
  globalThis.document = null;
  try {
    const document = {createElement: tag => new El(tag)};
    const host = new El('td');
    host.textContent = 'Loading…';
    for (const label of ['Remove', 'Delete', 'Pause torrent', 'Stop seeding']) {
      const button = document.createElement('button');
      button.textContent = label;
      host.append(button);
    }
    renderQueueProgress(host, item, document);
    return host;
  } finally {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  }
}

const downloading = {
  jobId: 'job-1',
  protocol: 'torrent',
  client: 'qBittorrent',
  status: 'available',
  clientState: 'downloading',
  bytesDone: 512 * 1024 * 1024,
  bytesTotal: 1024 * 1024 * 1024,
  percent: 50,
  speedBytesPerSecond: 2.5 * 1024 * 1024,
  etaSeconds: 45
};

test('percent, size, speed, and a short ETA render together', () => {
  assert.deepEqual(formatQueueProgress(downloading), {
    primary: '50.0%',
    detail: '512 MiB / 1 GiB · 2.5 MiB/s · 45s'
  });
  const host = render(downloading);
  const box = host.children[0];
  const meter = host.querySelector('progress');
  assert.equal(box.className, 'queue-progress');
  assert.equal(box.children.length, 2);
  assert.equal(meter.max, 100);
  assert.equal(meter.getAttribute('max'), '100');
  assert.equal(meter.value, 50);
  assert.equal(meter.getAttribute('aria-label'), '50.0%');
  assert.equal(meter.textContent, '50.0%');
  assert.equal(host.querySelector('.queue-detail').textContent, '512 MiB / 1 GiB · 2.5 MiB/s · 45s');
});

test('unknown ETA is omitted, including the client sentinel, and is not printed as a huge number', () => {
  const base = {percent: 25, bytesDone: 25, bytesTotal: 100, speedBytesPerSecond: 5, status: 'available'};
  assert.equal(formatQueueProgress({...base, etaSeconds: 15}).detail, '25 B / 100 B · 5 B/s · 15s');
  for (const etaSeconds of [null, undefined, Number.NaN, Infinity, -1, 8640000, 8640001]) {
    const detail = formatQueueProgress({...base, etaSeconds}).detail;
    assert.equal(detail, '25 B / 100 B · 5 B/s');
    assert.equal(detail.includes('8640000'), false);
    assert.doesNotMatch(detail, /unknown|null|NaN|undefined|∞/i);
  }
  assert.equal(formatQueueProgress({percent: 1, etaSeconds: 8639999}).detail, '2400 hr');
  assert.equal(formatQueueProgress({percent: 1, etaSeconds: 8639999}).detail.includes('8639999'), false);
});

test('paused downloads and null or zero speeds leave speed and ETA out', () => {
  const paused = {
    status: 'available',
    clientState: 'Paused',
    bytesDone: 5 * 1048576,
    bytesTotal: 10 * 1048576,
    percent: 50,
    speedBytesPerSecond: null,
    etaSeconds: null
  };
  assert.equal(formatQueueProgress(paused).primary, '50.0%');
  assert.equal(formatQueueProgress(paused).detail, '5 MiB / 10 MiB');
  assert.equal(formatQueueProgress({...paused, speedBytesPerSecond: 0}).detail, '5 MiB / 10 MiB');
  assert.equal(formatQueueProgress({...paused, speedBytesPerSecond: -5}).detail, '5 MiB / 10 MiB');
  const waiting = formatQueueProgress({status: 'Paused', percent: null, speedBytesPerSecond: null, etaSeconds: null, bytesDone: 1024, bytesTotal: 2048});
  assert.equal(waiting.primary, 'Paused');
  assert.equal(waiting.detail, '1 KiB / 2 KiB');
  assert.equal(formatQueueProgress({percent: null, speedBytesPerSecond: null, etaSeconds: null}).primary, 'Waiting');
  assert.equal(formatQueueProgress({status: '  Queued  ', percent: null}).primary, 'Queued');
  assert.equal(formatQueueProgress({percent: '50', status: 'Queued'}).primary, 'Queued');
  const host = render({status: 'Paused', percent: null, speedBytesPerSecond: null, etaSeconds: null});
  assert.equal(host.querySelector('progress'), null);
  assert.equal(host.children[0].children[0].textContent, 'Paused');
  assert.equal(host.querySelector('.queue-detail').textContent, '');
});

test('byte counts use binary units and only when both sides are finite numbers', () => {
  assert.equal(formatQueueProgress({percent: 0, bytesDone: 0, bytesTotal: 1024, speedBytesPerSecond: null, etaSeconds: null}).detail, '0 B / 1 KiB');
  assert.equal(formatQueueProgress({percent: 1, bytesDone: 1536, bytesTotal: 3072}).detail, '1.5 KiB / 3 KiB');
  assert.equal(formatQueueProgress({percent: 1, bytesDone: 1048576, bytesTotal: 1073741824}).detail, '1 MiB / 1 GiB');
  assert.equal(formatQueueProgress({percent: 1, bytesDone: 5 * 1024 ** 3, bytesTotal: 5 * 1024 ** 3}).detail, '5 GiB / 5 GiB');
  assert.equal(formatQueueProgress({percent: 1, bytesDone: 1048575, bytesTotal: 1048575}).detail, '1 MiB / 1 MiB');
  assert.equal(formatQueueProgress({percent: 1, bytesDone: 100, bytesTotal: null, speedBytesPerSecond: 100}).detail, '100 B/s');
  assert.equal(formatQueueProgress({percent: 1, bytesDone: null, bytesTotal: 100}).detail, '');
  assert.equal(formatQueueProgress({percent: 1, bytesDone: Number.NaN, bytesTotal: 100}).detail, '');
});

test('ETA switches from seconds to minutes to hours', () => {
  const eta = seconds => formatQueueProgress({percent: 1, etaSeconds: seconds}).detail;
  assert.equal(eta(0), '0s');
  assert.equal(eta(89), '89s');
  assert.equal(eta(90), '1.5 min');
  assert.equal(eta(120), '2 min');
  assert.equal(eta(89 * 60), '89 min');
  assert.equal(eta(90 * 60), '1.5 hr');
  assert.equal(eta(5 * 3600), '5 hr');
});

test('the meter clamps to 0-100 and the cell never gains remove, pause, or delete controls', () => {
  const high = render({percent: 140, bytesDone: 10, bytesTotal: 10, speedBytesPerSecond: 10, etaSeconds: 10, status: 'available'});
  assert.equal(high.querySelector('progress').value, 100);
  assert.equal(high.querySelector('progress').getAttribute('aria-label'), '140.0%');
  const low = render({percent: -4, status: 'available'});
  assert.equal(low.querySelector('progress').value, 0);
  assert.equal(low.querySelector('progress').max, 100);
  assert.equal(low.querySelector('progress').getAttribute('aria-label'), '-4.0%');
  const zero = render({percent: 0, bytesDone: 0, bytesTotal: 10});
  assert.equal(zero.querySelector('progress').value, 0);
  assert.equal(zero.querySelector('progress').getAttribute('aria-label'), '0.0%');
  for (const host of [high, low, zero, render(downloading), render({status: 'Paused', percent: null})]) {
    assert.equal(host.querySelector('button'), null);
    assert.equal(host.querySelector('input'), null);
    assert.equal(host.textContent.includes('Loading'), false);
    assert.doesNotMatch(host.textContent, /remove|delete|pause torrent|pause-torrent|stop seeding|stop-seeding/i);
  }
  const source = readFileSync(new URL('../web/queue-rows.js', import.meta.url), 'utf8');
  assert.equal(source.includes('../src/'), false);
  assert.equal(/createElement\(\s*['"]button['"]\s*\)/.test(source), false);
  assert.doesNotMatch(source, /pause-torrent|stop-seeding/);
});

test('formatting does not mutate the progress item', () => {
  const item = {...downloading};
  const before = JSON.stringify(item);
  formatQueueProgress(item);
  render(item);
  assert.equal(JSON.stringify(item), before);
});
