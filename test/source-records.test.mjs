import test from 'node:test';
import assert from 'node:assert/strict';
import {pruneSources,sourceRecordLimit} from '../src/source-records.mjs';

const store=states=>({get:id=>id in states?{id,state:states[id]}:null});

test('the saved link of a download is dropped when the download is finished or gone, and kept while it can still run',()=>{
 const sources={a:'https://a',b:'https://b',c:'https://c',d:'https://d',e:'https://e',f:'https://f',g:'https://g'};
 const kept=pruneSources(sources,store({a:'queued',b:'downloading',c:'failed',d:'cancelled',e:'awaiting-review',f:'imported'}),{keep:'new'});
 assert.deepEqual(kept,{a:'https://a',b:'https://b',c:'https://c',d:'https://d'},'e and f are finished, g has no download any more');
 // The download being queued right now has no job yet and keeps its record.
 assert.deepEqual(pruneSources({...sources,new:{request:'x'}},store({}),{keep:'new'}),{new:{request:'x'}});
 assert.deepEqual(pruneSources(null,store({})),{});
});

test('the file cannot grow without limit: over the limit the oldest failed downloads lose their record, a waiting one never does',()=>{
 const sources={},states={};for(let n=0;n<sourceRecordLimit+50;n++){sources['old-'+n]=n;states['old-'+n]='failed';}for(let n=0;n<20;n++){sources['live-'+n]=n;states['live-'+n]='queued';}
 const kept=pruneSources(sources,store(states));
 assert.equal(Object.keys(kept).length,sourceRecordLimit);for(let n=0;n<20;n++)assert.ok('live-'+n in kept);
 assert.equal('old-0' in kept,false);assert.equal('old-69' in kept,false);assert.equal('old-70' in kept,true);assert.equal('old-'+(sourceRecordLimit+49) in kept,true);
 // Ten thousand queued and finished downloads later the file still holds only what can run.
 let file={};const jobs={};for(let n=0;n<10000;n++){const id='job-'+n;file[id]='https://example.invalid/'+n;file=pruneSources(file,store(jobs),{keep:id});jobs[id]=n%10===0?'failed':'imported';}
 assert.ok(Object.keys(file).length<=sourceRecordLimit+1,'kept '+Object.keys(file).length);
});
