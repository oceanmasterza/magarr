// Measures the real API over a real socket against a synthetic library in a temporary folder.
// Usage: node scripts/benchmark-app.mjs [--issues 6000] [--rounds 8] [--json result.json] [--only name]
import http from 'node:http';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {monitorEventLoopDelay,performance} from 'node:perf_hooks';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {parseArgs} from 'node:util';
import {createApi} from '../src/api.mjs';
import {MetadataStore} from '../src/metadata-store.mjs';
import {JobStore} from '../src/jobs.mjs';
import {MonitorStore} from '../src/monitor.mjs';
import {ProfileStore} from '../src/profile-store.mjs';
import {SystemLog} from '../src/system-log.mjs';
import {AcquisitionHistory} from '../src/acquisition-history.mjs';
import {buildBacklog} from '../src/backlog.mjs';
import {matcher} from '../src/telegram-matches.mjs';

const {values:options}=parseArgs({options:{issues:{type:'string',default:'6000'},rounds:{type:'string',default:'8'},json:{type:'string'},only:{type:'string'}}});
const issueCount=Number(options.issues),rounds=Number(options.rounds);
const root=await mkdtemp(path.join(tmpdir(),'magarr-bench-')),token='b'.repeat(64),timings={};
const time=(name,work)=>{const started=performance.now(),value=work();timings[name]=performance.now()-started;return value;};
const evidence={provider:'benchmark',record:'synthetic',retrievedAt:'2026-01-01T00:00:00.000Z'};
const pad=value=>String(value).padStart(2,'0');

const metadata=new MetadataStore(path.join(root,'metadata.sqlite')),jobs=new JobStore(path.join(root,'magarr.sqlite'));
const monitors=new MonitorStore(path.join(root,'monitors.sqlite')),profiles=new ProfileStore(path.join(root,'profiles.sqlite'));
const systemLog=new SystemLog(jobs.db,{});
const publications=Math.max(1,Math.round(issueCount/70)),records=[];
for(let p=0;p<publications;p++){
 records.push({kind:'publication',id:'pub-'+p,document:{title:'Benchmark Title '+p,aliases:['Bench '+p],publisher:'Publisher '+p%40}});
 records.push({kind:'edition',id:'ed-'+p,document:{publicationId:'pub-'+p,label:'English',language:'en'}});
}
for(let i=0;i<issueCount;i++){
 const slot=Math.floor(i/publications),coverDate=2019+Math.floor(slot/12)+'-'+pad(slot%12+1);
 records.push({kind:'issue',id:'issue-'+i,document:{editionId:'ed-'+i%publications,number:String(slot+1),coverDate,coverLabel:coverDate,datePrecision:'month',kind:'regular',status:'publisher-verified'}});
}
time('store.insertBatch',()=>metadata.insertBatch(records,evidence));
const jobCount=Math.round(issueCount/8);
time('jobs.save',()=>{for(let j=0;j<jobCount;j++){
 const imported=j%20!==0,job={id:'job-'+j,issueId:'issue-'+j*3,protocol:j%2?'usenet':'torrent',title:'Benchmark release '+j,state:imported?'imported':'attention',formats:['pdf']};
 if(imported)job.import={size:4e7,sha256:String(j).padStart(64,'0'),destination:'library/'+j+'.pdf',pages:90,importedAt:evidence.retrievedAt};
 jobs.save(job,'Synthetic job');
}});
const server=createApi({metadata,jobs,monitors,profiles,systemLog,token,acquisitionHistory:new AcquisitionHistory({jobs,metadata}),
 rootFolders:{status:()=>({items:[],assignments:[]})},settings:{}});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const port=server.address().port,agent=new http.Agent({keepAlive:true,maxSockets:8});
const request=(route,headers={})=>new Promise((resolve,reject)=>{
 const started=performance.now(),req=http.get({host:'127.0.0.1',port,path:route,agent,headers:{authorization:'Bearer '+token,'accept-encoding':'gzip, br',...headers}},response=>{
  let bytes=0;response.on('data',chunk=>{bytes+=chunk.length;});response.on('error',reject);
  response.on('end',()=>resolve({status:response.statusCode,bytes,ms:performance.now()-started,etag:response.headers.etag}));
 });
 req.on('error',reject);
});
const quantile=(sorted,q)=>sorted[Math.min(sorted.length-1,Math.floor(sorted.length*q))];
const routes={publications:'publications',editions:'editions',issues:'issues',backlog:'backlog',jobs:'jobs',monitors:'monitors','publication-monitors':'publication-monitors',
 'cutoff-unmet':'cutoff-unmet',calendar:'calendar.ics',coverage:'metadata-coverage?publicationId=pub-1',history:'acquisition-history?pageSize=50',status:'status'};
const result={node:process.version,issues:issueCount,publications,jobs:jobCount,routes:{},page:{},components:timings};
for(const [name,route] of Object.entries(routes)){
 if(options.only&&options.only!==name)continue;
 const samples=[];let last;
 for(let n=0;n<rounds+1;n++){last=await request('/api/v1/'+route);if(n)samples.push(last.ms);}
 samples.sort((a,b)=>a-b);result.routes[name]={status:last.status,kB:+(last.bytes/1024).toFixed(1),p50:+quantile(samples,.5).toFixed(2),p95:+quantile(samples,.95).toFixed(2)};
}
if(!options.only){
 // The screen load: the page, everything it links, and every module those import.
 const text=route=>new Promise((resolve,reject)=>http.get({host:'127.0.0.1',port,path:route},response=>{const parts=[];response.on('data',part=>parts.push(part));response.on('end',()=>resolve(Buffer.concat(parts).toString()));}).on('error',reject));
 const seen=new Set(['/']),pending=['/'];
 while(pending.length){const route=pending.pop(),source=await text(route);
  const links=route==='/'?[...source.matchAll(/(?:href|src)="(\/[^"]+)"/g)]:/\.m?js/.test(route)?[...source.matchAll(/(?:from\s*|import\s*\(?\s*)['"](\.{0,2}\/[^'"]+)['"]/g)]:[];
  for(const [,link] of links){const next=new URL(link,'http://x'+route);const target=next.pathname+next.search;if(!seen.has(target)){seen.add(target);pending.push(target);}}
 }
 const load=async tags=>{const started=performance.now(),items=await Promise.all([...seen].map(async route=>[route,await request(route,tags?.get(route)?{'if-none-match':tags.get(route)}:{})]));
  return {items,summary:{requests:items.length,failed:items.filter(([,r])=>r.status>=400).length,kB:+(items.reduce((sum,[,r])=>sum+r.bytes,0)/1024).toFixed(1),ms:+(performance.now()-started).toFixed(1)}};};
 const first=await load();result.page.first=first.summary;result.page.repeat=(await load(new Map(first.items.map(([route,r])=>[route,r.etag])))).summary;
 // How long unrelated requests wait while a browser opens the busiest screen.
 const delay=monitorEventLoopDelay({resolution:5});delay.enable();
 for(let n=0;n<5;n++)await Promise.all(['publications','editions','issues','monitors','jobs','backlog'].map(route=>request('/api/v1/'+route)));
 delay.disable();result.page.eventLoopMaxMs=+(delay.max/1e6).toFixed(1);
 const issues=metadata.list('issue'),backlog=buildBacklog({issues,editions:metadata.list('edition'),publications:metadata.list('publication'),jobs:jobs.all(),monitors:[]});
 const match=matcher(backlog,issues);time('telegram.match 5000 names',()=>{for(let n=0;n<5000;n++)match(`Benchmark Title ${n%publications} - ${2019+n%6}-${pad(n%12+1)}.pdf`);});
}
for(const name of Object.keys(timings))timings[name]=+timings[name].toFixed(1);
result.memoryMB=+(process.memoryUsage().rss/1048576).toFixed(0);
agent.destroy();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));
for(const store of [metadata,jobs,monitors,profiles])(store.close?store:store.db).close();
await rm(root,{recursive:true,force:true});
if(options.json)await writeFile(options.json,JSON.stringify(result,null,1)+'\n');
console.table(result.routes);console.log(result.page);console.table(result.components);console.log({memoryMB:result.memoryMB});
