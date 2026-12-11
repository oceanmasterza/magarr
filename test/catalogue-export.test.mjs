import test from 'node:test';
import assert from 'node:assert/strict';
import {exportCatalogue} from '../src/catalogue-export.mjs';
test('catalogue export closes parent references and excludes internal evidence, links and unrelated records',()=>{
 const records={publication:{p:{id:'p',document:{title:'Magazine',aliases:['Old name'],apiKey:'secret'}}},edition:{e:{id:'e',document:{publicationId:'p',label:'English',language:'en'}}},issue:{i:{id:'i',revision:9,base:{secret:'private'},overrides:{},document:{editionId:'e',coverLabel:'Winter 2025',coverDate:null,datePrecision:'season',kind:'regular',status:'publisher-verified',downloadUrl:'private-link'}},other:{id:'other',document:{editionId:'e'}}}};
 const metadata={get:(kind,id)=>records[kind][id]},result=exportCatalogue(metadata,{issueIds:['i','i']});
 assert.equal(result.issues.length,1);assert.equal(result.editions[0].id,'e');assert.equal(result.publications[0].id,'p');assert.equal(result.issues[0].document.coverDate,null);assert.equal(result.redistributionApproved,false);
 for(const value of ['secret','private-link','revision','overrides','other'])assert.ok(!JSON.stringify(result).includes(value));
 assert.throws(()=>exportCatalogue(metadata,{issueIds:['missing']}),/missing/);assert.throws(()=>exportCatalogue(metadata,{issueIds:[]}),/selection/);
 delete records.edition.e;assert.throws(()=>exportCatalogue(metadata,{issueIds:['i']}),/edition missing/);
});
