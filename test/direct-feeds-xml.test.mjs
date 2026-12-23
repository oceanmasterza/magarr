import test from 'node:test';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {DirectFeeds,parseXmlFeed,parseDirectFeed,isXmlFeed} from '../src/direct-feeds.mjs';

// Synthetic feeds only: invented titles on reserved example hosts.
const rss=`\ufeff<?xml version="1.0" encoding="UTF-8"?>
<!-- fixture -->
<rss version="2.0"><channel><title>Fixture Monthly</title><link>https://example.com/</link>
<item><title><![CDATA[Fixture Monthly: Issue 12 / "Winter"]]></title><guid isPermaLink="false">fixture-12</guid><enclosure url="https://cdn.example.com/files/get?id=12&amp;sig=abc" length="1000" type="application/pdf"/></item>
<item><title>Issue 11</title><link>https://example.com/issues/Fixture%20Monthly%2011.epub</link></item>
<item><title>News: office move</title><guid>news-1</guid><link>https://example.com/news/office-move</link></item>
<item><title>Insecure issue</title><guid>plain-http</guid><enclosure url="http://example.com/issue-10.pdf" type="application/pdf"/></item>
<item><title>Issue 12 again</title><guid isPermaLink="false">fixture-12</guid><enclosure url="https://cdn.example.com/files/dup.pdf" type="application/pdf"/></item>
</channel></rss>`;
const atom=`<?xml version='1.0'?><feed xmlns="http://www.w3.org/2005/Atom"><title>Fixture Quarterly</title>
<entry><title>Quarterly &#35;7</title><id>urn:fixture:q7</id><link rel="alternate" type="text/html" href="https://example.org/q7"/><link rel='enclosure' type='application/vnd.comicbook+zip' href='https://example.org/dl/q7'/></entry>
<entry><title>Quarterly 6</title><id>urn:fixture:q6</id><link href="https://example.org/files/q6.cbr"/></entry>
<entry><title>Editorial</title><id>urn:fixture:note</id><link href="https://example.org/editorial"/></entry>
</feed>`;
const stream=(body,statusCode=200)=>Object.assign(Readable.from([Buffer.from(body)]),{statusCode,headers:{}});

test('RSS items with an enclosure or a document link become feed entries; article and insecure items are skipped',()=>{
 assert.equal(isXmlFeed(rss),true);assert.equal(isXmlFeed('<html><body>Blocked</body></html>'),false);assert.equal(isXmlFeed('{"items":[]}'),false);
 const parsed=parseXmlFeed(rss);
 assert.deepEqual(parsed.items,[{id:'fixture-12',url:'https://cdn.example.com/files/get?id=12&sig=abc',filename:'Fixture Monthly Issue 12 Winter.pdf'},{id:'https://example.com/issues/Fixture%20Monthly%2011.epub',url:'https://example.com/issues/Fixture%20Monthly%2011.epub',filename:'Issue 11.epub'}]);
 // The result passes the same validation as a JSON feed.
 assert.deepEqual(parseDirectFeed(parsed).map(row=>row.provider),['https','https']);
});

test('Atom entries prefer the enclosure link and keep the entry id stable',()=>{
 assert.deepEqual(parseXmlFeed(atom).items,[{id:'urn:fixture:q7',url:'https://example.org/dl/q7',filename:'Quarterly #7.cbz'},{id:'urn:fixture:q6',url:'https://example.org/files/q6.cbr',filename:'Quarterly 6.cbr'}]);
 const long=parseXmlFeed(`<feed><entry><title>Long</title><id>${'x'.repeat(300)}</id><link href="https://example.org/long.pdf"/></entry></feed>`).items[0].id;assert.match(long,/^sha256-[a-f0-9]{64}$/);
 const many=parseXmlFeed('<rss><channel>'+Array.from({length:150},(_,index)=>`<item><title>Issue ${index}</title><link>https://example.com/${index}.pdf</link></item>`).join('')+'</channel></rss>');assert.equal(many.items.length,100);assert.equal(parseDirectFeed(many).length,100);
});

test('feeds without downloadable documents name the reason',()=>{
 assert.throws(()=>parseXmlFeed('<rss><channel><item><title>News</title><link>https://example.com/news</link></item></channel></rss>'),{code:'direct_feed_no_documents'});
 assert.throws(()=>parseXmlFeed('<rss version="2.0"><channel><title>Empty</title></channel></rss>'),{code:'direct_feed_empty'});
 assert.throws(()=>parseXmlFeed('<html></html>'),{code:'invalid_direct_feed'});
 // Entities are decoded once and never expanded from a DTD.
 assert.throws(()=>parseXmlFeed('<?xml version="1.0"?><!DOCTYPE rss [<!ENTITY x "https://example.com/a.pdf">]><rss><channel><item><title>Entity</title><link>&x;</link></item></channel></rss>'),/direct_feed|invalid_direct_feed/);
});

test('an RSS feed previews, baselines and then queues only new items, and a size or content failure is specific',async()=>{
 let now=1000000,body=rss;const queued=[];const feed={id:'publisher',name:'Publisher',url:'https://example.com/feed.xml',enabled:true,autoQueue:false,intervalMinutes:60};
 const service=new DirectFeeds({directDownloads:{queue:async entry=>queued.push(entry)},record:{revision:0,items:[feed]},request:async(url,options)=>{assert.match(options.headers.Accept,/application\/rss\+xml/);return stream(body);},clock:()=>now});
 await service.refresh(feed.id);const preview=service.status().items[0];assert.equal(preview.status,'preview-ready');assert.deepEqual(preview.preview.map(row=>row.filename),['Fixture Monthly Issue 12 Winter.pdf','Issue 11.epub']);
 await service.save({expectedRevision:0,confirmed:true,items:[{...feed,autoQueue:true,previewDigest:preview.previewDigest}]});
 now+=3600000;body=rss.replace('<item>','<item><title>Issue 13</title><guid>fixture-13</guid><enclosure url="https://cdn.example.com/files/13.pdf" type="application/pdf"/></item><item>');
 await service.refresh(feed.id,{automatic:true});assert.deepEqual(queued,[{url:'https://cdn.example.com/files/13.pdf',filename:'Issue 13.pdf',confirmed:true}]);assert.equal(service.status().items[0].status,'queued-new-items');
 now+=3600000;await service.refresh(feed.id,{automatic:true});assert.equal(queued.length,1);
 now+=3600000;body='<rss><channel><item><title>News</title><link>https://example.com/news</link></item></channel></rss>';await service.refresh(feed.id);assert.equal(service.status().items[0].error,'direct_feed_no_documents');
 now+=3600000;body='<rss><channel>'+'<item><title>pad</title></item>'.repeat(40000)+'</channel></rss>';await service.refresh(feed.id);assert.equal(service.status().items[0].error,'direct_feed_too_large');
 now+=3600000;body='<html><body>Sign in</body></html>';await service.refresh(feed.id);assert.equal(service.status().items[0].error,'direct_feed_not_json');
});

test('a hostile feed cannot stall the server with repeated comments or an unclosed item',()=>{
 const started=Date.now();
 assert.equal(isXmlFeed('<!---->'.repeat(4000)+'<x'),false);
 assert.equal(isXmlFeed('<?xml version="1.0"?>'+'<!-- a -->\n'.repeat(4000)+'<rss version="2.0">'),true);
 assert.throws(()=>parseXmlFeed('<!---->'.repeat(4000)+'<x'),{code:'invalid_direct_feed'});
 assert.throws(()=>parseXmlFeed('<rss version="2.0"><channel>'+'<item '.repeat(60000)+'</channel></rss>'),{code:'direct_feed_empty'});
 assert.throws(()=>parseXmlFeed('<rss version="2.0"><channel>'+'<item><title>a</title>'.repeat(60000)+'</channel></rss>'),{code:'direct_feed_empty'});
 assert.ok(Date.now()-started<2000,'took '+(Date.now()-started)+' ms');
});
