import test from 'node:test';
import assert from 'node:assert/strict';
import {MetadataStore} from '../src/metadata-store.mjs';
import {metadataCoverage} from '../src/metadata-coverage.mjs';
test('coverage reports actual publisher support without treating known issues as complete current coverage',()=>{
 const metadata=new MetadataStore(':memory:');const source={provider:'fixture-publisher',record:'https://example.invalid',retrievedAt:new Date().toISOString()};
 try{metadata.insertBatch([{kind:'publication',id:'bird',document:{title:'Bird Example'}},{kind:'edition',id:'bird-en',document:{publicationId:'bird',label:'English',language:'en'}},{kind:'issue',id:'bird-1',document:{editionId:'bird-en',coverLabel:'May 2026',coverDate:'2026-05',datePrecision:'month',kind:'regular',status:'publisher-verified'}}],source);
 const ordinary=metadataCoverage({metadata},'bird');assert.equal(ordinary.automaticRefresh.supported,false);assert.equal(ordinary.completeCurrentCoverage,false);assert.equal(ordinary.latestCataloguedIssue.coverDate,'2026-05');assert.deepEqual(ordinary.sourceProviders,['fixture-publisher']);
 const cached=metadataCoverage({metadata,magazineMetadata:{status:()=>({settings:{enabled:true},mappings:[{editionId:'bird-en',provider:'fixture',history:{regular:{seenIds:['a','b'],pages:[{}],total:2,complete:true,sourceTraversalComplete:true}}}]})}},'bird');assert.deepEqual(cached.bindings[0].archives,[{kind:'regular',cachedIssues:2,cachedPages:1,sourceTotal:2,sourceTraversalComplete:true,sourceInventoryCounted:true,completePublicationHistory:false}]);
 metadata.insertBatch([{kind:'publication',id:'pi',document:{title:'Raspberry Pi Official Magazine'}},{kind:'edition',id:'magpi-en',document:{publicationId:'pi',label:'English',language:'en'}}],source);
 const publisherRefresh={status:()=>({editionId:'magpi-en',status:'refreshed',lastSuccessAt:123,nextAttemptAt:456})},monitors={publications:()=>[{editionId:'magpi-en',enabled:true}]};const pi=metadataCoverage({metadata,publisherRefresh,monitors},'pi');assert.equal(pi.automaticRefresh.enabled,true);assert.equal(pi.automaticRefresh.lastSuccessAt,123);assert.equal(pi.completeCurrentCoverage,false);assert.throws(()=>metadataCoverage({metadata},'missing'));
 }finally{metadata.close();}
});
