import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Read exactly one existing integration. No database writes, secrets on disk, or download actions.
const provider = process.argv[2] || 'NZBgeek';
const db = new DatabaseSync('C:/ProgramData/Sonarr/sonarr.db', { readOnly: true });
const row = db.prepare('SELECT Settings FROM Indexers WHERE Name = ?').get(provider);
db.close();
if (!row) throw new Error('Selected integration not found');
const settings = JSON.parse(row.Settings);
const key = settings.apiKey;
if (!key || /^\*+$/.test(key)) throw new Error('Usable integration credential not available');
const out = fileURLToPath(new URL('../assessment/private/', import.meta.url));
mkdirSync(out, { recursive: true });
const records = [];
const decode = value => value.replace(/^<!\[CDATA\[|\]\]>$/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
for (const query of ['National Geographic', 'New Scientist', 'PC Gamer', 'BBC Science Focus', 'Digital Camera World', 'The Economist', 'BBC Good Food', 'BBC History', 'Linux Format', 'MagPi']) {
  const record = { query, provider, checkedAt: new Date().toISOString(), status: 'pending' };
  try {
    const url = new URL(settings.baseUrl.replace(/\/$/, '') + '/' + (settings.apiPath || '/api').replace(/^\//, ''));
    url.search = new URLSearchParams({ t: 'search', cat: '7000', q: query, limit: '30', apikey: key });
    const response = await fetch(url, { signal: AbortSignal.timeout(30000) });
    const body = await response.text();
    if (!response.ok) { record.status = 'http-error'; record.httpStatus = response.status; }
    else if (/<error\b/i.test(body)) {
      record.status = 'api-error';
      record.code = body.match(/<error\b[^>]*code="([^"]+)"/i)?.[1];
      record.description = body.match(/<error\b[^>]*description="([^"]+)"/i)?.[1]?.replaceAll(key, '[redacted]');
    } else if (!/<rss\b/i.test(body)) { record.status = 'unexpected-response'; }
    else {
      record.status = 'response';
      record.samples = [...body.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)].map(([, item]) => ({
        title: decode(item.match(/<title>([\s\S]*?)<\/title>/i)?.[1] || ''),
        publishDate: item.match(/<pubDate>(.*?)<\/pubDate>/i)?.[1] || null,
        size: item.match(/<enclosure\b[^>]*length="(\d+)"/i)?.[1] || null
      }));
      record.returnedCount = record.samples.length;
    }
  } catch { record.status = 'request-failed'; }
  records.push(record);
  writeFileSync(out + '/usenet-' + provider.replace(/[^a-zA-Z0-9-]/g, '_') + '-verified.json', JSON.stringify(records, null, 2));
  console.log(JSON.stringify({ query, status: record.status, count: record.returnedCount }));
  if (record.status !== 'response') break;
  await new Promise(resolve => setTimeout(resolve, 2000));
}
