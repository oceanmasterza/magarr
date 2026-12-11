import test from 'node:test';
import assert from 'node:assert/strict';
import {planAcquisition} from '../src/upgrade-plan.mjs';
import {defaultProfile} from '../src/quality.mjs';
const old={id:'original',issueId:'137',state:'imported',title:'MagPi PDF',import:{sha256:'verified-hash',size:40000000}};
const release={title:'MagPi TruePDF retail',size:40000000};
test('upgrade planning enforces opt-in, cutoff and improvement while retaining every acquisition',()=>{
 const jobs=[structuredClone(old)],before=JSON.stringify(jobs);
 assert.equal(planAcquisition(jobs,'137',release,defaultProfile).existing.id,'original');
 const plan=planAcquisition(jobs,'137',release,defaultProfile,{upgrade:true});assert.equal(plan.upgrade.candidateScore,20);assert.equal(plan.upgrade.payloadQualityVerified,false);assert.equal(plan.upgrade.torrentAction,'retain');assert.equal(JSON.stringify(jobs),before);
 assert.equal(planAcquisition(jobs,'137',release,{...defaultProfile,upgradeCutoff:0},{upgrade:true}).reason,'cutoff-met');
 assert.equal(planAcquisition(jobs,'137',{...release,title:'MagPi PDF'},defaultProfile,{upgrade:true}).reason,'not-an-improvement');
 assert.equal(planAcquisition([...jobs,{id:'pending',issueId:'137',state:'attention'}],'137',release,defaultProfile,{upgrade:true}).existing.id,'pending');
 assert.equal(planAcquisition([{...old,import:null}],'137',release,defaultProfile,{upgrade:true}).reason,'existing-import-unverified');
});
test('missing baseline claims and candidate quality failures cannot be treated as an upgrade',()=>{
 for(const title of [undefined,'','MagPi'])assert.equal(planAcquisition([{...old,title}],'137',release,defaultProfile,{upgrade:true}).reason,'existing-quality-unresolved');
 for(const candidate of [{...release,size:null},{...release,size:1},{...release,title:'MagPi PDF EPUB retail'}])assert.equal(planAcquisition([old],'137',candidate,defaultProfile,{upgrade:true}).reason,'candidate-quality-unresolved');
});
