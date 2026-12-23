import test from 'node:test';
import assert from 'node:assert/strict';
import {MetadataStore} from '../src/metadata-store.mjs';
import {ImportLists} from '../src/import-lists.mjs';
import {createApi} from '../src/api.mjs';
const catalogue={schemaVersion:1,format:'magarr-catalogue',purpose:'local-transfer',redistributionApproved:false,publications:[{id:'p',document:{title:'Example'}}],editions:[{id:'e',document:{publicationId:'p',label:'English',language:'en'}}],issues:[{id:'i',document:{editionId:'e',coverLabel:'Winter',coverDate:null,datePrecision:'season',kind:'regular',status:'publisher-verified'}}]};
const item={id:'fixture',name:'Fixture',url:'https://example.invalid/secret-list-token',enabled:false,autoImport:false,intervalMinutes:60,exclusions:[]};
function fixture(options={}){const metadata=new MetadataStore(':memory:');return {metadata,lists:new ImportLists({metadata,db:metadata.db,clock:()=>100000,fetcher:async()=>Response.json(catalogue),...options})};}
test('list preview requires confirmation, keeps imported records unverified and redacts source URLs',async()=>{
 const {metadata,lists}=fixture();try{await lists.save({items:[item],expectedRevision:0});await lists.refresh(item.id);assert.equal(metadata.list('issue').length,0);const status=lists.status();assert.ok(!JSON.stringify(status).includes('secret-list-token'));assert.equal(status.items[0].preview.additions.length,3);assert.throws(()=>lists.apply({id:item.id,previewDigest:status.items[0].preview.previewDigest}),error=>error.status===400);const result=lists.apply({id:item.id,confirmed:true,previewDigest:status.items[0].preview.previewDigest});assert.equal(result.imported,3);assert.equal(metadata.get('issue','i').document.status,'local-import-unverified');await assert.rejects(lists.refresh(item.id),error=>error.status===429);}finally{metadata.close();}
});
test('exclusions cascade from publications and automatic import never overwrites conflicts',async()=>{
 const {metadata,lists}=fixture();try{await lists.save({items:[{...item,autoImport:true,exclusions:['publication:p']}],expectedRevision:0});await lists.refresh(item.id);assert.equal(metadata.list('publication').length,0);assert.equal(lists.status().items[0].preview.additions.length,0);await lists.save({items:[{...item,autoImport:true}],expectedRevision:1});metadata.refresh('publication','p',{title:'Local'},{provider:'test',record:'local:test',retrievedAt:new Date().toISOString()},0);await lists.refresh(item.id);assert.equal(lists.status().items[0].status,'conflicts');assert.equal(metadata.get('publication','p').document.title,'Local');assert.equal(metadata.list('issue').length,0);}finally{metadata.close();}
});
test('changed list settings invalidate cached previews and provider errors reveal no secrets',async()=>{
 const {metadata,lists}=fixture();try{await lists.save({items:[item],expectedRevision:0});await lists.refresh(item.id);const digest=lists.status().items[0].preview.previewDigest;await lists.save({items:[{...item,url:'https://other.invalid/second-token'}],expectedRevision:1});assert.equal(lists.status().items[0].preview,null);assert.throws(()=>lists.apply({id:item.id,previewDigest:digest,confirmed:true}),error=>error.status===409);lists.fetcher=async()=>{throw Error('private credentials');};await lists.refresh(item.id);assert.equal(lists.status().items[0].status,'refresh-failed');assert.ok(!JSON.stringify(lists.status()).includes('private credentials'));await assert.rejects(lists.save({items:[{...item,url:'http://example.invalid'}],expectedRevision:2}),error=>error.status===400);}finally{metadata.close();}
});
test('import list API requires authentication and blocks cross-origin settings writes',async()=>{
 const {metadata,lists}=fixture(),token='fixture-access-token-'.repeat(3),server=createApi({token,importLists:lists});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const url='http://127.0.0.1:'+server.address().port+'/api/v1/import-lists';try{assert.equal((await fetch(url)).status,401);assert.equal((await fetch(url,{headers:{Authorization:'Bearer '+token}})).status,200);assert.equal((await fetch(url,{method:'PUT',headers:{Authorization:'Bearer '+token,Origin:'https://hostile.invalid','Content-Type':'application/json'},body:JSON.stringify({expectedRevision:0,items:[item]})})).status,403);}finally{await new Promise(resolve=>server.close(resolve));metadata.close();}
});

test('a hosted title feed loads into the local search catalogue, and reports not available when no catalogue is wired', async () => {
  const {DatabaseSync} = await import('node:sqlite');
  const {MagazineCatalogue} = await import('../src/magazine-catalogue.mjs');
  const {CatalogueService} = await import('../src/catalogue-service.mjs');
  const feed = {schemaVersion: 1, format: 'magarr-title-catalogue', generatedAt: '2026-12-17T00:00:00.000Z', titles: [{id: 'wd:Q1', title: 'Flower magazine', language: 'English', sourceUrl: 'https://www.wikidata.org/wiki/Q1'}, {id: 'wd:Q2', title: 'Garden News', publisher: 'Example Press'}, {id: 'bad id', title: 'Skipped'}]};
  const db = new DatabaseSync(':memory:');
  const wired = fixture({fetcher: async () => Response.json(feed), titles: new CatalogueService({catalogue: new MagazineCatalogue(db), metadata: null})});
  const bare = fixture({fetcher: async () => Response.json(feed)});
  try {
    await wired.lists.save({items: [item], expectedRevision: 0});
    const loaded = (await wired.lists.refresh(item.id)).items[0];
    assert.equal(loaded.status, 'titles-loaded');
    assert.deepEqual({kind: loaded.result.kind, total: loaded.result.total, added: loaded.result.added, skipped: loaded.result.skipped, imported: loaded.result.imported, complete: loaded.result.complete}, {kind: 'title-catalogue', total: 2, added: 2, skipped: 1, imported: 0, complete: true});
    assert.deepEqual(wired.lists.titles.catalogue.searchTitles('flower').map(row => [row.id, row.title, row.source]), [['mainstream:wd:Q1', 'Flower magazine', 'mainstream']]);
    assert.equal(wired.metadata.list('publication').length, 0);
    // Without a catalogue the refresh resolves with a named state instead of throwing.
    await bare.lists.save({items: [item], expectedRevision: 0});
    const unavailable = (await bare.lists.refresh(item.id)).items[0];
    assert.equal(unavailable.status, 'refresh-failed');
    assert.equal(unavailable.error, 'title_catalogue_unavailable');
    assert.equal(unavailable.result ?? null, null);
  } finally { wired.metadata.close(); bare.metadata.close(); db.close(); }
});
