import test from 'node:test';
import assert from 'node:assert/strict';
import {scoreBenchmark} from '../src/benchmark.mjs';
const item=(id,action,issueId)=>({id,release:{title:id},expected:{action,issueId},labelEvidence:'Independent source label'});
test('benchmark distinguishes wrong identity, missed matches and unlabelled cases',()=>{
 const cases=[item('correct','match','one'),item('wrong','match','two'),item('missed','match','three'),item('reject','reject'),{id:'unknown',release:{title:'unknown'},expected:null}];
 const report=scoreBenchmark(cases,r=>r.title==='correct'?{decision:'catalogue-matched',issueId:'one'}:r.title==='wrong'?{decision:'catalogue-matched',issueId:'other'}:{decision:'review'});
 assert.equal(report.precision,.5);assert.equal(report.coverage,1/3);assert.equal(report.falseMatches,1);assert.equal(report.unlabelled,1);assert.equal(report.complete,false);
});
test('empty denominators are unknown rather than perfect accuracy; labels need evidence',()=>{
 const report=scoreBenchmark([{id:'unlabelled',release:{title:'test'},expected:null}],()=>assert.fail('Unlabelled cases must not be scored'));
 assert.equal(report.precision,null);assert.equal(report.coverage,null);
 assert.throws(()=>scoreBenchmark([{...item('bad','match','x'),labelEvidence:''}],()=>({})),/label/);
});
test('rejected classifier output is scored against reject labels consistently',()=>{
 const report=scoreBenchmark([item('sibling','reject')],()=>({decision:'rejected'}));assert.equal(report.outcomeAccuracy,1);assert.deepEqual(report.outcomeMismatches,[]);
});
