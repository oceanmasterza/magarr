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
test('each indexer is listed with its name, a Usenet indexer has its own row, and a table of an older build is kept',()=>{
 const db=new DatabaseSync(':memory:');try{
  // The table as an older build made it, with one row.
  db.exec('CREATE TABLE search_statistics(source TEXT PRIMARY KEY,searches INTEGER NOT NULL,failures INTEGER NOT NULL,results INTEGER NOT NULL,duration_ms INTEGER NOT NULL,last_at TEXT NOT NULL)');
  db.prepare('INSERT INTO search_statistics VALUES(?,?,?,?,?,?)').run('torrent:31',20,2,0,84600,'2026-12-01T00:00:00.000Z');
  const stats=new SearchStatistics(db);
  assert.deepEqual(stats.list().map(row=>[row.source,row.name,row.searches,row.failures,row.averageDurationMs]),[['torrent:31',null,20,2,4230]]);
  stats.record({protocol:'torrent',indexerId:31,name:'Fixture Tracker',success:true,count:4,durationMs:1400});
  stats.record({protocol:'torrent',indexerId:31,success:false,durationMs:10000});
  stats.record({protocol:'usenet',indexerId:5,name:'Fixture Usenet',success:true,count:1,durationMs:300});
  stats.record({protocol:'usenet',success:true,count:2,durationMs:100});
  stats.record({protocol:'torrent',indexerId:9,name:'http://private.invalid/key',success:true});
  const rows=Object.fromEntries(new SearchStatistics(db).list().map(row=>[row.source,row]));
  // A record without a name keeps the name already known.
  assert.deepEqual([rows['torrent:31'].name,rows['torrent:31'].searches,rows['torrent:31'].failures,rows['torrent:31'].results],['Fixture Tracker',22,3,4]);
  assert.deepEqual([rows['usenet:5'].name,rows['usenet:5'].searches],['Fixture Usenet',1]);assert.equal(rows['usenet:newznab'].searches,1);
  assert.equal(rows['torrent:9'].name,null);
 }finally{db.close();}
});
