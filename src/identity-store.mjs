import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {validIssn} from './magazine-identity.mjs';
import {colophonTitle} from './gpu-cover.mjs';

const words=s=>String(s||'').normalize('NFKD').toLowerCase().replace(/\p{M}/gu,'').replace(/['’]/g,'').replace(/&/g,' and ').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
export const identityKey=s=>words(s).replace(/^the /,'').replace(/\band\b/g,'').replaceAll(' ','');
const editionBase=s=>String(s||'').replace(/\s+(?:USA|UK|Australia|Canada|India|International(?: Edition)?|Asia Edition|South Africa)$/i,'').replace(/ Magazine$/i,'');
const usable=id=>validIssn(id)&&id!=='0000-0000';
const uniq=a=>[...new Set(a.filter(Boolean))];
const invalid=()=>Object.assign(Error('Invalid magazine identity'),{status:400});
const trim=s=>String(s||'').trim().slice(0,180);
const list=a=>uniq((Array.isArray(a)?a:[]).filter(s=>typeof s==='string').map(trim)).slice(0,32);
function sig(r){return [...r.aliases,r.title,r.masthead].filter(Boolean);}
export class IdentityStore{
 constructor(filename){
  this.db=new DatabaseSync(filename);
  try{this.prepare();}catch(error){try{this.db.close();}catch{/* already closed */}throw error;}
 }
 prepare(){
  this.db.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; CREATE TABLE IF NOT EXISTS records(id TEXT PRIMARY KEY,source TEXT NOT NULL,doc TEXT NOT NULL,updated TEXT NOT NULL); CREATE INDEX IF NOT EXISTS record_source ON records(source);');
  this.put=this.db.prepare("INSERT INTO records VALUES(?,?,?,datetime('now')) ON CONFLICT(id) DO UPDATE SET doc=excluded.doc,updated=excluded.updated WHERE records.doc<>excluded.doc");
 }
 close(){this.db.close();}
 counts(){return Object.fromEntries(this.db.prepare('SELECT source,count(*) n FROM records GROUP BY source').all().map(r=>[r.source,r.n]));}
 import(source,items){
  if(!['library','catalogue','wikidata','wikipedia','previous','reviewed'].includes(source))throw invalid();
  this.db.exec('BEGIN IMMEDIATE');
  try{
   if(source==='library')this.db.prepare("DELETE FROM records WHERE source='library'").run();
   for(const x of items){
    const title=trim(x.title);
    if(!identityKey(title)||!x.id)continue;
    const id=source+':'+x.id;
    const doc={id,source,title,aliases:list(x.aliases),publisher:trim(x.publisher),edition:trim(x.edition),masthead:trim(x.masthead),issns:list(x.issns).filter(usable),url:/^https:\/\/(?:www\.wikidata\.org\/wiki\/Q\d+|en\.wikipedia\.org\/\?curid=\d+)$/.test(x.url)?x.url:''};
    this.put.run(id,source,JSON.stringify(doc));
   }
   this.db.exec('COMMIT');this.index=null;
  }catch(e){this.db.exec('ROLLBACK');throw e;}
 }
 syncLibrary(metadata){
  const pubs=new Map(metadata.list('publication').map(p=>[p.id,p.document]));
  const entries=metadata.list('edition').map(({id,document:d})=>{
   const p=pubs.get(d.publicationId);
   return {id,title:p?.title,aliases:p?.aliases,publisher:p?.publisher,edition:[d.label,d.market,d.language].filter(Boolean).join(' · '),issns:[d.issn,d.issnL]};
  });
  this.import('library',entries);
 }
 review(x){
  if(!x||typeof x.title!=='string'||!identityKey(x.title)||x.title.length>180||x.confirmed!==true||!Array.isArray(x.issns)||x.issns.some(id=>typeof id!=='string'||!usable(id)))throw invalid();
  const id=randomUUID();
  this.import('reviewed',[{...x,id,url:''}]);return {id:'reviewed:'+id};
 }
 forget(id){
  if(typeof id!=='string'||!id.startsWith('reviewed:'))throw invalid();
  const removed=this.db.prepare("DELETE FROM records WHERE id=? AND source='reviewed'").run(id).changes;
  this.index=null;return {removed};
 }
 rows(){
  if(this.index)return this.index;
  const all=[],names=new Map(),ids=new Map();
  const add=(map,key,row)=>{if(key){if(!map.has(key))map.set(key,[]);map.get(key).push(row);}};
  for(const {doc} of this.db.prepare('SELECT doc FROM records ORDER BY id').iterate()){
   const r=JSON.parse(doc);all.push(r);
   for(const label of uniq(sig(r).map(identityKey)))add(names,label,r);
   for(const id of r.issns)add(ids,id,r);
  }
  return this.index={all,names,ids};
 }
 search(q=''){
  const {all}=this.rows(),term=identityKey(q);
  const found=all.filter(r=>!term?r.source==='reviewed':[...sig(r),r.publisher,...r.issns].some(s=>identityKey(s).includes(term)));
  found.sort((a,b)=>Number(b.source==='reviewed')-Number(a.source==='reviewed')||Number(identityKey(b.title)===term)-Number(identityKey(a.title)===term));
  return {counts:this.counts(),total:found.length,items:found.slice(0,50)};
 }
 suggest(proposal,raw,embedded=''){
  const {names,ids}=this.rows(),local=proposal.issns||[];
  const vision=raw.vision||{},top=words(raw.text).slice(0,600),topKey=identityKey(top);
  const series=trim(vision.series),seriesKey=identityKey(series),publisherKey=identityKey(vision.publisher);
  const originalKey=identityKey(proposal.publicationTitle);
  const spelledOut=publisherKey.length>=9&&originalKey.length<=5&&topKey.includes(publisherKey)&&words(vision.publisher).split(' ').length>=3;
  const leadSeries=seriesKey.length>=7&&topKey.startsWith(seriesKey)&&words(series).split(' ').length>=2;
  if(!local.length&&(spelledOut||leadSeries)&&!names.has(originalKey)&&!colophonTitle(embedded)){
   proposal={...proposal,publicationTitle:leadSeries?series:trim(vision.publisher),warnings:[...proposal.warnings,'Confirm the full masthead and edition.']};
  }
  const key=identityKey(proposal.publicationTitle);
  const direct=names.get(key)||[],base=identityKey(editionBase(proposal.publicationTitle));
  const byId=uniq(local.flatMap(id=>ids.get(id)||[]));
  const imprint=colophonTitle(embedded);
  const signals=uniq([imprint,vision.series,vision.publisher,vision.title,...String(raw.text||'').split(/\r?\n/).slice(0,12)].map(identityKey));
  const lead=words(raw.text).split(' ').slice(0,24);
  const phrases=new Set();
  for(let i=0;i<lead.length;i++)for(let j=i+2;j<=Math.min(i+7,lead.length);j++){
   const k=identityKey(lead.slice(i,j).join(' '));
   if(k.length>=8&&names.has(k))phrases.add(k);
  }
  const repeated=new Map(),domains=new Map();
  for(const page of embedded.split('\f').slice(0,100)){
   const keys=new Set();
   for(const line of (page.slice(0,140)+'\n'+page.slice(-140)).split(/\r?\n/)){
    const k=identityKey(line.replace(/\b(?:\d+|jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b/ig,' '));
    if(k.length>=5&&names.has(k))keys.add(k);
    for(const [,domain] of line.matchAll(/\b(?:www\.)?([a-z0-9-]{5,})\.(?:com|co\.uk|org|net|ca|au)\b/gi)){
     for(const label of uniq([identityKey(domain),identityKey(domain.replace(/^the/i,''))])){
      if(names.has(label)){keys.add(label);domains.set(label,(domains.get(label)||0)+1);}
     }
    }
   }
   for(const k of keys)repeated.set(k,(repeated.get(k)||0)+1);
  }
  const repeatedKeys=[...repeated].filter(([k,count])=>count>=3||count>=2&&domains.has(k)).map(([k])=>k);
  const candidates=uniq([...direct,...byId,...(base.length>=4?names.get(base)||[]:[]),...[...signals,...phrases,...repeatedKeys].flatMap(k=>names.get(k)||[])]);
  const scored=[];
  for(const r of candidates){
   const keys=sig(r).map(identityKey);
   const exact=keys.includes(key),related=!exact&&keys.includes(base)&&base.length>=4;
   const printed=byId.includes(r),trusted=r.source==='reviewed';
   const recurring=keys.some(k=>repeatedKeys.includes(k));
   const masthead=keys.some(k=>k.length>=4&&signals.includes(k));
   const publisher=r.publisher&&identityKey(r.publisher)===identityKey(vision.publisher);
   const corroborated=keys.some(k=>k.length>=5&&topKey.includes(k));
   const logo=keys.some(k=>k.length>=5&&topKey.includes(k)&&(k===publisherKey||k===seriesKey));
   const phrase=keys.some(k=>phrases.has(k));
   const runningTitle=keys.some(k=>k.length>=6&&repeated.get(k)>=5);
   const domain=keys.some(k=>k.length>=4&&domains.get(k)>=2&&repeated.get(k)>=2);
   const imprintMatch=keys.includes(identityKey(imprint))&&!!imprint;
   if(!exact&&!related&&!printed&&!recurring&&!imprintMatch&&!phrase&&!(masthead&&(trusted||corroborated||publisher)))continue;
   const score=(printed?100:0)+(exact?50:related?37:0)+(recurring?44:0)+(imprintMatch?50:0)+(masthead?10:0)+(publisher?8:0)+(corroborated?9:0)+(trusted?20:0)+(logo?29:0)+(phrase?11:0)+(runningTitle?10:0)+(domain?16:0);
   scored.push({r,score,exact,printed,recurring,imprintMatch,related,masthead,logo,phrase,runningTitle,corroborated,domain});
  }
  scored.sort((a,b)=>b.score-a.score);
  const best=scored[0];
  if(!best){
   if(seriesKey.length>=7&&seriesKey!==key&&topKey.startsWith(seriesKey)&&words(series).split(' ').length>=2&&!imprint)
    return {...proposal,publicationTitle:series,warnings:[...proposal.warnings,'Confirm the series name against the masthead.'],references:[]};
   return {...proposal,references:[]};
  }
  const conflict=scored.some(s=>s!==best&&s.score>=best.score-5&&identityKey(s.r.title)!==identityKey(best.r.title));
  const warnings=[...proposal.warnings],evidence=[...proposal.evidence];
  let title=proposal.publicationTitle;
  const same=identityKey(best.r.title)===key;
  const alreadyNamed=direct.length>0||!!imprint||topKey.includes(key)&&key.length>=5;
  const uniqueSerial=best.printed&&local.length===1&&new Set(byId.map(r=>identityKey(r.title))).size===1;
  const alternate=best.domain&&!alreadyNamed||best.logo||best.runningTitle&&(best.corroborated||best.masthead)||uniqueSerial&&!alreadyNamed||best.phrase&&best.masthead&&!alreadyNamed;
  const change=!same&&!conflict&&!best.related&&(!key.startsWith(identityKey(best.r.title))||best.printed||best.r.source==='reviewed')&&(!identityKey(best.r.title).startsWith(key)||!alreadyNamed||best.logo||best.r.source==='reviewed')&&(alternate||best.printed&&(best.masthead||best.recurring||best.imprintMatch||best.r.source==='reviewed')||best.recurring&&best.masthead||best.r.source==='reviewed'&&best.exact||best.imprintMatch);
  if(change){title=best.r.title;warnings.push('Identity evidence suggests a different title. Check the masthead and edition.');}
  if(!change&&!conflict&&!direct.length&&!byId.length&&!imprint&&seriesKey.length>=7&&seriesKey!==key&&topKey.startsWith(seriesKey)&&words(series).split(' ').length>=2){
   title=series;warnings.push('The cover leads with a series name. Check the magazine and issue title.');
  }
  if(conflict)warnings.push('Several magazines match. Review the suggestion.');
  const selected=scored.filter(s=>s.exact||s.related||s.printed||change&&identityKey(s.r.title)===identityKey(title));
  const refs=selected.slice(0,10).map(({r})=>r);
  const candidatesIds=uniq(refs.flatMap(r=>r.issns));
  if(candidatesIds.some(id=>!local.includes(id)))warnings.push('Reference ISSNs are suggestions. Check the magazine, market and medium.');
  if(refs.length)evidence.push('Identity records: '+uniq(refs.map(r=>r.title+' ('+r.source+')')).join(', '));
  return {...proposal,publicationTitle:title,references:refs,referenceIssns:candidatesIds,warnings,evidence};
 }
}
