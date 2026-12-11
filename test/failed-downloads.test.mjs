import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {failedDownloadSettings,knownFailedRelease,replacementPolicy} from '../src/failed-downloads.mjs';
import {SearchService} from '../src/search.mjs';
import {defaultProfile} from '../src/quality.mjs';
test('automatic replacements are opt-in and stop after the configured number of confirmed failures',()=>{
 const jobs=[{id:'failed',issueId:'i',protocol:'usenet',state:'failed'}];assert.equal(replacementPolicy(jobs,'i').allowed,false);assert.equal(replacementPolicy(jobs,'other').allowed,true);assert.equal(replacementPolicy(jobs,'i',{autoRedownloadFailed:true,maximumFailedReplacements:1}).allowed,true);jobs.push({id:'replacement-failed',issueId:'i',protocol:'usenet',state:'failed'});assert.equal(replacementPolicy(jobs,'i',{autoRedownloadFailed:true,maximumFailedReplacements:1}).allowed,false);assert.deepEqual(replacementPolicy(jobs,'i').failedIds,['failed','replacement-failed']);assert.throws(()=>failedDownloadSettings({maximumFailedReplacements:11}),/Invalid/);
});
test('known failed NZBs are excluded while uncertain outcomes are left for reconciliation',async()=>{
 const release={guid:'failed-guid',title:'The MagPi - Issue 137, January 2024 [ENG / PDF]',size:40000000},failed={id:'nzb-'+createHash('sha256').update(release.guid).digest('hex'),issueId:'137',protocol:'usenet',state:'failed'};
 assert.equal(knownFailedRelease(release,'usenet',[failed]),true);assert.equal(knownFailedRelease(release,'usenet',[{...failed,state:'submitting'}]),false);
 const metadata={list:kind=>kind==='edition'?[{id:'en',document:{publicationId:'pilot-magpi',label:'English',language:'en'}}]:[{id:'137',document:{editionId:'en',number:'137',coverDate:'2024-01',coverLabel:'January 2024',status:'publisher-verified'}}]};
 const search=new SearchService({metadata,profiles:{list:()=>[{document:defaultProfile}]},jobs:{all:()=>[failed]},usenetClient:{search:async()=>[release,{...release,guid:'replacement-guid'}]}});const result=await search.search({query:'MagPi',protocol:'usenet'});assert.equal(result.items.filter(item=>item.eligible).length,1);assert.ok(result.items.find(item=>!item.eligible).reasons.includes('previous-download-failed'));assert.equal(failed.state,'failed');
});
