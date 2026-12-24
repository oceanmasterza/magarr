import {DatabaseSync} from 'node:sqlite';
import {createHash,randomBytes} from 'node:crypto';
export const sessionLifetimeMs=30*24*60*60*1000;
const digest=value=>createHash('sha256').update(value).digest('hex');
export class SessionStore{
 constructor(filename,{clock=Date.now}={}){
  this.clock=clock;this.db=new DatabaseSync(filename);
  try{
  if(this.db.prepare('PRAGMA user_version').get().user_version>1)throw new Error('Unsupported session schema');
  // Keep credential-state in one ACL-protected DB, without persistent WAL sidecars.
  this.db.exec(`PRAGMA journal_mode=DELETE; PRAGMA busy_timeout=5000;
   CREATE TABLE IF NOT EXISTS session_key(id INTEGER PRIMARY KEY CHECK(id=1),token_hash TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS browser_sessions(session_hash TEXT PRIMARY KEY,created_at INTEGER NOT NULL,expires_at INTEGER NOT NULL);
   PRAGMA user_version=1;`);
  }catch(error){try{this.db.close();}catch{/* already closed */}throw error;}
 }
 bindToken(token){
  if(typeof token!=='string'||token.length<32)throw new Error('Strong API token required');
  const hash=digest(token),row=this.db.prepare('SELECT token_hash FROM session_key WHERE id=1').get();
  if(row?.token_hash===hash)return;
  this.db.exec('BEGIN IMMEDIATE');try{this.db.exec('DELETE FROM browser_sessions');this.db.prepare('INSERT INTO session_key VALUES(1,?) ON CONFLICT(id) DO UPDATE SET token_hash=excluded.token_hash').run(hash);this.db.exec('COMMIT');}catch(error){this.db.exec('ROLLBACK');throw error;}
 }
 create(token){this.bindToken(token);const now=this.clock(),value=randomBytes(32).toString('base64url'),expiresAt=now+sessionLifetimeMs;this.db.prepare('DELETE FROM browser_sessions WHERE expires_at<=?').run(now);this.db.prepare('INSERT INTO browser_sessions VALUES(?,?,?)').run(digest(value),now,expiresAt);return {value,expiresAt};}
 validate(value,token){
  this.bindToken(token);if(typeof value!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(value))return null;
  const row=this.db.prepare('SELECT expires_at FROM browser_sessions WHERE session_hash=?').get(digest(value));if(!row)return null;
  if(row.expires_at<=this.clock()){this.revoke(value);return null;}return {expiresAt:row.expires_at};
 }
 revoke(value){if(typeof value==='string')this.db.prepare('DELETE FROM browser_sessions WHERE session_hash=?').run(digest(value));}
 revokeAll(){this.db.exec('DELETE FROM browser_sessions');}
 close(){this.db.close();}
}
export function sessionCookieName(port){return 'magarr_session_'+port;}
export function readSessionCookie(header,port){
 const name=sessionCookieName(port),matches=String(header||'').split(';').map(part=>part.trim()).filter(part=>part.startsWith(name+'='));
 return matches.length===1?matches[0].slice(name.length+1):null;
}
export function sessionCookie(port,value,expiresAt,secure=false,urlBase=''){return `${sessionCookieName(port)}=${value}; Path=${urlBase}/api/v1; HttpOnly; SameSite=Strict; Max-Age=${sessionLifetimeMs/1000}; Expires=${new Date(expiresAt).toUTCString()}${secure?'; Secure':''}`;}
export function clearSessionCookie(port,urlBase=''){return `${sessionCookieName(port)}=; Path=${urlBase}/api/v1; HttpOnly; SameSite=Strict; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT`;}
