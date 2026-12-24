import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {TitleCovers, coverUrlAllowed, titleCoverHosts} from '../src/title-cover.mjs';
import {AddTitleSearch} from '../src/add-title-search.mjs';
import {createApi} from '../src/api.mjs';

const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(60, 1)]);
async function withServer(run) {
  const hits = [];
  const server = http.createServer((req, res) => {
    hits.push(req.url);
    if (req.url.split('?')[0] === '/ok.jpg') { res.writeHead(200, {'Content-Type': 'image/jpeg; charset=binary'}); return res.end(jpeg); }
    if (req.url === '/page.jpg') { res.writeHead(200, {'Content-Type': 'text/html'}); return res.end('<html>'.padEnd(40)); }
    if (req.url === '/fake.jpg') { res.writeHead(200, {'Content-Type': 'image/jpeg'}); return res.end('<html><script>1</script></html>'); }
    if (req.url === '/big.jpg') { res.writeHead(200, {'Content-Type': 'image/jpeg'}); return res.end(Buffer.concat([jpeg, Buffer.alloc(5000, 2)])); }
    if (req.url === '/moved.jpg') { res.writeHead(302, {Location: '/ok.jpg'}); return res.end(); }
    if (req.url === '/slow.jpg') { res.writeHead(200, {'Content-Type': 'image/jpeg'}); res.write(jpeg.subarray(0, 4)); return; }
    res.writeHead(404); res.end();
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const request = (url, {signal}) => new Promise((resolve, reject) => http.get(url, {signal}, resolve).on('error', reject));
  try { await run({origin, hits, request}); } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
}

test('a remembered result cover is fetched once, checked and cached; anything else is refused', async () => {
  await withServer(async ({origin, hits, request}) => {
    const remembered = {good: origin + '/ok.jpg', page: origin + '/page.jpg', fake: origin + '/fake.jpg', big: origin + '/big.jpg', moved: origin + '/moved.jpg', slow: origin + '/slow.jpg', elsewhere: 'http://localhost:1/ok.jpg', secure: 'https://127.0.0.1/ok.jpg', none: ''};
    const covers = new TitleCovers({lookup: id => remembered[id], allowedHosts: ['127.0.0.1'], protocols: ['http:'], request, maxBytes: 1000, timeoutMs: 1500});
    const [first, same] = await Promise.all([covers.get('good'), covers.get('good')]);
    assert.equal(first.contentType, 'image/jpeg');
    assert.deepEqual(first.body, jpeg);
    assert.equal(same, first);
    assert.equal(await covers.get('good'), first);
    assert.deepEqual(hits, ['/ok.jpg']);
    for (const id of ['page', 'fake', 'big', 'moved', 'slow']) assert.equal(await covers.get(id), null, id);
    // Never requested at all: a host or scheme outside the list, an unknown id, a result without a cover.
    const before = hits.length;
    for (const id of ['elsewhere', 'secure', 'none', 'unknown', '', 'x'.repeat(151), 42]) assert.equal(await covers.get(id), null);
    assert.equal(hits.length, before);
    assert.equal(covers.cache.size, 1);
  });
});

test('the cover cache is bounded by count and bytes, and a browser-supplied address is never accepted', async () => {
  await withServer(async ({origin, hits, request}) => {
    const covers = new TitleCovers({lookup: id => origin + '/ok.jpg?' + id, allowedHosts: ['127.0.0.1'], protocols: ['http:'], request, cacheEntries: 2});
    for (const id of ['a', 'b', 'c']) assert.ok(await covers.get(id));
    assert.equal(covers.cache.size, 2);
    assert.equal(covers.bytes, jpeg.length * 2);
    await covers.get('a');
    assert.equal(hits.length, 4);
    const tight = new TitleCovers({lookup: id => origin + '/ok.jpg?' + id, allowedHosts: ['127.0.0.1'], protocols: ['http:'], request, cacheBytes: jpeg.length + 1});
    await tight.get('a'); await tight.get('b');
    assert.equal(tight.cache.size, 1);
    // By default only https on the listed image hosts is reachable, and the id is only ever looked up.
    const strict = new TitleCovers({lookup: id => id, request: () => { throw new Error('must not fetch'); }});
    for (const id of [origin + '/ok.jpg', 'https://example.com/a.jpg', 'https://user@files.coverscdn.com/a.jpg', 'http://files.coverscdn.com/a.jpg', 'https://files.coverscdn.com.evil.test/a.jpg']) assert.equal(await strict.get(id), null);
  });
  assert.equal(coverUrlAllowed('https://files.coverscdn.com/a.jpg').hostname, 'files.coverscdn.com');
  assert.deepEqual(titleCoverHosts, ['files.coverscdn.com', 'pocketmags.imgix.net', 'archive.org', 'upload.wikimedia.org', 'commons.wikimedia.org']);
});

test('the cover route serves a remembered result by id behind sign-in and answers the same 404 otherwise', async () => {
  await withServer(async ({origin, hits, request}) => {
    const search = new AddTitleSearch({titleDatabase: null, fetchCatalogue: async () => { throw new Error('offline'); },
      publicationDiscovery: {search: async () => ({items: [{id: 'Pocketmags-abc', title: 'Flower Arranger', source: 'Pocketmags', sourceUrl: 'https://pocketmags.com/a', coverUrl: 'https://files.coverscdn.com/ok.jpg'}, {id: 'Pocketmags-def', title: 'Flower Garden', source: 'Pocketmags', sourceUrl: 'https://pocketmags.com/b', coverUrl: 'https://files.coverscdn.com/page.jpg'}, {id: 'Pocketmags-ghi', title: 'Flower Show', source: 'Pocketmags', sourceUrl: 'https://pocketmags.com/c', coverUrl: 'https://example.com/ok.jpg'}]})}});
    // The real host list and scheme rule apply; only the transport is pointed at the fake image host.
    search.covers = new TitleCovers({lookup: id => search.coverUrlFor(id), request: (url, options) => request(origin + new URL(url).pathname, options)});
    const token = 'isolated-title-cover-token-'.repeat(3), api = createApi({token, addTitleSearch: search});
    await new Promise(resolve => api.listen(0, '127.0.0.1', resolve));
    try {
      const base = 'http://127.0.0.1:' + api.address().port + '/api/v1/', headers = {Authorization: 'Bearer ' + token};
      const found = await (await fetch(base + 'publication-discovery?query=flower', {headers})).json();
      const [good, page, elsewhere] = ['Flower Arranger', 'Flower Garden', 'Flower Show'].map(name => found.items.find(item => item.title === name).id);
      assert.equal((await fetch(base + 'magazine-search/cover/' + encodeURIComponent(good))).status, 401);
      assert.deepEqual(hits, []);
      const image = await fetch(base + 'magazine-search/cover/' + encodeURIComponent(good), {headers});
      assert.deepEqual([image.status, image.headers.get('content-type'), image.headers.get('cache-control'), image.headers.get('x-content-type-options')], [200, 'image/jpeg', 'private, max-age=86400', 'nosniff']);
      assert.deepEqual(Buffer.from(await image.arrayBuffer()), jpeg);
      // A page instead of an image, a host outside the list, an unknown id and an address in place of an id
      // all answer the same 404, in the shape of every other refusal of the API.
      for (const id of [page, elsewhere, 'unknown', 'https://files.coverscdn.com/ok.jpg', '']) {
        const refused = await fetch(base + 'magazine-search/cover/' + encodeURIComponent(id), {headers});
        assert.deepEqual([refused.status, await refused.text(), refused.headers.get('x-content-type-options')], [404, '{"error":"cover_unavailable"}', 'nosniff'], id);
      }
      assert.deepEqual(hits, ['/ok.jpg', '/page.jpg']);
    } finally { api.closeAllConnections(); await new Promise(resolve => api.close(resolve)); }
  });
});
