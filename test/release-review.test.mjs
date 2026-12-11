import test from 'node:test';
import assert from 'node:assert/strict';
import {confirmReview,validateCandidate} from '../src/release-review.mjs';
import {defaultProfile} from '../src/quality.mjs';
import {SearchService} from '../src/search.mjs';
import {SabAcquisition} from '../src/sab-acquisition.mjs';
import {parseRelease,parseCoverDate} from '../src/matcher.mjs';
const issue={id:'137',publicationId:'pilot-magpi',edition:'English',language:'en',number:'137',coverDate:'2024-01',status:'publisher-verified'};
const candidate={protocol:'usenet',release:{title:'The.MagPi-Issue.137.[Jan.2024].TruePDF',size:40000000},profileId:defaultProfile.id,eligible:false,expiresAt:1000};
const input={issueId:'137',confirmed:true,note:'Publisher listing and release description confirm English issue 137.'};

test('dotted issue numbers and abbreviated cover months cannot bypass conflicting-identity review',()=>{
 const parsed=parseRelease(candidate.release);assert.equal(parsed.number,'137');assert.equal(parsed.date.value,'2024-01');assert.equal(parsed.language,null);
 for(const title of ['The.MagPi-Issue.138.[Jan.2024].TruePDF','The.MagPi-Issue.137.[Feb.2024].TruePDF','The_MagPi_Issue_138_Jan_2024_TruePDF'])assert.throws(()=>confirmReview({...candidate,release:{...candidate.release,title}},[issue],defaultProfile,input,0),/conflicting/);
 assert.equal(parseCoverDate('Jan-Feb.2024').precision,'range');assert.equal(parseCoverDate('30.Feb.2024').precision,'invalid');
});
test('explicit confirmation fills missing evidence without changing the raw release or automatic matcher',()=>{
 const reviewed=confirmReview(candidate,[issue],defaultProfile,input,0);
 assert.equal(candidate.eligible,false);assert.equal(reviewed.release,candidate.release);assert.equal(reviewed.review.payloadVerified,false);
 assert.equal(validateCandidate(reviewed,[issue],defaultProfile).issueId,'137');
 assert.equal(validateCandidate(candidate,[issue],defaultProfile).decision,'review');
 assert.throws(()=>validateCandidate(reviewed,[{...issue,coverLabel:'Edited label'}],defaultProfile),/catalogue changed/);
});
test('review cannot bypass explicit conflicts, unsupported releases, quality or confirmation',()=>{
 for(const title of ['The MagPi Issue 138 PDF','The MagPi Issue 137 February 2024 PDF','The MagPi Issue 137 [FRE / PDF]','The MagPi UK Issue 137 PDF','The MagPi Issue 137 [VIP] PDF','The MagPi collection PDF','National Geographic Kids Issue 137 PDF'])assert.throws(()=>confirmReview({...candidate,release:{...candidate.release,title}},[issue],defaultProfile,input,0),/Invalid review/);
 assert.throws(()=>confirmReview(candidate,[issue],defaultProfile,{...input,confirmed:false},0),/confirmation/);
 assert.throws(()=>confirmReview(candidate,[issue],{...defaultProfile,maxBytes:2000000},input,0),/quality/);
 assert.throws(()=>confirmReview(candidate,[{...issue,status:'unverified'}],defaultProfile,input,0),/verified regular/);
});
test('reviewed Usenet submission reuses existing import and stale reviews expire without fetching',async()=>{
 const metadata={list:kind=>kind==='edition'?[{id:'en',document:{publicationId:issue.publicationId,label:issue.edition,language:issue.language}}]:[{id:issue.id,document:{...issue,editionId:'en'}}]};
 let now=0;const search=new SearchService({metadata,profiles:{list:()=>[{document:defaultProfile}]},client:{},clock:()=>now});
 search.results.set('result',candidate);const result=search.review({resultId:'result',...input});assert.equal(result.eligible,true);assert.equal(result.release,undefined);
 const service=new SabAcquisition({search,jobs:{all:()=>[{id:'existing',issueId:'137',state:'imported'}]},client:{getNzb:()=>assert.fail('must not fetch')},sab:{},root:'.'});
 assert.equal((await service.submit('result')).existing,true);
 now=1001;assert.throws(()=>search.review({resultId:'result',...input}),/expired/);await assert.rejects(service.submit('result'),/expired/);
});
