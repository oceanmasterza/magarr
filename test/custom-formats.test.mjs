import test from 'node:test';
import assert from 'node:assert/strict';
import {defaultProfile,evaluateQuality,maximumPreferenceScore,validateProfile} from '../src/quality.mjs';
const rule={id:'retail-pdf',name:'Retail PDF',score:50,mode:'all',conditions:[{type:'title',value:'retail',negate:false},{type:'format',value:'pdf',negate:false}]};
test('custom formats score named all/any conditions and preserve safety rejections',()=>{
 const profile={...defaultProfile,customFormats:[rule,{id:'scan',name:'Scan penalty',score:-40,mode:'any',conditions:[{type:'title',value:'scan',negate:false},{type:'title',value:'scanned',negate:false}]}]};
 const release={title:'Example retail PDF',size:10000000},quality=evaluateQuality(release,profile);assert.equal(quality.score,60);assert.equal(quality.customFormats[0].name,'Retail PDF');assert.equal(maximumPreferenceScore(profile),70);
 assert.equal(evaluateQuality({...release,title:'Example retail scanned PDF'},profile).score,20);
 assert.equal(evaluateQuality({...release,size:0},profile).review,true);
 assert.equal(evaluateQuality({...release,title:'Example retail EPUB'},profile).eligible,false);
 assert.equal(evaluateQuality(release,{...profile,rejectedTerms:['retail']}).eligible,false);
});
test('negated unknown size/format does not manufacture a match and invalid rules are refused',()=>{
 const profile={...defaultProfile,customFormats:[{...rule,conditions:[{type:'minSize',value:100,negate:true}]}]};assert.deepEqual(evaluateQuality({title:'Example PDF'},profile).customFormats,[]);
 for(const customFormats of [[rule,rule],[{...rule,conditions:[]}],[{...rule,conditions:[{type:'regex',value:'(a+)+$',negate:false}]}],[{...rule,score:1001}]])assert.throws(()=>validateProfile({...defaultProfile,customFormats}));
});
