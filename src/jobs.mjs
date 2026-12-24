import { DatabaseSync } from 'node:sqlite';
import {eventSnapshot} from './event-snapshot.mjs';
import {RowCache,addIndexes,copyJson,parseDocument} from './row-cache.mjs';

export class JobStore {
  constructor(filename) {
    this.db = new DatabaseSync(filename);
    const version=this.db.prepare('PRAGMA user_version').get().user_version;
    if(version>3){this.db.close();throw new Error('Unsupported future jobs schema');}
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY,document TEXT NOT NULL,updated_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY,job_id TEXT NOT NULL,at TEXT NOT NULL,event TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS event_snapshots(event_id INTEGER PRIMARY KEY,document TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS notifications(id INTEGER PRIMARY KEY,job_id TEXT NOT NULL,at TEXT NOT NULL,state TEXT NOT NULL,title TEXT NOT NULL,read_at TEXT);
      PRAGMA user_version=3;`);
    addIndexes(this.db,'CREATE INDEX IF NOT EXISTS events_by_job ON events(job_id); CREATE INDEX IF NOT EXISTS events_by_time ON events(at)');
    this.lastSnapshot=this.db.prepare('SELECT s.document FROM events e JOIN event_snapshots s ON s.event_id=e.id WHERE e.job_id=? ORDER BY e.id DESC LIMIT 1');
    this.cache=new RowCache(this.db,{table:'jobs',key:'id',columns:'rowid AS position,id,document,updated_at',orderBy:'updated_at,rowid',
      sort:row=>({at:row.updated_at,position:row.position}),
      compare:(a,b)=>a.sort.at<b.sort.at?-1:a.sort.at>b.sort.at?1:a.sort.position-b.sort.position,
      decode:row=>parseDocument(row.document),damaged:row=>this.damagedJob(row.id)});
    this.putJob=this.db.prepare('INSERT INTO jobs VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET document=excluded.document,updated_at=excluded.updated_at');
    this.putEvent=this.db.prepare('INSERT INTO events(job_id,at,event) VALUES(?,?,?)');
    this.putSnapshot=this.db.prepare('INSERT INTO event_snapshots(event_id,document) VALUES(?,?)');
    this.putNotification=this.db.prepare('INSERT INTO notifications(job_id,at,state,title) VALUES(?,?,?,?)');
  }
  // A job whose stored JSON cannot be read is shown as needing attention instead of stopping every worker.
  // The issue comes from its last event, so that issue is not searched for and downloaded a second time.
  damagedJob(id){
    let last={};try{last=parseDocument(this.lastSnapshot.get(id).document);}catch{/* no readable event either */}
    return {id,issueId:last.issueId??null,title:last.title||'Damaged job record',protocol:last.protocol||'unknown',state:'attention',workerError:'job-record-damaged'};
  }
  // Callers change the jobs they are given before saving them, so each call returns its own copies.
  get(id) { const entry=this.cache.find(id); return entry?copyJson(entry.value):null; }
  all() { return this.cache.entries().map(entry=>copyJson(entry.value)); }
  notifications(){return this.db.prepare('SELECT * FROM notifications ORDER BY id DESC LIMIT 200').all();}
  markNotificationRead(id){if(!Number.isSafeInteger(id)||id<1)throw new Error('Invalid notification ID');if(!this.db.prepare('UPDATE notifications SET read_at=COALESCE(read_at,?) WHERE id=?').run(new Date().toISOString(),id).changes)throw Object.assign(new Error('Unknown notification'),{status:404,code:'notification_not_found'});return {id,read:true};}
  history(id,after=0) {
    if(!Number.isSafeInteger(after)||after<0)throw new Error('Invalid event cursor');
    return this.db.prepare('SELECT id,job_id,at,event FROM events WHERE job_id=? AND id>? ORDER BY id LIMIT 200').all(id,after);
  }
  retry(id) {
    const job=this.get(id);
    if(job?.state==='failed'&&job.protocol==='usenet'&&typeof job.clientId==='string'&&job.clientId){job.state='attention';job.resumeState='downloading';}
    if(!job||!['torrent','usenet'].includes(job.protocol)||job.state!=='attention'||!['submitting','downloading','importing'].includes(job.resumeState))throw new Error('Invalid job recovery state');
    job.state=job.resumeState;job.attempts=0;job.nextAttemptAt=0;delete job.workerError;delete job.resumeState;
    this.save(job,'User requested reconciliation retry; no resubmission, removal or source cleanup');
    return {id:job.id,state:job.state};
  }
  save(job,event) {
    const at=new Date().toISOString();this.db.exec('BEGIN IMMEDIATE');
    try {const old=this.cache.find(job.id);
      if(old?.damaged)throw Object.assign(new Error('Job record is damaged'),{status:409,code:'job_record_damaged'});
      this.putJob.run(job.id,JSON.stringify(job),at);
      if(event){const inserted=this.putEvent.run(job.id,at,event);this.putSnapshot.run(inserted.lastInsertRowid,JSON.stringify(eventSnapshot(job)));}
      if(['downloading','imported','attention','failed','awaiting-review'].includes(job.state)&&old?.value.state!==job.state)this.putNotification.run(job.id,at,job.state,String(job.title||job.issueId||'Magazine job').slice(0,300));
      this.db.exec('COMMIT');
      // Told once per finished import, after it is saved (library-files.mjs applies the Media Management options).
      if(job.state==='imported'&&old?.value.state!=='imported'&&this.onImported)try{this.onImported(copyJson(job));}catch{/* the import itself is complete */}
    }catch(error){this.db.exec('ROLLBACK');throw error;}
  }
  close(){this.db.close();}
}
