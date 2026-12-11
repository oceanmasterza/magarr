export class SearchStatistics{
 constructor(db){this.db=db;db.exec('CREATE TABLE IF NOT EXISTS search_statistics(source TEXT PRIMARY KEY,searches INTEGER NOT NULL,failures INTEGER NOT NULL,results INTEGER NOT NULL,duration_ms INTEGER NOT NULL,last_at TEXT NOT NULL)');}
 record({protocol,indexerId,success,count=0,durationMs=0}){
  const source=protocol==='usenet'?'usenet:newznab':Number.isSafeInteger(indexerId)&&indexerId>0?'torrent:'+indexerId:'torrent:default';
  const results=Number.isSafeInteger(count)&&count>=0?Math.min(count,100000):0,duration=Number.isFinite(durationMs)?Math.max(0,Math.min(3600000,Math.round(durationMs))):0;
  this.db.prepare('INSERT INTO search_statistics VALUES(?,1,?,?,?,?) ON CONFLICT(source) DO UPDATE SET searches=searches+1,failures=failures+excluded.failures,results=results+excluded.results,duration_ms=duration_ms+excluded.duration_ms,last_at=excluded.last_at').run(source,success?0:1,results,duration,new Date().toISOString());
 }
 list(){return this.db.prepare('SELECT source,searches,failures,results,ROUND(duration_ms * 1.0 / searches) AS averageDurationMs,last_at AS lastSearchAt FROM search_statistics ORDER BY source').all();}
}
