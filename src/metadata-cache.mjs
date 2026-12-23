import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {mkdirSync,lstatSync,renameSync} from 'node:fs';
import path from 'node:path';
const fail=(status,code)=>Object.assign(Error(code),{status,code});
const hash=value=>createHash('sha256').update(String(value)).digest('hex');
const defaults={ttlHours:24,negativeTtlMinutes:15,quotaCooldownMinutes:5};
export const remoteMetadataTtlHours=24*30;
const maximumBytes=256*1024*1024;
const databaseError=error=>error?.code==='ERR_SQLITE_ERROR',damaged=error=>databaseError(error)&&[11,26].includes(error.errcode&0xff);
export class MetadataCache{
 constructor({filename=':memory:',clock=Date.now,log=console.error,maxBytes=maximumBytes}={}){Object.assign(this,{clock,filename,log,maxBytes});this.nextPrune=0;this.pending=new Map();if(filename!==':memory:'){for(const target of [path.dirname(filename),filename])try{if(lstatSync(target).isSymbolicLink())throw fail(400,'linked_metadata_cache');}catch(error){if(error.code!=='ENOENT')throw error;}mkdirSync(path.dirname(filename),{recursive:true});}
  try{this.open();}catch(error){this.replace(error);}
 }
 open(){this.db=new DatabaseSync(this.filename);this.db.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; CREATE TABLE IF NOT EXISTS metadata_entries (provider TEXT NOT NULL,id TEXT NOT NULL,payload TEXT NOT NULL,fetched INTEGER NOT NULL,expires INTEGER,permanent INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(provider,id)); CREATE TABLE IF NOT EXISTS metadata_cooldowns (provider TEXT PRIMARY KEY,until_ms INTEGER NOT NULL); CREATE TABLE IF NOT EXISTS metadata_config (id INTEGER PRIMARY KEY CHECK(id=1),revision INTEGER NOT NULL,settings TEXT NOT NULL); CREATE TABLE IF NOT EXISTS metadata_counters (name TEXT PRIMARY KEY,value INTEGER NOT NULL); CREATE INDEX IF NOT EXISTS metadata_entries_expiry ON metadata_entries(permanent,expires);');this.db.prepare('INSERT OR IGNORE INTO metadata_config VALUES(1,0,?)').run(JSON.stringify(defaults));}
 // Everything here can be fetched again, so a damaged cache is set aside and a new one started.
 replace(error){
  if(!damaged(error)||this.filename===':memory:')throw error;try{this.db.close();}catch{}
  const suffix='.damaged-'+Date.now();for(const part of ['','-wal','-shm'])try{renameSync(this.filename+part,this.filename+suffix+part);}catch(missing){if(missing.code!=='ENOENT')throw missing;}
  this.log(path.basename(this.filename)+' was damaged. It was kept as '+path.basename(this.filename)+suffix+' and a new cache was started.');this.open();
 }
 // A full, locked or damaged cache makes a lookup slower. It must not make it fail.
 tolerate(work){try{return work();}catch(error){if(!databaseError(error))throw error;if(damaged(error))try{this.replace(error);}catch{}return undefined;}}
 prune(){
  if(this.clock()<this.nextPrune&&this.nextPrune-this.clock()<=60000)return;this.nextPrune=this.clock()+60000;
  this.db.prepare('DELETE FROM metadata_entries WHERE permanent=0 AND expires<=?').run(this.clock());
  const pragma=name=>this.db.prepare('PRAGMA '+name).get()[name],size=pragma('page_size'),used=()=>(pragma('page_count')-pragma('freelist_count'))*size;
  if(used()>this.maxBytes){const oldest=this.db.prepare('DELETE FROM metadata_entries WHERE rowid IN (SELECT rowid FROM metadata_entries WHERE permanent=0 ORDER BY expires LIMIT 50)');while(used()>this.maxBytes*.75&&oldest.run().changes);}
 }
 config(){const row=this.db.prepare('SELECT * FROM metadata_config WHERE id=1').get();return {revision:row.revision,settings:{...defaults,...JSON.parse(row.settings)}};}
 count(name){this.tolerate(()=>this.db.prepare('INSERT INTO metadata_counters VALUES(?,1) ON CONFLICT(name) DO UPDATE SET value=value+1').run(name));}
 status(){return {...this.config(),entries:this.db.prepare('SELECT count(*) AS n FROM metadata_entries').get().n,counters:Object.fromEntries(this.db.prepare('SELECT name,value FROM metadata_counters').all().map(row=>[row.name,row.value])),cooldowns:this.db.prepare('SELECT provider,until_ms FROM metadata_cooldowns WHERE until_ms>?').all(this.clock()).map(row=>({provider:row.provider.split(':')[0],until:new Date(row.until_ms).toISOString()})),activeRequests:this.pending.size};}
 save({expectedRevision,settings}={}){const config=this.config(),ranges={ttlHours:[1,8760],negativeTtlMinutes:[1,1440],quotaCooldownMinutes:[1,1440]};if(expectedRevision!==config.revision)throw fail(409,'revision_conflict');if(!settings||typeof settings!=='object'||Array.isArray(settings)||Object.entries(settings).some(([key,value])=>!ranges[key]||!Number.isFinite(value)||value<ranges[key][0]||value>ranges[key][1]))throw fail(400,'invalid_metadata_cache_settings');const changed=this.db.prepare('UPDATE metadata_config SET revision=revision+1,settings=? WHERE id=1 AND revision=?').run(JSON.stringify({...config.settings,...settings}),expectedRevision);if(!changed.changes)throw fail(409,'revision_conflict');return this.status();}
 identity(provider,key){if(typeof provider!=='string'||!/^[-a-z0-9:]{1,120}$/i.test(provider)||typeof key!=='string'||key.length>2000)throw fail(400,'invalid_metadata_cache_identity');return {provider,id:hash(key)};}
 get(provider,key){const id=this.identity(provider,key);const row=this.tolerate(()=>this.db.prepare('SELECT payload,expires,permanent FROM metadata_entries WHERE provider=? AND id=?').get(id.provider,id.id));if(!row||!row.permanent&&row.expires<=this.clock())return undefined;return JSON.parse(row.payload);}
 put(provider,key,value,{ttlHours,permanent=false,force=false}={}){if(permanent&&!force&&this.get(provider,key)!==undefined)return;const id=this.identity(provider,key),payload=JSON.stringify(value);if(typeof payload!=='string'||Buffer.byteLength(payload)>8*1024*1024)throw fail(502,'metadata_cache_payload_too_large');const settings=this.config().settings,negative=(Array.isArray(value?.items)&&value.items.length===0)||(Array.isArray(value?.issues)&&value.issues.length===0);const ttl=negative?settings.negativeTtlMinutes*60000:(ttlHours??settings.ttlHours)*3600000;if(!Number.isFinite(ttl)||ttl<=0||ttl>8760*3600000)throw fail(400,'invalid_metadata_cache_ttl');this.tolerate(()=>{this.db.prepare('INSERT INTO metadata_entries VALUES(?,?,?,?,?,?) ON CONFLICT(provider,id) DO UPDATE SET payload=excluded.payload,fetched=excluded.fetched,expires=excluded.expires,permanent=excluded.permanent').run(id.provider,id.id,payload,this.clock(),this.clock()+ttl,permanent&&!negative?1:0);this.prune();});this.count('writes');}
 async wrap(provider,key,loader,{ttlHours,force=false,permanent=false}={}){const identity=this.identity(provider,key),flight=provider+':'+identity.id;if(!force){const cached=this.get(provider,key);if(cached!==undefined){this.count('hits');return cached;}}if(this.pending.has(flight)){this.count('coalesced');return structuredClone(await this.pending.get(flight));}const cooldown=this.tolerate(()=>this.db.prepare('SELECT until_ms FROM metadata_cooldowns WHERE provider=?').get(provider));if(cooldown?.until_ms>this.clock()){this.count('cooldownBlocks');throw fail(429,'metadata_provider_cooldown');}this.count('misses');const pending=(async()=>{try{const value=await Promise.resolve().then(loader);if(!value?.partialFailure)this.put(provider,key,value,{ttlHours,permanent,force});return value;}catch(error){this.count('errors');if(error.status===429&&error.quota!==false){this.tolerate(()=>this.db.prepare('INSERT INTO metadata_cooldowns VALUES(?,?) ON CONFLICT(provider) DO UPDATE SET until_ms=excluded.until_ms').run(provider,this.clock()+this.config().settings.quotaCooldownMinutes*60000));}throw error;}finally{this.pending.delete(flight);}})();this.pending.set(flight,pending);return structuredClone(await pending);}
 close(){if(this.pending.size)throw fail(409,'metadata_cache_busy');this.db.close();}
}


