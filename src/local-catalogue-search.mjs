import {DatabaseSync} from 'node:sqlite';
import {existsSync} from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
const titleWords=value=>String(value).normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().match(/[\p{L}\p{N}]+/gu)||[];
// Adjacent transpositions are common when typing a title; numeric identity stays exact.
function distance(a,b){const d=Array.from({length:a.length+1},()=>Array(b.length+1).fill(0));for(let i=0;i<=a.length;i++)d[i][0]=i;for(let j=0;j<=b.length;j++)d[0][j]=j;for(let i=1;i<=a.length;i++)for(let j=1;j<=b.length;j++){d[i][j]=Math.min(d[i-1][j]+1,d[i][j-1]+1,d[i-1][j-1]+(a[i-1]===b[j-1]?0:1));if(i>1&&j>1&&a[i-1]===b[j-2]&&a[i-2]===b[j-1])d[i][j]=Math.min(d[i][j],d[i-2][j-2]+1);}return d[a.length][b.length];}
function relatedScore(query,title){const words=titleWords(title);if(query.some(w=>/\d/.test(w)&&!words.includes(w)))return 0;let score=0;for(const word of query){if(words.includes(word)){score+=1;continue;}if(words.some(w=>w.startsWith(word))){score+=0.9;continue;}if(word.length>=4&&words.some(w=>Math.abs(w.length-word.length)<=1&&distance(word,w)<=1)){score+=0.7;continue;}return 0;}return score/query.length;}
export class LocalCatalogueSearch{
 constructor(db){this.db=db;this.cache=new Map();if(!db)return;
  const exists=db.prepare("SELECT 1 FROM sqlite_master WHERE name='catalogue_title_fts'").get();
  db.exec(`CREATE VIRTUAL TABLE IF NOT EXISTS catalogue_title_fts USING fts5(title, content='catalogue_titles',content_rowid='rowid', tokenize='unicode61 remove_diacritics 2',prefix='2 3 4');
   CREATE TRIGGER IF NOT EXISTS catalogue_title_ai AFTER INSERT ON catalogue_titles BEGIN INSERT INTO catalogue_title_fts(rowid,title) VALUES(new.rowid,new.title); END;
   CREATE TRIGGER IF NOT EXISTS catalogue_title_ad AFTER DELETE ON catalogue_titles BEGIN INSERT INTO catalogue_title_fts(catalogue_title_fts,rowid,title) VALUES('delete',old.rowid,old.title); END;
   CREATE TRIGGER IF NOT EXISTS catalogue_title_au AFTER UPDATE ON catalogue_titles BEGIN INSERT INTO catalogue_title_fts(catalogue_title_fts,rowid,title) VALUES('delete',old.rowid,old.title); INSERT INTO catalogue_title_fts(rowid,title) VALUES(new.rowid,new.title); END;`);
  if(!exists)db.exec("INSERT INTO catalogue_title_fts(catalogue_title_fts) VALUES('rebuild')");
  this.version=db.prepare('SELECT data_version,total_changes() AS changes FROM pragma_data_version');
  this.relatedStatement=db.prepare('SELECT t.* FROM catalogue_title_fts f JOIN catalogue_titles t ON t.rowid=f.rowid WHERE catalogue_title_fts MATCH ? ORDER BY rank LIMIT 400');
  this.statement=db.prepare('SELECT t.* FROM catalogue_title_fts f JOIN catalogue_titles t ON t.rowid=f.rowid WHERE catalogue_title_fts MATCH ? ORDER BY rank LIMIT 200');
 }
 search(query){
  if(typeof query!=='string'||query.length>100)throw Object.assign(Error('invalid_catalogue_query'),{status:400,code:'invalid_catalogue_query'});
  const words=query.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().match(/[\p{L}\p{N}]+/gu)||[];
  if(!this.db||!words.length||words.join('').length<2)return {items:[],local:true};
  // data_version only counts other connections; total_changes() counts the titles this one adds.
  const expression=words.map(w=>'"'+w+'"*').join(' AND '),version=Object.values(this.version.get()).join();
  const cached=this.cache.get(expression);if(cached&&cached.version===version&&cached.until>Date.now())return structuredClone(cached.value);
  const exact=this.statement.all(expression),seen=new Set(exact.map(row=>row.id));
  // Keep exact hits first. Broaden only small result sets, and never scan the whole catalogue.
  const seeds=words.flatMap(w=>[w,...(w.length>=4&&!/\d/.test(w)?[w.slice(0,2)]:[])]);
  const related=exact.length<5?this.relatedStatement.all([...new Set(seeds)].map(w=>'"'+w+'"*').join(' OR ')).filter(row=>!seen.has(row.id)).map(row=>({row,score:relatedScore(words,row.title)})).filter(item=>item.score>=0.65).sort((a,b)=>b.score-a.score||a.row.title.localeCompare(b.row.title)).slice(0,20).map(item=>item.row):[];
  const items=[...exact,...related].map(row=>({id:row.id,title:row.title,publisher:row.publisher||'',language:row.language||'',source:row.source,sourceUrl:row.source_url||'',recordType:'catalogue-title',coverage:'Locally cached retailer title metadata; edition and issue dates require review.'}));
  const value={items,local:true,limited:items.length===200};this.cache.set(expression,{version,until:Date.now()+60000,value});if(this.cache.size>500)this.cache.delete(this.cache.keys().next().value);return structuredClone(value);
 }
}

// Read-only keyword search over the ingested title database (scripts/catalogue-ingest.mjs writes
// runtime/catalogue-ingest.sqlite). The file is opened per search and never written: when no
// write-ahead log is present it is opened immutable, so not even a lock file is created beside it.
export class TitleDatabaseSearch{
 constructor({filename}={}){this.filename=typeof filename==='string'?filename:'';}
 static beside(catalogueDb){
  try{const location=typeof catalogueDb?.location==='function'?catalogueDb.location():null;return location?new TitleDatabaseSearch({filename:path.join(path.dirname(location),'catalogue-ingest.sqlite')}):null;}catch{return null;}
 }
 available(){return Boolean(this.filename)&&existsSync(this.filename);}
 search(query,{limit=500}={}){
  if(typeof query!=='string'||query.length>100)throw Object.assign(Error('invalid_catalogue_query'),{status:400,code:'invalid_catalogue_query'});
  const fold=value=>String(value||'').normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
  const phrase=fold(query),words=phrase.split(' ').filter(word=>word.length>=2);
  if(!this.available())return {items:[],available:false};
  if(!words.length)return {items:[],available:true};
  const cap=Number.isInteger(limit)&&limit>=1&&limit<=1000?limit:500;
  const url=pathToFileURL(this.filename);if(!existsSync(this.filename+'-wal'))url.searchParams.set('immutable','1');
  const db=new DatabaseSync(url,{readOnly:true});
  try{
   // title_search holds the folded title, aliases and publisher; the title or an alias must still carry every word.
   const rows=db.prepare('SELECT * FROM ingest_titles WHERE '+words.map(()=>'title_search LIKE ?').join(' AND ')+' LIMIT 5000').all(...words.map(word=>'%'+word+'%'));
   const items=[];
   for(const row of rows){
    let aliases=[];try{const parsed=JSON.parse(row.aliases_json||'[]');if(Array.isArray(parsed))aliases=parsed.filter(alias=>typeof alias==='string'&&alias.trim()).slice(0,20);}catch{}
    const names=[row.title,...aliases].map(fold);if(!names.some(name=>words.every(word=>name.includes(word))))continue;
    const best=names.some(name=>name===phrase)?0:names.some(name=>name.startsWith(phrase))?1:names.some(name=>name.includes(phrase))?2:3;
    items.push({best,item:{id:row.id,title:row.title,aliases,publisher:row.publisher||'',language:row.language||'',country:row.country||'',frequency:row.frequency||'',issn:row.issn||'',firstYear:Number.isSafeInteger(row.start_year)?row.start_year:null,source:row.source||'',sourceUrl:row.source_url||''}});
   }
   items.sort((a,b)=>a.best-b.best||a.item.title.length-b.item.title.length||a.item.title.localeCompare(b.item.title));
   return {items:items.slice(0,cap).map(entry=>entry.item),available:true,limited:items.length>cap};
  }finally{db.close();}
 }
}
