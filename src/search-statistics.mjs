export class SearchStatistics{
 constructor(db){this.db=db;db.exec('CREATE TABLE IF NOT EXISTS search_statistics(source TEXT PRIMARY KEY,searches INTEGER NOT NULL,failures INTEGER NOT NULL,results INTEGER NOT NULL,duration_ms INTEGER NOT NULL,last_at TEXT NOT NULL)');
  // The indexer's name was added later: a table of an older build gets the column.
  if(!db.prepare('PRAGMA table_info(search_statistics)').all().some(column=>column.name==='name'))db.exec('ALTER TABLE search_statistics ADD COLUMN name TEXT');
 }
 // One row for each indexer, and one for a search of several at once ("torrent:default"). name is the indexer's name as shown in Settings.
 record({protocol,indexerId,name,success,count=0,durationMs=0}){
  const numbered=Number.isSafeInteger(indexerId)&&indexerId>0,source=protocol==='usenet'?(numbered?'usenet:'+indexerId:'usenet:newznab'):numbered?'torrent:'+indexerId:'torrent:default';
  const results=Number.isSafeInteger(count)&&count>=0?Math.min(count,100000):0,duration=Number.isFinite(durationMs)?Math.max(0,Math.min(3600000,Math.round(durationMs))):0;
  const label=typeof name==='string'&&name.trim()&&name.length<=120&&!/[\x00-\x1f\x7f]|:\/\//.test(name)?name.trim():null;
  this.db.prepare('INSERT INTO search_statistics(source,searches,failures,results,duration_ms,last_at,name) VALUES(?,1,?,?,?,?,?) ON CONFLICT(source) DO UPDATE SET searches=searches+1,failures=failures+excluded.failures,results=results+excluded.results,duration_ms=duration_ms+excluded.duration_ms,last_at=excluded.last_at,name=COALESCE(excluded.name,name)').run(source,success?0:1,results,duration,new Date().toISOString(),label);
 }
 list(){return this.db.prepare('SELECT source,name,searches,failures,results,ROUND(duration_ms * 1.0 / searches) AS averageDurationMs,last_at AS lastSearchAt FROM search_statistics ORDER BY source').all();}
}
