const levels={debug:10,info:20,warn:30,error:40};
export function loggingSettings(input={}){const logLevel=input.logLevel??'info',logRetentionDays=input.logRetentionDays??7;if(typeof logLevel!=='string'||!Object.hasOwn(levels,logLevel))throw Error('Invalid log level');if(!Number.isInteger(logRetentionDays)||logRetentionDays<1||logRetentionDays>90)throw Error('Invalid log retention');return {logLevel,logRetentionDays};}
export class SystemLog{
 constructor(db,settings={},clock=Date.now){Object.assign(this,{db,clock,...loggingSettings(settings)});this.window=0;this.count=0;db.exec('CREATE TABLE IF NOT EXISTS system_logs(id INTEGER PRIMARY KEY AUTOINCREMENT,at INTEGER NOT NULL,level TEXT NOT NULL,event TEXT NOT NULL,status INTEGER,operation TEXT)');this.prune();}
 prune(){this.db.prepare('DELETE FROM system_logs WHERE at<? OR id<=(SELECT id FROM system_logs ORDER BY id DESC LIMIT 1 OFFSET 10000)').run(this.clock()-this.logRetentionDays*86400000);}
 record(level,event,{status=null,operation=null}={}){
  if(!Object.hasOwn(levels,level)||!['startup','shutdown','api-error','api-request'].includes(event)||status!==null&&(!Number.isInteger(status)||status<100||status>599)||operation!==null&&!['read','write','login','unknown'].includes(operation))throw Error('Invalid system log event');if(levels[level]<levels[this.logLevel])return;
  const window=Math.floor(this.clock()/60000);if(window!==this.window){this.window=window;this.count=0;}if(this.count++>=100)return;
  this.db.prepare('INSERT INTO system_logs(at,level,event,status,operation) VALUES(?,?,?,?,?)').run(this.clock(),level,event,status,operation);this.prune();
 }
 clear(){const deleted=Number(this.db.prepare('DELETE FROM system_logs').run().changes);return {deleted};}
 list(level=null){if(level!==null&&!Object.hasOwn(levels,level))throw Error('Invalid log level');const items=level?this.db.prepare('SELECT * FROM system_logs WHERE level=? ORDER BY id DESC LIMIT 500').all(level):this.db.prepare('SELECT * FROM system_logs ORDER BY id DESC LIMIT 500').all();return {items,logLevel:this.logLevel,retentionDays:this.logRetentionDays,maximumRows:10000,maximumEventsPerMinute:100};}
}
