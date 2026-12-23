import {createHash} from 'node:crypto';
function identity(release,protocol){
 if(!['torrent','usenet'].includes(protocol)||typeof release?.title!=='string'||!release.title.trim()||release.title.length>2000||!Number.isSafeInteger(release.size)||release.size<=0)return null;
 return createHash('sha256').update(JSON.stringify([protocol,release.title.normalize('NFKC').trim().toLowerCase(),release.size])).digest('hex');
}
// A torrent is the same download whatever an indexer calls it or says it weighs: its infohash names it.
const hashIdentity=value=>typeof value==='string'&&/^[a-f0-9]{40}$/i.test(value)?createHash('sha256').update(JSON.stringify(['torrent-infohash',value.toLowerCase()])).digest('hex'):null;
export class Blocklist {
 constructor(db){this.db=db;db.exec('CREATE TABLE IF NOT EXISTS release_blocklist(id TEXT PRIMARY KEY,title TEXT NOT NULL,protocol TEXT NOT NULL,size INTEGER NOT NULL,note TEXT NOT NULL,created_at TEXT NOT NULL)');}
 list(){return this.db.prepare('SELECT * FROM release_blocklist ORDER BY created_at DESC').all();}
 has(release,protocol){const id=identity(release,protocol);return !!id&&!!this.db.prepare('SELECT 1 FROM release_blocklist WHERE id=?').get(id);}
 add(release,protocol,note){
  const id=identity(release,protocol);if(!id)throw Object.assign(Error('A release title, protocol and known size are required'),{status:400,code:'blocklist_identity_required'});
  if(typeof note!=='string'||!note.trim()||note.length>500)throw Object.assign(Error('A block reason is required'),{status:400,code:'blocklist_reason_required'});
  this.db.prepare('INSERT INTO release_blocklist VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET note=excluded.note').run(id,release.title,protocol,release.size,note.trim(),new Date().toISOString());return {id,blocked:true};
 }
 hasInfoHash(hash){const id=hashIdentity(hash);return !!id&&!!this.db.prepare('SELECT 1 FROM release_blocklist WHERE id=?').get(id);}
 addInfoHash(hash,title,note){
  const id=hashIdentity(hash);if(!id)throw Object.assign(Error('A torrent infohash is required'),{status:400,code:'blocklist_identity_required'});
  if(typeof note!=='string'||!note.trim()||note.length>500)throw Object.assign(Error('A block reason is required'),{status:400,code:'blocklist_reason_required'});
  this.db.prepare('INSERT INTO release_blocklist VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET note=excluded.note').run(id,String(title||hash).slice(0,2000),'torrent',0,note.trim(),new Date().toISOString());return {id,blocked:true};
 }
 remove(id){if(!/^[a-f0-9]{64}$/.test(id))throw Object.assign(Error('Invalid blocklist identity'),{status:400,code:'invalid_blocklist_identity'});this.db.prepare('DELETE FROM release_blocklist WHERE id=?').run(id);return {id,blocked:false};}
}
