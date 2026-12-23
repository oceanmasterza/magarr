import test from 'node:test';
import assert from 'node:assert/strict';
import {SourceSearch, xdccResults} from '../src/source-search.mjs';

test('XDCC preserves distinct bot copies, removes duplicates and excludes unrelated archives', () => {
 const row = (bot, title) => `<tr><td data-s="irc.example.net" data-c="#books" data-p="${bot} xdcc send #12"></td><td>${title}</td></tr>`;
 const results = xdccResults(row('BotA', 'Flower.Magazine.2026.tar') + row('BotB', 'Flower.Magazine.2026.tar') + row('BotA', 'Flower.Magazine.2026.tar') + row('BotC', 'Flower.Movie.1080p.tar'));
 assert.equal(results.length, 2); assert.equal(results[1].bot, 'BotB'); assert.equal(results[0].pack, 12);
});

test('combined search preserves successful sources, reports missing accounts, and caches repeated queries', async () => {
 let calls = 0;
 const service = new SourceSearch({
  discoveryProviders: {status: () => ({settings: {archiveEnabled: true}}), search: async () => {calls++; return {items: [{id: 'flower', title: 'Flower magazine'}], total: 1};}},
  telegram: {status: async () => ({configured: false})},
  search: {search: async () => {throw Object.assign(Error(), {code: 'indexer_search_failed'});}},
  fetcher: async () => new Response('<table></table>')
 });
 const result = await service.run({query: 'flower'});
 assert.equal(result.total, 1); assert.equal(result.sources.find(s => s.name === 'Internet Archive').items[0].kind, 'archive');
 assert.equal(result.sources.some(s => s.name === 'Telegram public posts'), false);
 assert.equal(result.sources.find(s => s.name === 'Torrent / Usenet indexers').code, 'indexer_search_failed');
 assert.equal((await service.run({query: 'FLOWER'})).cached, true); assert.equal(calls, 1);
 await assert.rejects(service.run({query: '\nflower'}), /invalid_search_query/);
});

test('configured Telegram searches only indexed files', async () => {
 const service = new SourceSearch({fetcher: async () => new Response(''), telegram: {
  status: async () => ({configured: true}), store: {listMedia: ({query}) => ({items: [{id: 'one', name: query + '.pdf'}]})},
  publicSearch: {search: async () => ({items: [], blocked: 'telegram_public_premium_required'})}
 }});
 const result = await service.run({query: 'flower'});
 assert.equal(result.total, 1);
 assert.equal(result.sources.some(s => s.name === 'Telegram public posts'), false);
});
