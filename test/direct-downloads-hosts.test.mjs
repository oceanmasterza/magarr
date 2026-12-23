import test from 'node:test';
import assert from 'node:assert/strict';
import {publicAddress} from '../src/direct-download-network.mjs';
import {resolveDownload} from '../src/download-hosts.mjs';

test('public hosts next to documentation ranges stay reachable while the reserved blocks stay refused',()=>{
 // 192.0.64.0/18 is where WordPress.com publisher sites live; 203.0.0.0/16 is ordinary APNIC space.
 for(const address of ['192.0.66.2','192.0.78.24','198.51.45.1','203.0.10.7','203.0.178.1'])assert.equal(publicAddress(address),true,address);
 for(const address of ['192.0.0.8','192.0.2.1','192.88.99.1','192.168.1.1','198.18.0.1','198.19.255.1','198.51.100.7','203.0.113.9','10.0.0.1','127.0.0.1'])assert.equal(publicAddress(address),false,address);
});

const page=(html,statusCode=200)=>async()=>({statusCode,destroy(){},async *[Symbol.asyncIterator](){yield Buffer.from(html);}});
const media=(html,statusCode)=>resolveDownload('https://www.mediafire.com/file/fixture/issue.pdf/file',{request:page(html,statusCode)});

test('MediaFire buttons that carry a scrambled address resolve to the same checked download host',async()=>{
 const scrambled=url=>`<a aria-label="Download file" href="javascript:void(0)" id="downloadButton" data-scrambled-url="${Buffer.from(url).toString('base64')}">Download</a>`;
 assert.equal((await media(scrambled('https://download1234.mediafire.com/abc/issue.pdf'))).url,'https://download1234.mediafire.com/abc/issue.pdf');
 await assert.rejects(media(scrambled('https://evil.example/issue.pdf')),{code:'unexpected_host_download'});
 await assert.rejects(media('<a id="downloadButton" href="javascript:void(0)">Download</a>'),{code:'host_requires_browser_review'});
});

test('a missing or throttled MediaFire page names the reason',async()=>{
 await assert.rejects(media('',404),{code:'host_file_not_found'});
 await assert.rejects(media('',429),{code:'host_rate_limited'});
 await assert.rejects(media('',503),{code:'host_page_unavailable'});
});
