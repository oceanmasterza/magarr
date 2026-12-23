import {parseImportFilename} from '../web/import-recognition.js';
import {setImmediate} from 'node:timers/promises';
import {RowChanges} from './text-index.mjs';
const key=s=>String(s||'').normalize('NFKD').toLowerCase().replace(/\p{M}/gu,'').replace(/&/g,' and ').replace(/[^\p{L}\p{N}]+/gu,' ').replace(/\band\b/g,' ').replace(/ +/g,' ').trim().replace(/^the /,'').replace(/ magazine$/,'');
const num=n=>String(n||'').trim().replace(/^0+(?=\d)/,'');
function libraryTitles(backlog,issues){
 const docs=new Map(issues.map(i=>[i.id,i.document])),titles=new Map(),keys=new Map();
 for(const item of backlog){
  let k=keys.get(item.publication);if(k===undefined)keys.set(item.publication,k=key(item.publication));
  if(!k||!item.publicationId)continue;
  if(!titles.has(k))titles.set(k,{rows:[],editions:new Set()});
  const title=titles.get(k);title.rows.push({...item,digits:num(item.number),date:docs.get(item.issueId)?.coverDate||''});title.editions.add(item.editionId);
 }
 return titles;
}
export function matcher(backlog,issues){
 const titles=libraryTitles(backlog,issues);
 return name=>{const file=parseImportFilename(name),title=titles.get(key(file.title));return title?matchFile(name,file,title):null;};
}
function matchFile(name,file,{rows,editions}){
 const a=num(file.number),d=file.coverDate||'',label=file.dateRange||/^(spring|summer|autumn|fall|winter)\s+\d{4}$/i.test(file.coverLabel)?key(file.coverLabel):null;
 const matches=rows.filter(r=>{
  if(a&&r.digits&&a!==r.digits)return false;
  if(d&&r.date&&!d.startsWith(r.date)&&!r.date.startsWith(d))return false;
  if(label!==null&&label===key(r.coverLabel))return true;
  return d.length>=7&&d===r.date||a&&a===r.digits&&d.length>=4&&d.slice(0,4)===r.date.slice(0,4);
 });
 const exact=matches.length===1&&editions.size===1?matches[0]:null;
 // 100: the one wanted issue; 80: an issue already held; 40: the title alone, so it stays in review.
 return {name,title:rows[0].publication,issueId:exact?.issueId||null,label:exact?.coverLabel,status:exact?.status||'title only',score:exact?(exact.status==='missing'?100:80):40};
}
// The title a filename carries only changes with the filename, so it is worked out once per indexed file and kept
// for as long as the store is open. Each request then reads only the files whose title is in the library.
class FileTitles{
 constructor(db){
  this.changes=new RowChanges(db,'telegram_media');this.rows=new Map();this.known=new Map();
  const columns="SELECT rowid AS id,channel_id AS channel,json_extract(document,'$.name') AS name FROM telegram_media WHERE ";
  this.page=db.prepare(columns+'rowid>? ORDER BY rowid LIMIT 500');this.one=db.prepare(columns+'rowid=?');
 }
 shared(value){if(!this.known.has(value))this.known.set(value,value);return this.known.get(value);}
 put({id,channel,name}){this.rows.set(id,{channel:this.shared(channel),title:/\.(pdf|epub|cbz)$/i.test(name)?this.shared(key(parseImportFilename(name).title)):null});}
 // Requests that arrive together share one pass over the files.
 refresh(){return this.pending??=this.update().catch(error=>{this.changes.reset();throw error;}).finally(()=>{this.pending=null;});}
 async update(){
  let changed=this.changes.take();
  if(!changed){
   this.rows.clear();this.known.clear();
   for(let page,cursor=0;(page=this.page.all(cursor)).length;await setImmediate())for(const row of page){cursor=row.id;this.put(row);}
   changed=this.changes.take();if(!changed)return this.update();
  }
  let last=0,ordered=true;
  for(const id of changed){const row=this.one.get(id);if(row)this.put(row);else this.rows.delete(id);}
  if(changed.length)for(const id of this.rows.keys()){ordered&&=id>last;last=id;}
  if(!ordered)this.rows=new Map([...this.rows].sort((a,b)=>a[0]-b[0]));
 }
}
const fileTitles=new WeakMap();
export async function matchIndex(store,backlog,issues){
 const library=libraryTitles(backlog,issues),seen=new Set(),hits=[],titles=[];
 let scanned=0,titleMatches=0,issueMatches=0,missingMatches=0;
 let files=fileTitles.get(store.db);if(!files)fileTitles.set(store.db,files=new FileTitles(store.db));
 await files.refresh();
 const approved=new Map(store.db.prepare("SELECT id,json_extract(document,'$.username') AS username FROM telegram_channels WHERE json_extract(document,'$.magazineApproved')=1").all().map(row=>[row.id,row.username])),listed=[];
 for(const [id,file] of files.rows)if(file.title!==null&&approved.has(file.channel)){scanned++;const title=library.get(file.title);if(title)listed.push({id,title,channel:approved.get(file.channel)});}
 const nameOf=store.db.prepare("SELECT json_extract(document,'$.name') AS name,json_extract(document,'$.id') AS mediaId,json_extract(document,'$.protected') AS protected FROM telegram_media WHERE rowid=?");
 for(let at=0;at<listed.length;at+=500){
  for(const {id,title,channel} of listed.slice(at,at+500)){
   const {name,mediaId,protected:restricted}=nameOf.get(id)||{};if(typeof name!=='string')continue;
   const hit=matchFile(name,parseImportFilename(name),title);
   titleMatches++;hit.channel=channel;hit.mediaId=mediaId;hit.protected=!!restricted;
   if(!hit.issueId){if(titles.length<25)titles.push(hit);continue;}
   issueMatches++;
   if(seen.has(hit.issueId))continue;
   seen.add(hit.issueId);
   if(hit.status==='missing')missingMatches++;
   hits.push(hit);
  }
  await setImmediate();
 }
 return {scanned,titleMatches,issueMatches,uniqueIssues:seen.size,missing:backlog.filter(r=>r.status==='missing').length,missingMatches,items:[...hits.sort((a,b)=>b.score-a.score),...titles]};
}
