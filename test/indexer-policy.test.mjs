import test from 'node:test';
import assert from 'node:assert/strict';
import {indexerPolicy,sourceEligibility} from '../src/indexer-policy.mjs';
import {SearchService} from '../src/search.mjs';
import {defaultProfile} from '../src/quality.mjs';
test('Usenet age limits handle boundary dates, missing dates and disabled limits',()=>{
 const now=Date.UTC(2026,0,20),policy={usenetMinimumAgeMinutes:60,usenetRetentionDays:10},release=age=>({publishDate:new Date(now-age).toISOString()});
 assert.equal(sourceEligibility({},'usenet',{},now).eligible,true);assert.equal(sourceEligibility({},'torrent',policy,now).eligible,true);
 assert.deepEqual(sourceEligibility({},'usenet',policy,now).reasons,['release-age-unverified']);assert.equal(sourceEligibility(release(-1),'usenet',policy,now).eligible,false);
 assert.equal(sourceEligibility(release(3600000),'usenet',policy,now).eligible,true);assert.equal(sourceEligibility(release(3599999),'usenet',policy,now).eligible,false);
 assert.equal(sourceEligibility(release(10*86400000),'usenet',policy,now).eligible,true);assert.equal(sourceEligibility(release(10*86400000+1),'usenet',policy,now).eligible,false);
 assert.throws(()=>indexerPolicy({usenetRetentionDays:-1}),/Invalid/);assert.throws(()=>indexerPolicy({usenetMinimumAgeMinutes:0.5}),/Invalid/);
});
test('search retains bounded upload dates and manual mapping cannot bypass age limits',async()=>{
 const now=Date.UTC(2026,0,20),release={title:'The MagPi - Issue 137 January 2024 PDF',size:40000000,publishDate:new Date(now-60000).toISOString()};
 const metadata={list:kind=>kind==='edition'?[{id:'en',document:{publicationId:'pilot-magpi',label:'English',language:'en'}}]:[{id:'137',document:{editionId:'en',number:'137',coverDate:'2024-01',coverLabel:'January 2024',status:'publisher-verified'}}]};
 const search=new SearchService({metadata,profiles:{list:()=>[{document:defaultProfile}]},clock:()=>now,usenetClient:{search:async()=>[release]},sourcePolicy:{usenetMinimumAgeMinutes:60}});
 const result=await search.search({query:'MagPi',protocol:'usenet'}),item=result.items[0];assert.equal(item.eligible,false);assert.ok(item.reasons.includes('below-minimum-age'));assert.equal(search.results.get(item.id).release.publishDate,release.publishDate);assert.throws(()=>search.review({resultId:item.id,issueId:'137',confirmed:true,note:'Fixture identity mapping'}),/age policy/);
});
