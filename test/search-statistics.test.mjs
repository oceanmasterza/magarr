import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {SearchStatistics} from '../src/search-statistics.mjs';
test('indexer statistics aggregate results and failures without retaining sensitive search data',()=>{
 const db=new DatabaseSync(':memory:');try{
  const stats=new SearchStatistics(db);
  stats.record({protocol:'torrent',indexerId:7,success:true,count:12,durationMs:200,query:'private query',apiKey:'secret'});
  stats.record({protocol:'torrent',indexerId:7,success:false,durationMs:400});
  stats.record({protocol:'usenet',success:true,count:3,durationMs:100});
  const result=stats.list(),tracker=result.find(x=>x.source==='torrent:7');assert.equal(tracker.searches,2);assert.equal(tracker.failures,1);assert.equal(tracker.results,12);assert.equal(tracker.averageDurationMs,300);assert.equal(/private query|secret/.test(JSON.stringify(result)),false);
  assert.equal(new SearchStatistics(db).list().length,2);
 }finally{db.close();}
});
