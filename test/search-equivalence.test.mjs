// Title and Telegram searches answer from an index in memory. These tests compare every answer with a plain
// scan of the stored rows, the way the searches worked before, while rows are added, changed and removed.
import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {MagazineCatalogue} from '../src/magazine-catalogue.mjs';
import {TelegramStore,telegramNameMatches} from '../src/telegram-store.mjs';
import {matcher,matchIndex} from '../src/telegram-matches.mjs';

function generator(seed){const random=()=>{seed=seed+0x6D2B79F5|0;let t=Math.imul(seed^seed>>>15,1|seed);t=t+Math.imul(t^t>>>7,61|t)^t;return ((t^t>>>14)>>>0)/4294967296;};return {random,below:n=>Math.floor(random()*n),pick:list=>list[Math.floor(random()*list.length)]};}
const pieces=['Magazine','magazine','The','PC','pc','Gamer','Côte','cote','Señor','SEÑOR','Zürich','İstanbul','ΟΔΟΣ','οδος','Größe','½','№ 5','２１','21','2','a','I','of','&','C++','Žurnál','журнал','雑誌','マガジン','ﬁlm','New.Scientist','New_Scientist','new-scientist','scientists','%','_','100%','👩‍🚀','é','e\u0301','x\ny','Ⓐ','O’Neill',"O'Neill"];
const joins=[' ',' ',' ','  ',' - ','.','_','-',': ',''];
const name=({below,pick},most=5)=>{let text=pick(pieces);for(let n=below(most);n>0;n--)text+=pick(joins)+pick(pieces);return text;};
// Half of the queries are cut from a stored name, so most of them have something to find.
const query=(tools,names)=>{if(tools.below(2)||!names.length)return name(tools,3);const from=tools.pick(names),start=tools.below(from.length);return from.slice(start,start+1+tools.below(12));};

const tokens=value=>String(value||'').normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().match(/[\p{L}\p{N}]+/gu)||[];
function scannedTitles(db,text,{limit,substring=false}={}){
 const words=tokens(text);if(!words.length||words.join('').length<2)return [];
 const cap=Number.isInteger(limit)&&limit>=1&&limit<=1000?limit:25,matches=[];
 for(const row of db.prepare('SELECT * FROM catalogue_titles ORDER BY updated_at DESC, id ASC').all()){
  const parts=tokens(row.title),found=new Set(parts);
  if(!(substring?words.every(word=>parts.join(' ').includes(word)):words.every(word=>found.has(word))))continue;
  matches.push(row.id);if(matches.length===cap)break;
 }
 return matches;
}
test('title search returns the same titles in the same order as a scan while the catalogue changes',async()=>{
 const directory=await mkdtemp(path.join(tmpdir(),'magarr-title-search-')),filename=path.join(directory,'catalogue.sqlite'),db=new DatabaseSync(filename),other=new DatabaseSync(filename);
 try{
  // Nothing here depends on surviving a power cut, and thousands of flushed commits would dominate the test.
  for(const connection of [db,other])connection.exec('PRAGMA synchronous=OFF');
  const catalogue=new MagazineCatalogue(db),tools=generator(1),names=[];let next=0,found=0;
  const title=(target,id=String(next++))=>{const text=name(tools);names.push(text);target.prepare("INSERT INTO catalogue_titles(id,title,tier,source,updated_at) VALUES(?,?,'current','test',?) ON CONFLICT(id) DO UPDATE SET title=excluded.title,updated_at=excluded.updated_at").run(id,text,`2026-01-${10+tools.below(9)}T00:00:00.000Z`);};
  const compare=()=>{for(let n=0;n<25;n++){const text=query(tools,names),options=tools.pick([{},{limit:3},{limit:1000},{substring:true},{substring:true,limit:3},{substring:true,limit:1000}]),actual=catalogue.searchTitles(text,options).map(item=>item.id);found+=actual.length;assert.deepEqual(actual,scannedTitles(db,text,options),JSON.stringify([text,options]));}};
  compare();
  for(let round=0;round<25;round++){
   db.exec('BEGIN');for(let n=tools.below(round===12?2500:20);n>=0;n--)title(db,tools.below(4)?undefined:String(tools.below(next||1)));db.exec('COMMIT');
   if(round%4===1)db.prepare('DELETE FROM catalogue_titles WHERE id=?').run(String(tools.below(next)));
   if(round%5===2){db.exec('BEGIN');title(db);db.exec('ROLLBACK');}
   // Another connection writes the same file, as a second process would.
   if(round%6===3)title(other);
   compare();
  }
  assert.ok(found>1000);
 }finally{other.close();db.close();await rm(directory,{recursive:true,force:true});}
});
test('a title search that cannot read the changed rows reports it and does not answer from old rows afterwards',()=>{
 const db=new DatabaseSync(':memory:');try{
  const catalogue=new MagazineCatalogue(db),title=text=>catalogue.upsertTitle({id:'one',title:text,tier:'current',source:'test'});
  title('Golf Monthly');assert.equal(catalogue.searchTitles('golf').length,1);title('Tennis Monthly');
  const index=catalogue.titleIndex,read=index.one;index.one={get(){throw Error('database is locked');}};
  assert.throws(()=>catalogue.searchTitles('golf'),/locked/);index.one=read;
  assert.equal(catalogue.searchTitles('golf').length,0);assert.equal(catalogue.searchTitles('tennis').length,1);
 }finally{db.close();}
});

function scannedMedia(store,{channelId='',query='',group=null,type='',extension='',offset=0,limit=50}){
 const approved=new Set(store.channels().map(channel=>channel.id));
 const rows=store.db.prepare('SELECT * FROM telegram_media ORDER BY message_id DESC').all().map(row=>JSON.parse(row.document)).filter(item=>approved.has(item.channelId)&&(!group||group.terms.some(term=>telegramNameMatches(item.name,term)))&&(!channelId||item.channelId===channelId)&&(!query||telegramNameMatches(item.name,query))&&(!type||item.type===type)&&(!extension||String(item.extension??'').replace(/[A-Z]/g,text=>text.toLowerCase())===extension.toLowerCase()));
 return {items:rows.slice(offset,offset+limit),total:rows.length};
}
const channel=(id,magazineApproved)=>({id,title:id,username:'user'+id,magazineApproved,types:['document'],nameFilter:'',autoDownload:false,historyScanning:false});
test('Telegram filename search returns the same files in the same order as a scan while files arrive',()=>{
 const store=new TelegramStore(':memory:',{defaultRoot:path.resolve('telegram-search-fixture'),magazinesOnly:true}),tools=generator(2),names=[];
 try{
  for(const id of ['1','2'])store.saveChannel(channel(id,true));store.saveChannel(channel('3',false));let found=0;
  const groups=[1,3,8].map(count=>store.saveSearchGroup(null,{name:'group '+count,terms:Array.from({length:count},()=>name(tools,2)),expectedRevision:0}));
  for(let round=0;round<20;round++){
   for(let n=tools.below(round===9?2600:40);n>=0;n--){const text=name(tools)+tools.pick(['.pdf','.PDF','.epub','']);names.push(text);store.upsertMedia(tools.pick(['1','2','3']),{messageId:1+tools.below(3000),type:tools.pick(['document','document','photo']),name:text,size:1,...(tools.below(5)?{extension:tools.pick(['pdf','PDF','epub'])}:{})});}
   if(round%5===4)store.saveChannel(channel('2',round%2===0));
   if(round%7===6)store.db.prepare('DELETE FROM telegram_media WHERE rowid IN (SELECT rowid FROM telegram_media LIMIT 3)').run();
   for(let n=0;n<30;n++){
    const group=tools.below(3)?null:tools.pick(groups),filter={query:tools.below(5)?query(tools,names):tools.pick(['','  ','.pdf','-']),type:tools.pick(['','document','photo']),extension:tools.pick(['','','PDF','epub']),channelId:tools.pick(['','','1','3']),offset:tools.pick([0,0,3]),limit:tools.pick([1,5,100])};
    const {items,total}=store.listMedia({...filter,groupId:group?.id||''}),expected=scannedMedia(store,{...filter,group});found+=total;
    assert.deepEqual({items,total},expected,JSON.stringify([filter,group?.terms]));
   }
  }
  assert.ok(found>1000);
 }finally{store.close();}
});

async function scannedMatches(store,backlog,issues){
 const match=matcher(backlog,issues),seen=new Set(),hits=[],titles=[];let scanned=0,titleMatches=0,issueMatches=0,missingMatches=0;
 for(const {name:text,channel:id,mediaId,protected:restricted} of store.db.prepare("SELECT json_extract(document,'$.name') AS name,json_extract(document,'$.id') AS mediaId,json_extract(document,'$.protected') AS protected,channel_id AS channel FROM telegram_media ORDER BY rowid").all()){
  const from=store.channel(id);if(!from||!/\.(pdf|epub|cbz)$/i.test(text))continue;scanned++;
  const hit=match(text);if(!hit)continue;titleMatches++;hit.channel=from.username;hit.mediaId=mediaId;hit.protected=!!restricted;
  if(!hit.issueId){if(titles.length<25)titles.push(hit);continue;}
  issueMatches++;if(seen.has(hit.issueId))continue;seen.add(hit.issueId);if(hit.status==='missing')missingMatches++;hits.push(hit);
 }
 return {scanned,titleMatches,issueMatches,uniqueIssues:seen.size,missing:backlog.filter(row=>row.status==='missing').length,missingMatches,items:[...hits.sort((a,b)=>b.score-a.score),...titles]};
}
test('Telegram matches equal a scan of every file after files, channels and the library change',async()=>{
 const store=new TelegramStore(':memory:',{defaultRoot:path.resolve('telegram-search-fixture'),magazinesOnly:true}),tools=generator(3),titles=['Home & Garden','The Côte Magazine','PC Gamer','Žurnál','Bird Weekly'];
 try{
  for(const id of ['1','2'])store.saveChannel(channel(id,true));let matched=0;
  for(let round=0;round<12;round++){
   for(let n=tools.below(round===5?2600:200);n>=0;n--)store.upsertMedia(tools.pick(['1','2']),{messageId:1+tools.below(4000),type:'document',name:(tools.below(3)?tools.pick(titles):name(tools))+' - '+tools.pick(['October 2026','Issue '+tools.below(20),'2026-0'+(1+tools.below(9))+'-01','Spring 2026','No. 007 March 2026'])+tools.pick(['.pdf','.epub','.zip']),size:1});
   if(round%4===3)store.saveChannel(channel('2',round%8===3?false:true));
   if(round%5===4)store.db.prepare('DELETE FROM telegram_media WHERE rowid%17=0').run();
   const backlog=[],issues=[];for(let n=0;n<60;n++){const title=tools.pick(titles),id='issue-'+n;backlog.push({publicationId:title,editionId:title+(title==='PC Gamer'?n%2:''),issueId:id,publication:title,number:tools.below(2)?String(tools.below(20)):null,coverLabel:tools.pick(['Spring 2026','October 2026']),status:tools.pick(['missing','imported'])});issues.push({id,document:{coverDate:tools.pick(['2026-10','2026-03','2026-04-01','2026',''])}});}
   const [actual,again]=await Promise.all([matchIndex(store,backlog,issues),matchIndex(store,backlog,issues)]);matched+=actual.issueMatches;
   assert.deepEqual(actual,await scannedMatches(store,backlog,issues));assert.deepEqual(again,actual);
  }
  assert.ok(matched>100);
 }finally{store.close();}
});
