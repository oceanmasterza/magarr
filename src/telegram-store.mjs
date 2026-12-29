import {DatabaseSync} from 'node:sqlite';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {TextIndex,indexText} from './text-index.mjs';
export const telegramTypes=['document','photo','video','audio','voice','animation','sticker','video_note'];
const fail=code=>Object.assign(new Error(code),{status:400,code});
const words=value=>/^[\x00-\x7f]*$/.test(value??'')?String(value??'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim():String(value??'').normalize('NFKD').toLowerCase().replace(/\p{M}/gu,'').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
// A filename matches when it contains the text as typed, or the same whole words in order whatever
// separates them: "New Scientist" finds New.Scientist, New_Scientist and new-scientist.
export function telegramNameMatches(name,query){
 const text=String(name??'').toLowerCase(),typed=String(query??'').trim().toLowerCase();
 if(!typed)return true;
 if(text.includes(typed))return true;
 const wanted=words(typed);
 return !!wanted&&(' '+words(text)+' ').includes(' '+wanted+' ');
}
// The same rule as telegramNameMatches, as a search over the indexed lines: 0 holds the lowercase name and 1 its words.
function nameSearch(query){
 const typed=indexText(String(query).trim().toLowerCase()),wanted=words(typed);
 if(!typed)return null;
 // Every name that contains the typed text also contains its words, so one pass over the words finds both kinds.
 return wanted?{column:1,needle:wanted,accept:line=>line(1).includes(' '+wanted+' ')||line(0).includes(typed)}:{column:0,needle:typed};
}
const newestFirst=(a,b)=>b.message-a.message||a.row-b.row;
export class TelegramStore{
 constructor(filename,{defaultRoot,forbiddenRoots=[],magazinesOnly=false}={}){
  this.magazinesOnly=magazinesOnly;
  this.defaultRoot=defaultRoot;this.forbiddenRoots=forbiddenRoots;this.db=new DatabaseSync(filename);

  if(this.db.prepare('PRAGMA user_version').get().user_version>2){this.db.close();throw new Error('Unsupported Telegram schema');}
  this.db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA busy_timeout=5000; BEGIN IMMEDIATE;');
  try{this.db.exec(`
   CREATE TABLE IF NOT EXISTS telegram_settings(id INTEGER PRIMARY KEY CHECK(id=1),document TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS telegram_channels(id TEXT PRIMARY KEY,document TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS telegram_media(id TEXT PRIMARY KEY,channel_id TEXT NOT NULL,message_id INTEGER NOT NULL,document TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS telegram_jobs(id TEXT PRIMARY KEY,document TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS telegram_search_groups(id TEXT PRIMARY KEY,document TEXT NOT NULL);
   PRAGMA user_version=2; COMMIT;`);}catch(error){this.db.exec('ROLLBACK');this.db.close();throw error;}
  if(!this.db.prepare('SELECT id FROM telegram_settings WHERE id=1').get())this.saveSettings({enabled:false,downloadRoot:defaultRoot,pollMinutes:5,maxFileMiB:2048});
  // An interrupted transfer is safe to retry; its previous partial is retained.
  for(const row of this.db.prepare("SELECT document FROM telegram_jobs WHERE json_extract(document,'$.state')='downloading'").all()){const job=JSON.parse(row.document);this.saveJob({...job,state:'paused',error:'interrupted',updatedAt:new Date().toISOString()});}
 }
 settings(){return JSON.parse(this.db.prepare('SELECT document FROM telegram_settings WHERE id=1').get().document);}
 saveSettings(value){
  if(Object.keys(value).some(k=>!['enabled','downloadRoot','pollMinutes','maxFileMiB'].includes(k))||typeof value.enabled!=='boolean'||typeof value.downloadRoot!=='string'||!path.isAbsolute(value.downloadRoot)||path.parse(value.downloadRoot).root===path.resolve(value.downloadRoot)||!Number.isInteger(value.pollMinutes)||value.pollMinutes<1||value.pollMinutes>1440||!Number.isInteger(value.maxFileMiB)||value.maxFileMiB<1||value.maxFileMiB>4096)throw fail('telegram_invalid_settings');
  const inside=(a,b)=>{const rel=path.relative(path.resolve(a),path.resolve(b));return !rel||rel!=='..'&&!rel.startsWith('..'+path.sep)&&!path.isAbsolute(rel);};
  if(this.forbiddenRoots.some(root=>inside(root,value.downloadRoot)||inside(value.downloadRoot,root)))throw fail('telegram_root_overlap');
  const settings={...value,downloadRoot:path.resolve(value.downloadRoot)};this.db.prepare('INSERT INTO telegram_settings VALUES(1,?) ON CONFLICT(id) DO UPDATE SET document=excluded.document').run(JSON.stringify(settings));return settings;
 }
 channels(){return this.db.prepare('SELECT document FROM telegram_channels ORDER BY id').all().map(r=>JSON.parse(r.document)).filter(c=>!this.magazinesOnly||c.magazineApproved===true);}
 channel(id){const row=this.db.prepare('SELECT document FROM telegram_channels WHERE id=?').get(String(id));const c=row?JSON.parse(row.document):null;return !this.magazinesOnly||c?.magazineApproved===true?c:null;}
 saveChannel(channel){this.db.prepare('INSERT INTO telegram_channels VALUES(?,?) ON CONFLICT(id) DO UPDATE SET document=excluded.document').run(channel.id,JSON.stringify(channel));return channel;}
 configureChannel(id,input){
  const old=this.channel(id);if(!old)throw fail('telegram_unknown_channel');
  if(Object.keys(input).some(k=>!['autoDownload','types','nameFilter','historyScanning'].includes(k))||typeof input.autoDownload!=='boolean'||typeof input.historyScanning!=='boolean'||!Array.isArray(input.types)||input.types.some(t=>!telegramTypes.includes(t))||typeof input.nameFilter!=='string'||input.nameFilter.length>200)throw fail('telegram_invalid_channel_settings');
  // A channel stopped after repeated failures had its automatic work switched off; switching it back on is a fresh start.
  const revived=old.status==='attention'&&(input.autoDownload||input.historyScanning)?{status:'ready',failures:0,nextRetryAt:0,error:null}:{};
  return this.saveChannel({...old,...input,...revived,types:[...new Set(input.types)],nameFilter:input.nameFilter.trim()});
 }
 upsertMedia(channelId,item){
  if(!Number.isSafeInteger(item.messageId)||item.messageId<1||!telegramTypes.includes(item.type)||typeof item.name!=='string'||item.name.length>1000||!Number.isSafeInteger(item.size)||item.size<0)throw fail('telegram_invalid_media');
  const id=String(channelId)+':'+item.messageId,record={...item,id,channelId:String(channelId)};
  this.db.prepare('INSERT INTO telegram_media VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET document=excluded.document').run(id,String(channelId),item.messageId,JSON.stringify(record));return record;
 }
 // One commit for a page of messages. Committing each file separately waits for the disk a hundred times per page.
 upsertMediaPage(channelId,items){if(this.db.isTransaction)return items.map(item=>this.upsertMedia(channelId,item));this.db.exec('BEGIN IMMEDIATE');try{return items.map(item=>this.upsertMedia(channelId,item));}finally{if(this.db.isTransaction)this.db.exec('COMMIT');}}
 media(id){const row=this.db.prepare('SELECT document FROM telegram_media WHERE id=?').get(id);return row?JSON.parse(row.document):null;}
 searchGroups(){return this.db.prepare("SELECT document FROM telegram_search_groups ORDER BY lower(json_extract(document,'$.name')),id").all().map(row=>JSON.parse(row.document));}
 searchGroup(id){const row=this.db.prepare('SELECT document FROM telegram_search_groups WHERE id=?').get(id);return row?JSON.parse(row.document):null;}
 saveSearchGroup(id,input){
  if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(key=>!['name','terms','expectedRevision'].includes(key))||typeof input.name!=='string'||!input.name.trim()||input.name.trim().length>80||!Array.isArray(input.terms)||input.terms.length<1||input.terms.length>50||input.terms.some(term=>typeof term!=='string'||!term.trim()||term.trim().length>200)||!Number.isInteger(input.expectedRevision)||input.expectedRevision<0)throw fail('telegram_invalid_search_group');
  const seen=new Set(),terms=[];for(const term of input.terms){const clean=term.trim(),key=clean.toLowerCase();if(!seen.has(key)){terms.push(clean);seen.add(key);}}
  this.db.exec('BEGIN IMMEDIATE');try{
   const existing=id?this.searchGroup(id):null;if(id&&!existing)throw fail('telegram_unknown_search_group');
   if(input.expectedRevision!==(existing?.revision||0))throw Object.assign(new Error('telegram_search_group_changed'),{status:409,code:'telegram_search_group_changed'});
   if(!existing&&this.db.prepare('SELECT count(*) AS count FROM telegram_search_groups').get().count>=100)throw fail('telegram_search_group_limit');
   const now=new Date().toISOString(),group={id:existing?.id||randomUUID(),name:input.name.trim(),terms,revision:(existing?.revision||0)+1,createdAt:existing?.createdAt||now,updatedAt:now};
   this.db.prepare('INSERT INTO telegram_search_groups VALUES(?,?) ON CONFLICT(id) DO UPDATE SET document=excluded.document').run(group.id,JSON.stringify(group));this.db.exec('COMMIT');return group;
  }catch(error){this.db.exec('ROLLBACK');throw error;}
 }
 listMedia({channelId='',query='',groupId='',type='',extension='',offset=0,limit=50}={}){
  if(typeof query!=='string'||query.length>200||typeof groupId!=='string'||groupId.length>100||type&&!telegramTypes.includes(type)||!/^[a-z0-9]{0,12}$/i.test(extension)||!Number.isInteger(offset)||offset<0||!Number.isInteger(limit)||limit<1||limit>100)throw fail('telegram_invalid_filter');
  const group=groupId?this.searchGroup(groupId):null;if(groupId&&!group)throw fail('telegram_unknown_search_group');
  const approved=this.magazinesOnly?new Set(this.db.prepare("SELECT id FROM telegram_channels WHERE json_extract(document,'$.magazineApproved')=1").all().map(row=>row.id)):null;
  const channel=channelId?String(channelId):'',suffix=extension.toLowerCase();
  const keep=entry=>(!approved||approved.has(entry.channel))&&(!channel||entry.channel===channel)&&(!type||entry.type===type)&&(!suffix||entry.extension===suffix);
  const wanted=query?nameSearch(query):null,terms=group?group.terms.map(nameSearch):null;
  const accepts=(search,line)=>line(search.column).includes(search.needle)&&(!search.accept||search.accept(line));
  const searches=wanted?[{...wanted,accept:line=>accepts(wanted,line)&&(!terms||terms.some(term=>accepts(term,line)))}]:terms;
  const {ordered,fresh}=this.names().select(searches,{keep});
  // Files indexed since the last rebuild go between the others, newest message first.
  const found=fresh.length?ordered.concat(fresh.sort(newestFirst)).sort(newestFirst):ordered;
  const items=found.slice(offset,offset+limit).map(entry=>JSON.parse(this.document.get(entry.row).document));
  return {items,total:found.length,offset,limit,group:group?{id:group.id,name:group.name,terms:group.terms,revision:group.revision}:null};
 }
 // SQLite's lower() only folds ASCII, so filename matching runs in JavaScript, over names kept in memory.
 names(){
  if(this.nameIndex)return this.nameIndex;
  const columns="SELECT rowid AS row,message_id AS message,channel_id AS channel,json_extract(document,'$.name') AS name,json_extract(document,'$.type') AS type,json_extract(document,'$.extension') AS extension FROM telegram_media ",known=new Map();
  const shared=value=>{if(!known.has(value))known.set(value,value);return known.get(value);};
  this.document=this.db.prepare('SELECT document FROM telegram_media WHERE rowid=?');
  return this.nameIndex=new TextIndex(this.db,{table:'telegram_media',all:columns+'ORDER BY message_id DESC,rowid',one:columns+'WHERE rowid=?',
   lines:({name})=>[String(name??'').toLowerCase(),' '+words(name)+' '],
   entry:({row,message,channel,type,extension})=>({row,message,channel:shared(channel),type:shared(type),extension:shared(typeof extension==='string'?extension.replace(/[A-Z]+/g,text=>text.toLowerCase()):extension)})});
 }
 jobs(){return this.db.prepare('SELECT document FROM telegram_jobs ORDER BY rowid DESC LIMIT 1000').all().map(r=>JSON.parse(r.document));}
 runnable(now){const restriction=this.magazinesOnly?"json_extract(document,'$.channelId') IN (SELECT id FROM telegram_channels WHERE json_extract(document,'$.magazineApproved')=1) AND ":"";const row=this.db.prepare("SELECT document FROM telegram_jobs WHERE "+restriction+"json_extract(document,'$.state') IN ('queued','retry') AND coalesce(json_extract(document,'$.nextAttemptAt'),0)<=? ORDER BY rowid LIMIT 1").get(now);return row?JSON.parse(row.document):null;}
 job(id){const row=this.db.prepare('SELECT document FROM telegram_jobs WHERE id=?').get(id);return row?JSON.parse(row.document):null;}
 saveJob(job){this.db.prepare('INSERT INTO telegram_jobs VALUES(?,?) ON CONFLICT(id) DO UPDATE SET document=excluded.document').run(job.id,JSON.stringify(job));return job;}
 close(){this.db.close();}
}
