import { DatabaseSync } from 'node:sqlite';
import {eventSnapshot} from './event-snapshot.mjs';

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
  }
  get(id) { const row=this.db.prepare('SELECT document FROM jobs WHERE id=?').get(id); return row?JSON.parse(row.document):null; }
  all() { return this.db.prepare('SELECT document FROM jobs ORDER BY updated_at').all().map(x=>JSON.parse(x.document)); }
  notifications(){return this.db.prepare('SELECT * FROM notifications ORDER BY id DESC LIMIT 200').all();}
  markNotificationRead(id){if(!Number.isSafeInteger(id)||id<1)throw new Error('Invalid notification ID');this.db.prepare('UPDATE notifications SET read_at=COALESCE(read_at,?) WHERE id=?').run(new Date().toISOString(),id);return {id,read:true};}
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
    try {const old=this.get(job.id);
      this.db.prepare('INSERT INTO jobs VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET document=excluded.document,updated_at=excluded.updated_at').run(job.id,JSON.stringify(job),at);
      if(event){const inserted=this.db.prepare('INSERT INTO events(job_id,at,event) VALUES(?,?,?)').run(job.id,at,event);this.db.prepare('INSERT INTO event_snapshots(event_id,document) VALUES(?,?)').run(inserted.lastInsertRowid,JSON.stringify(eventSnapshot(job)));}
      if(['downloading','imported','attention','failed','awaiting-review'].includes(job.state)&&old?.state!==job.state)this.db.prepare('INSERT INTO notifications(job_id,at,state,title) VALUES(?,?,?,?)').run(job.id,at,job.state,String(job.title||job.issueId||'Magazine job').slice(0,300));
      this.db.exec('COMMIT');
    }catch(error){this.db.exec('ROLLBACK');throw error;}
  }
  close(){this.db.close();}
}
