// Measures title search, Telegram matching, covers, OPDS and library identification against synthetic data
// in a temporary folder. The companion of benchmark-app.mjs, which measures the HTTP API.
// Usage: node scripts/benchmark-catalogue.mjs [--titles 150000] [--media 100000] [--issues 20000] [--json result.json] [--only name]
import {mkdtemp,mkdir,rm,writeFile} from 'node:fs/promises';
import {performance} from 'node:perf_hooks';
import {DatabaseSync} from 'node:sqlite';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {parseArgs} from 'node:util';
import {CatalogueService} from '../src/catalogue-service.mjs';
import {LocalCatalogueSearch,TitleDatabaseSearch} from '../src/local-catalogue-search.mjs';
import {TelegramStore} from '../src/telegram-store.mjs';
import {matchIndex} from '../src/telegram-matches.mjs';
import {MetadataStore} from '../src/metadata-store.mjs';
import {JobStore} from '../src/jobs.mjs';
import {Covers} from '../src/covers.mjs';
import {OpdsLibrary} from '../src/opds.mjs';
import {LibraryScan} from '../src/library-scan.mjs';
import {resolveRelease} from '../src/matcher.mjs';
import {buildBacklog} from '../src/backlog.mjs';
import {INGEST_SCHEMA_SQL,titleSearchText} from './catalogue-ingest.mjs';

const {values:options}=parseArgs({options:{titles:{type:'string',default:'150000'},media:{type:'string',default:'100000'},issues:{type:'string',default:'20000'},json:{type:'string'},only:{type:'string'}}});
const titleCount=Number(options.titles),mediaCount=Number(options.media),issueCount=Number(options.issues),publicationCount=Math.max(1,Math.round(issueCount/70));
const root=await mkdtemp(path.join(tmpdir(),'magarr-bench-catalogue-')),result={node:process.version,titles:titleCount,media:mediaCount,issues:issueCount,ms:{},longestPauseMs:{}};
const wanted=name=>!options.only||name.startsWith(options.only);
// Best of several runs, so a busy machine does not decide the number. "first" is the cold call.
const sync=(name,work,rounds=5)=>{const samples=[];for(let n=0;n<rounds;n++){const started=performance.now();work();samples.push(performance.now()-started);}result.ms[name+' (first)']=+samples[0].toFixed(2);if(rounds>1)result.ms[name]=+Math.min(...samples.slice(1)).toFixed(2);};
// The longest time the event loop was unavailable to other requests while the work ran.
const watched=async(name,work)=>{let last=performance.now(),longest=0,watching=true;const beat=()=>{const now=performance.now();longest=Math.max(longest,now-last);last=now;if(watching)setImmediate(beat);};setImmediate(beat);const started=performance.now();const value=await work();result.ms[name]=+(performance.now()-started).toFixed(1);watching=false;await new Promise(resolve=>setImmediate(resolve));result.longestPauseMs[name]=+longest.toFixed(1);return value;};
let seed=20261223;const random=()=>{seed=seed+0x6D2B79F5|0;let t=Math.imul(seed^seed>>>15,1|seed);t=t+Math.imul(t^t>>>7,61|t)^t;return ((t^t>>>14)>>>0)/4294967296;},choose=list=>list[Math.floor(random()*list.length)];
const vocabulary=['Magazine','Journal','The','Weekly','Monthly','Review','of','and','Gardening','Fotografía','Café','Señor','Zürich','Öffentliche','Computer','World','Science','PC','Gamer','Railway','Model','Woman','Home','Garden','21','2000','Digital','Camera','Politics','Art','Architecture','Fishing','Cycling','Yacht'];
for(let n=0;n<4000;n++)vocabulary.push(Array.from({length:2+Math.floor(random()*3)},()=>choose(['ba','ke','lo','mi','nu','ra','se','ti','vo','zen','gar','mon','tel','pra'])).join(''));
const titleOf=()=>Array.from({length:1+Math.floor(random()*4)},()=>choose(random()<0.5?vocabulary.slice(0,34):vocabulary)).join(' ');
const pad=value=>String(value).padStart(2,'0');

if(wanted('titles')||wanted('service')){
 const feed={schemaVersion:1,format:'magarr-title-catalogue',generatedAt:'2026-01-01T00:00:00.000Z',titles:Array.from({length:titleCount},(_,n)=>({id:'wd:Q'+n,title:titleOf()+(n%9?'':' '+n),publisher:'Publisher '+n%900,language:'en'}))};
 await mkdir(path.join(root,'runtime'),{recursive:true});
 const metadata=new MetadataStore(path.join(root,'service-metadata.sqlite')),evidence={provider:'benchmark',record:'synthetic',retrievedAt:'2026-01-01T00:00:00.000Z'},records=[];
 for(let p=0;p<publicationCount;p++)records.push({kind:'publication',id:'pub-'+p,document:{title:'Benchmark Title '+p}},{kind:'edition',id:'ed-'+p,document:{publicationId:'pub-'+p,label:'English',language:'en'}});
 metadata.insertBatch(records,evidence);
 const service=await CatalogueService.fromRoot(root,{metadata}),local=new LocalCatalogueSearch(service.db);
 if(wanted('titles')){
  await watched('titles.load feed',()=>service.loadTitles(feed));
  for(const query of ['model railway','magazine','the zzqx','garden fot','pc'])sync('titles.search substring "'+query+'"',()=>service.catalogue.searchTitles(query,{limit:500,substring:true}));
  sync('titles.search words "computer world"',()=>service.catalogue.searchTitles('computer world'));
  sync('titles.search after one title changed',()=>{service.catalogue.upsertTitle({id:'one',title:titleOf(),tier:'current',source:'pocketmags'});service.catalogue.searchTitles('computer world');});
  for(const query of ['model railway','magazine','ma','kithcen gradening'])sync('titles.indexed "'+query+'"',()=>{local.cache.clear();local.search(query);});
 }else await service.loadTitles(feed);
 await watched('service.tick (first)',()=>service.tick());
 for(let n=0;n<3;n++)await watched('service.tick',()=>service.tick());
 service.close();metadata.close();
}
if(wanted('ingest')){
 const filename=path.join(root,'catalogue-ingest.sqlite'),db=new DatabaseSync(filename);db.exec(INGEST_SCHEMA_SQL);db.exec('BEGIN');
 const put=db.prepare("INSERT INTO ingest_titles(id,title,title_norm,title_search,aliases_json,publisher,source,source_url,external_id,status,summary,retrieved_at,updated_at) VALUES(?,?,?,?,?,?,'wikidata',?,?,'metadata-only',?,'2026','2026')");
 for(let n=0;n<titleCount;n++){const title=titleOf(),aliases=n%4?[]:[titleOf()],publisher='Publisher '+n%900,url='https://www.wikidata.org/wiki/Q'+n;put.run('wd:Q'+n,title,title.toLowerCase(),titleSearchText({title,publisher,aliases}),aliases.length?JSON.stringify(aliases):null,publisher,url,'Q'+n,'Title metadata only. '+url);}
 db.exec('COMMIT');db.close();
 const search=new TitleDatabaseSearch({filename});
 for(const query of ['model railway','magazine','the zzqx'])sync('ingest.search "'+query+'"',()=>search.search(query,{limit:500}));
}
if(wanted('telegram')||wanted('covers')||wanted('opds')||wanted('library')||wanted('releases')){
 const metadata=new MetadataStore(path.join(root,'metadata.sqlite')),jobs=new JobStore(path.join(root,'jobs.sqlite')),evidence={provider:'benchmark',record:'synthetic',retrievedAt:'2026-01-01T00:00:00.000Z'},records=[];
 for(let p=0;p<publicationCount;p++)records.push({kind:'publication',id:'pub-'+p,document:{title:'Benchmark Title '+p,aliases:['Bench '+p]}},{kind:'edition',id:'ed-'+p,document:{publicationId:'pub-'+p,label:'English',language:'en'}});
 for(let i=0;i<issueCount;i++){const slot=Math.floor(i/publicationCount),coverDate=2019+Math.floor(slot/12)+'-'+pad(slot%12+1);records.push({kind:'issue',id:'issue-'+i,document:{editionId:'ed-'+i%publicationCount,number:String(slot+1),coverDate,coverLabel:coverDate,datePrecision:'month',kind:'regular',status:'publisher-verified'}});}
 metadata.insertBatch(records,evidence);
 const put=jobs.db.prepare('INSERT INTO jobs VALUES(?,?,?)');jobs.db.exec('BEGIN');
 for(let j=0;j<Math.round(issueCount/4);j++)put.run('job-'+j,JSON.stringify({id:'job-'+j,issueId:'issue-'+j*3,protocol:'torrent',title:'Benchmark release '+j,state:'imported',createdAt:'2026-01-01T00:00:00.000Z',import:{size:4e7,sha256:String(j).padStart(64,'0'),source:path.join(root,'downloads',j+'.pdf'),destination:path.join(root,'library',j+'.pdf'),pages:90}}),new Date(1.7e12+j).toISOString());
 jobs.db.exec('COMMIT');
 const issues=metadata.list('issue'),editions=metadata.list('edition'),publications=metadata.list('publication');
 if(wanted('telegram')){
  const store=new TelegramStore(path.join(root,'telegram.sqlite'),{defaultRoot:path.join(root,'telegram'),magazinesOnly:true});
  for(const id of ['-1001','-1002','-1003'])store.saveChannel({id,title:'Channel '+id,username:'channel'+id.slice(-1),magazineApproved:id!=='-1003',types:['document'],nameFilter:'',historyScanning:false,autoDownload:false});
  store.db.exec('BEGIN');for(let n=1;n<=mediaCount;n++){const known=n%3===0,name=(known?'Benchmark Title '+n%(publicationCount*2):titleOf())+choose([' - ',' ','_'])+(n%2?2019+n%6+'-'+pad(n%12+1):'Issue '+n%300)+'.pdf';store.upsertMedia('-100'+(1+n%3),{messageId:n,type:'document',name,size:4e7,extension:'pdf',mime:'application/pdf',date:'2026-01-01T00:00:00.000Z',caption:'Synthetic caption '+n});}store.db.exec('COMMIT');
  sync('telegram.search first page',()=>store.listMedia({type:'document'}));
  sync('telegram.search "model railway"',()=>store.listMedia({query:'model railway',type:'document',limit:100}));
  const group=store.saveSearchGroup(null,{name:'Benchmark',terms:vocabulary.slice(100,120),expectedRevision:0});sync('telegram.search group of 20 words',()=>store.listMedia({groupId:group.id}),3);
  sync('telegram.search after one new file',()=>{store.upsertMedia('-1001',{messageId:mediaCount+1,type:'document',name:titleOf()+'.pdf',size:1,extension:'pdf'});store.listMedia({query:'model railway',type:'document',limit:100});});
  const backlog=buildBacklog({issues,editions,publications,jobs:jobs.all(),monitors:[]});
  await watched('telegram.matches (first)',()=>matchIndex(store,backlog,issues));await watched('telegram.matches',()=>matchIndex(store,backlog,issues));
  sync('telegram.next queued job',()=>store.runnable(Date.now()));
  store.close();
 }
 if(wanted('covers')){
  // Every publication on the library screen asks for its cover; none has a file, so only the lookup is timed.
  const covers=new Covers({root,metadata,jobs,sourceCovers:{get:async()=>null}});
  await watched('covers.library screen',()=>Promise.all(publications.slice(0,300).map(item=>covers.get(item.id))));
 }
 if(wanted('opds')){
  const opds=new OpdsLibrary({metadata,jobs,libraryRoot:path.join(root,'library'),record:{revision:1,enabled:true}});
  sync('opds.page 1',()=>opds.catalogue({page:1}));sync('opds.page 40',()=>opds.catalogue({page:40}));
  await watched('opds.open file lookup',()=>opds.openFile('job-9').catch(()=>{}));
 }
 if(wanted('library')){
  const library=path.join(root,'library');await mkdir(library,{recursive:true});
  await Promise.all(Array.from({length:10},(_,n)=>writeFile(path.join(library,`Benchmark Title ${n} - Issue ${n+1} - ${2019}-${pad(n+1)}.pdf`),'synthetic')));
  const scan=new LibraryScan({jobs,metadata,libraryRoot:library,readIdentity:async()=>'Title: Benchmark magazine\nPages: 90\n'});
  await watched('library.scan (records only)',async()=>{scan.request();await scan.running;});
  await watched('library.identify 10 files',()=>scan.identifyUntracked({limit:10}));
 }
 if(wanted('releases')){
  const catalogue=issues.map(({id,document})=>{const p=Number(document.editionId.slice(3));return {id,...document,publicationId:'pub-'+p,publicationTitle:'Benchmark Title '+p,publicationAliases:['Bench '+p],edition:'English',language:'en'};});
  sync('releases.match 200 against the catalogue',()=>{for(let n=0;n<200;n++)resolveRelease({title:`Benchmark Title ${n%publicationCount} - ${choose(['March','June'])} ${2019+n%6} [ENG / PDF]`,seeders:3},catalogue,{language:'en'});},3);
 }
 metadata.close();jobs.close();
}
result.memoryMB=+(process.memoryUsage().rss/1048576).toFixed(0);
await rm(root,{recursive:true,force:true,maxRetries:3});
if(options.json)await writeFile(options.json,JSON.stringify(result,null,1)+'\n');
console.table(result.ms);console.table(result.longestPauseMs);console.log({memoryMB:result.memoryMB});
