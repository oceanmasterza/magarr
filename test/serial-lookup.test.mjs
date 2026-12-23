import test from 'node:test';
import assert from 'node:assert/strict';
import {serialBarcode,colophonTitle,combineCover} from '../src/gpu-cover.mjs';
import {references,SerialLookup,extractMagazinePages} from '../src/serial-lookup.mjs';

test('validate EAN checksum and reject ISBNs before deriving serial',()=>{
 assert.equal(serialBarcode('9772057 572014'),'2057-5726');
 assert.equal(serialBarcode('9772057572013'),'');
 assert.equal(serialBarcode('9780645369120'),'');
});
test('prefer publication statement over a cover headline and retain conflict',()=>{
 const text='Example Review (ISSN 1047-5141) is published monthly';
 assert.equal(colophonTitle(text),'Example Review');
 assert.equal(colophonTitle(text+'\nAnother Title (ISSN 1047-5141)'),'');
 const r=combineCover({text:'Story',vision:{title:'Big Story'}},'unknown.pdf',text);
 assert.equal(r.publicationTitle,'Example Review');
 assert.ok(r.warnings.some(w=>w.includes('publication statement')));
});
test('newspaper supplement retains publisher and review status',()=>{
 const r=combineCover({text:'Style',vision:{title:'Style',publisher:'The Sunday Times'}},'unknown.pdf');
 assert.equal(r.publicationTitle,'The Sunday Times Style');
 assert.ok(r.warnings.some(w=>w.includes('supplement')));
});
test('exclude unrelated redirects, warn for regional editions and discard invalid checksums',()=>{
 const x={title:'The Week',ids:['1234-5678','1533-8304']};
 assert.deepEqual(references('The Times Magazine',[{...x,title:'The Times',description:'British newspaper'}]),[]);
 assert.deepEqual(references('The Week Junior UK',[x]),[]);
 assert.deepEqual(references('The Week USA',[x])[0].ids,['1533-8304']);
 assert.ok(references('The Week USA',[x])[0].editionWarning);
 assert.deepEqual(extractMagazinePages({pages:[{ns:0,pageid:1,revisions:[{slots:{main:{content:'{{Infobox newspaper | issn = 1533-8304'}}}]}]}),[]);
});
test('online references are cached and reject file paths',async()=>{
 let requests=0;
 const lookup=new SerialLookup({search:async()=>({items:[]})},async u=>{
  requests++;assert.equal(u.hostname,'en.wikipedia.org');
  return Response.json({query:{pages:[{title:'Example',ns:0,pageid:2,revisions:[{slots:{main:{content:'{{Infobox magazine | issn = 1533-8304'}}}]}]}});
 });
 await assert.rejects(lookup.search('D:/personal/file.pdf'));
 assert.equal((await lookup.search('Example')).items.length,1);
 await lookup.search('Example');assert.equal(requests,1);
});
