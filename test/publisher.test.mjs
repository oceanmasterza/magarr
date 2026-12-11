import test from 'node:test';
import assert from 'node:assert/strict';
import {parseRaspberryPiIndex} from '../src/publisher.mjs';
const options={source:'https://magazine.raspberrypi.com/issues',checkedOn:'2026-12-02'};
const html='<a href="/issues/171">Issue 171</a></h1><p><time datetime="2026-11-01">November 2026</time></p>';
test('publisher parser retains month precision instead of manufacturing a publication day',()=>{const [issue]=parseRaspberryPiIndex(html,options);assert.equal(issue.coverDate,'2026-11');assert.equal(issue.datePrecision,'month');assert.equal(issue.number,'171');});
test('changed markup, conflicting numbers and foreign sources fail closed',()=>{assert.throws(()=>parseRaspberryPiIndex('<html>Error</html>',options));assert.throws(()=>parseRaspberryPiIndex(html.replace('Issue 171','Issue 172'),options));assert.throws(()=>parseRaspberryPiIndex(html,{...options,source:'https://example.org/issues'}));});
