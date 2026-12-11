import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { parseWithArr,bridgePath } from '../src/arr-bridge.mjs';
const ready=existsSync(bridgePath());
const rss=`<rss version="2.0" xmlns:newznab="http://www.newznab.com/DTD/2010/feeds/attributes/"><channel><title>Fixture</title><item><title>The.MagPi-Issue.137.January.2024.TruePDF</title><guid>fixture-137</guid><link>https://indexer.invalid/details/137</link><pubDate>Mon, 01 Jan 2024 12:00:00 GMT</pubDate><description>Magazine</description><enclosure url="https://indexer.invalid/get/137" length="12345" type="application/x-nzb"/><newznab:attr name="size" value="12345"/></item></channel></rss>`;
test('actual Sonarr parser accepts a magazine without TV IDs',{skip:!ready},async()=>{const rows=await parseWithArr(rss);assert.equal(rows.length,1);assert.equal(rows[0].title,'The.MagPi-Issue.137.January.2024.TruePDF');assert.equal(rows[0].size,12345);assert.equal(rows[0].guid,'fixture-137');});
test('actual Sonarr parser propagates API failures and rejects external entities',{skip:!ready},async()=>{
  await assert.rejects(parseWithArr('<error code="102" description="denied"/>'),/ApiKeyException/);
  await assert.rejects(parseWithArr('<!DOCTYPE rss [<!ENTITY x SYSTEM "file:///C:/Windows/win.ini">]><rss><channel>&x;</channel></rss>'),/XmlException/);
});
