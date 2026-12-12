#!/usr/bin/env node
import http from 'node:http';

const port = Number(process.env.MAGARR_FIXTURE_PORT || process.argv[2] || 18888);
const rss = `<?xml version="1.0"?><rss version="2.0" xmlns:newznab="http://www.newznab.com/DTD/2010/feeds/attributes/"><channel><title>Fixture</title><item><title>The.MagPi-Issue.137.January.2024.TruePDF</title><guid>fixture-137</guid><link>http://127.0.0.1:${port}/details/137</link><pubDate>Mon, 01 Jan 2024 12:00:00 GMT</pubDate><description>Magazine</description><enclosure url="http://127.0.0.1:${port}/get/137" length="12345" type="application/x-nzb"/><newznab:attr name="size" value="12345"/></item></channel></rss>`;

const server = http.createServer((req, res) => {
  const u = new URL(req.url, `http://127.0.0.1:${port}`);
  if (u.pathname === '/api' && u.searchParams.get('t') === 'search') {
    res.writeHead(200, { 'content-type': 'application/rss+xml' });
    res.end(rss);
    return;
  }
  res.writeHead(404);
  res.end('missing');
});

server.listen(port, '127.0.0.1', () => {
  process.stdout.write(`FIXTURE_LISTENING ${port}\n`);
});
