// The real add path (API, stores, retailer and title-source clients) in a temporary folder, with the
// retailer and the title source replaced by a mock on 127.0.0.1 that can be made slow, failing or absent.
// Used by the add tests, scripts/benchmark-add.mjs and the kill-and-restart test.
import http from 'node:http';
import path from 'node:path';
import {mkdir,rename,writeFile} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {createApi} from '../../src/api.mjs';
import {MetadataStore} from '../../src/metadata-store.mjs';
import {JobStore} from '../../src/jobs.mjs';
import {MonitorStore} from '../../src/monitor.mjs';
import {ProfileStore} from '../../src/profile-store.mjs';
import {TagStore} from '../../src/tags.mjs';
import {RootFolders} from '../../src/root-folders.mjs';
import {MagazineMetadata} from '../../src/magazine-metadata.mjs';
import {PublisherIssues} from '../../src/publisher-issues.mjs';
import {PublicationIssues} from '../../src/publication-issues.mjs';
import {PublicationDiscovery} from '../../src/publication-discovery.mjs';
import {AddTitleSearch} from '../../src/add-title-search.mjs';
import {MagazineAdd} from '../../src/magazine-add.mjs';
import {MagazineAddWorkflow} from '../../src/magazine-add-workflow.mjs';
import {ImportListDiscovery} from '../../src/import-list-discovery.mjs';

export const mockTitle=index=>'Mock Monthly '+index;
const slugOf=title=>title.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
const months=['January','February','March','April','May','June','July','August','September','October','November','December'];
// Pocketmags pages carry their data as a flat list of references (Nuxt payload).
function payload(page){const data=[];const pack=value=>{const index=data.length;data.push(null);data[index]=Array.isArray(value)?value.map(pack):value&&typeof value==='object'?Object.fromEntries(Object.entries(value).map(([key,item])=>[key,pack(item)])):value;return index;};pack(page);return '<script type="application/json" id="__NUXT_DATA__">'+JSON.stringify(data)+'</script>';}
function titlePage(title,id,issues){
 const slug=slugOf(title),cover=(label,n,latest)=>({kind:'issue',titleId:id,issueId:id*1000+n,issueName:label,href:latest?'/'+slug:'/'+slug+'/'+slugOf(label),...(latest?{onSaleDate:'2026-11-19',isLatest:true,isSpecial:false}:{})});
 return payload({route:'title',region:'gb',title:{id,slug,name:title,latestIssueId:id*1000,publisher:{name:'Mock Publisher'},languageCode:'en',issuesPerYear:12,closed:false},issue:{cover:cover(issues[0],0,true)},rails:{backIssues:{total:issues.length-1,covers:issues.slice(1).map((label,n)=>cover(label,n+1,false))},specialIssues:{total:0,covers:[]}}});
}
function searchPage(rows){return payload({titles:rows.map(row=>({kind:'title',titleId:row.id,titleName:row.title,href:'/'+slugOf(row.title)})),specialIssues:[],regularIssues:[]});}

// One mock for both remote sides. `retail` and `titles` are {mode:'ok'|'slow'|'error'|'reset'|'hang',delayMs}.
// Titles with an even number are listed by the retailer with `retailIssues` monthly issues; odd ones are not.
export async function startMockSources({port=0,titles=400,retailIssues=6}={}){
 const state={retail:{mode:'ok',delayMs:0},titles:{mode:'ok',delayMs:0},requests:[],open:new Set()};
 const issues=Array.from({length:retailIssues},(_,n)=>{const month=11-n;return months[(month%12+12)%12]+' '+(2026+Math.floor(month/12));});
 const listed=index=>index%2===0;
 const server=http.createServer(async(req,res)=>{
  const url=new URL(req.url,'http://mock'),kind=url.pathname==='/titles'?'titles':'retail',behaviour=state[kind];
  state.requests.push({kind,path:url.pathname+url.search,at:Date.now()});
  if(behaviour.mode==='reset'){req.socket.destroy();return;}
  if(behaviour.mode==='hang')return;
  if(behaviour.delayMs||behaviour.mode==='slow')await delay(behaviour.delayMs||10000);
  if(res.destroyed)return;
  if(behaviour.mode==='error'){res.writeHead(500,{'Content-Type':'text/plain'});res.end('mock failure');return;}
  if(kind==='titles'){
   const wanted=(url.searchParams.get('query')||'').toLowerCase(),rows=[];
   for(let index=0;index<titles&&rows.length<500;index++){const title=mockTitle(index);if(title.toLowerCase().includes(wanted))rows.push({id:'mock-'+index,title,publisher:'Mock Publisher',language:'en',country:'GB',frequency:'Monthly',firstYear:1990});}
   res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({items:rows}));return;
  }
  if(url.pathname==='/search/results'){
   const wanted=(url.searchParams.get('term')||'').toLowerCase(),rows=[];
   for(let index=0;index<titles&&rows.length<50;index++){const title=mockTitle(index);if(listed(index)&&title.toLowerCase().includes(wanted))rows.push({id:index+1,title});}
   res.writeHead(200,{'Content-Type':'text/html'});res.end(searchPage(rows));return;
  }
  const match=/^\/mock-monthly-(\d+)$/.exec(url.pathname),index=match?Number(match[1]):-1;
  if(index<0||index>=titles||!listed(index)){res.writeHead(404);res.end();return;}
  res.writeHead(200,{'Content-Type':'text/html'});res.end(titlePage(mockTitle(index),index+1,issues));
 });
 server.on('connection',socket=>{state.open.add(socket);socket.on('close',()=>state.open.delete(socket));});
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',resolve);});
 return {origin:'http://127.0.0.1:'+server.address().port,state,listed,retailIssues:issues,
  set(kind,mode,delayMs=0){state[kind]={mode,delayMs};},
  async close(){for(const socket of state.open)socket.destroy();await new Promise(resolve=>server.close(resolve));}};
}

// A library of `publications` magazines with `issuesEach` issues, every magazine monitored.
export function seedLibrary({metadata,monitors,profiles},{publications=2000,issuesEach=20}={}){
 const evidence={provider:'benchmark',record:'synthetic',retrievedAt:'2026-01-01T00:00:00.000Z'},records=[];
 for(let p=0;p<publications;p++){
  records.push({kind:'publication',id:'lib-pub-'+p,document:{title:'Library Title '+p,aliases:[],publisher:'Publisher '+p%40,status:'local-created'}});
  records.push({kind:'edition',id:'lib-ed-'+p,document:{publicationId:'lib-pub-'+p,label:'English',language:'en',market:null,issn:null,issnL:null,status:'source-reviewed'}});
  for(let i=0;i<issuesEach;i++){const month=2025*12+i,coverDate=Math.floor(month/12)+'-'+String(month%12+1).padStart(2,'0');records.push({kind:'issue',id:'lib-issue-'+p+'-'+i,document:{editionId:'lib-ed-'+p,number:String(i+1),volume:null,coverDate,coverLabel:months[month%12]+' '+Math.floor(month/12),datePrecision:'month',releaseDate:null,releaseDateStatus:'unknown',summary:'',kind:'regular',status:'publisher-verified'}});}
 }
 for(let at=0;at<records.length;at+=5000)metadata.insertBatch(records.slice(at,at+5000),evidence);
 monitors.db.exec('BEGIN IMMEDIATE');
 for(let p=0;p<publications;p++)monitors.configurePublication({editionId:'lib-ed-'+p,enabled:true,mode:p%4?'latest':'all',query:'Library Title '+p,profileId:'magazine-pdf',protocol:'auto'},metadata,profiles);
 monitors.db.exec('COMMIT');
 monitors.reconcilePublications(metadata,profiles,[]);
 return {publications,issues:publications*issuesEach};
}

// Everything the add path needs, wired as scripts/start-server.mjs wires it. `retailOrigin` and `titleOrigin`
// are the mock's origin, or an address nothing listens on for "absent". The retailer clients space their requests
// two seconds apart and give up after twelve; `speed` shortens the spacing and `sourceTimeoutMs` the giving up, so a
// test does not have to sit through them.
export async function createAddStack({root,retailOrigin,titleOrigin=retailOrigin,token='t'.repeat(64),rootPersistDelayMs=0,rootFirstPersistDelayMs=0,workflowOptions={},speed=1,sourceTimeoutMs=0}={}){
 await mkdir(path.join(root,'runtime'),{recursive:true});await mkdir(path.join(root,'library'),{recursive:true});await mkdir(path.join(root,'downloads'),{recursive:true});
 const metadata=new MetadataStore(path.join(root,'runtime','metadata.sqlite')),jobs=new JobStore(path.join(root,'runtime','magarr.sqlite')),monitors=new MonitorStore(path.join(root,'runtime','monitors.sqlite')),profiles=new ProfileStore(path.join(root,'runtime','profiles.sqlite')),tags=new TagStore(metadata);
 const retailFetch=(url,options={})=>fetch(String(url).replace('https://pocketmags.com',retailOrigin),sourceTimeoutMs?{...options,signal:AbortSignal.timeout(sourceTimeoutMs)}:options);
 const began=Date.now(),clock=()=>began+(Date.now()-began)*speed,sleep=ms=>delay(ms/speed);
 const rootFile=path.join(root,'runtime','root-folders.json');let stored;try{stored=JSON.parse(await (await import('node:fs/promises')).readFile(rootFile,'utf8'));}catch{stored={revision:1,items:[{id:'root-library',path:path.join(root,'library'),label:'Library'}],assignments:[],librarySeeded:true};}
 // The real store checks who may open its folder with PowerShell on its first write, which takes one to three seconds.
 let persisted=0;const rootFolders=new RootFolders({libraryRoot:path.join(root,'library'),downloadRoot:path.join(root,'downloads'),metadata,jobs,record:stored,persist:async record=>{const wait=persisted++?rootPersistDelayMs:rootFirstPersistDelayMs||rootPersistDelayMs;if(wait)await delay(wait);await writeFile(rootFile+'.new',JSON.stringify(record));await rename(rootFile+'.new',rootFile);}});
 const magazineMetadata=await MagazineMetadata.fromRoot({root,metadata,jobs,provider:new PublisherIssues({fetcher:retailFetch,clock})});
 const publicationIssues=new PublicationIssues({fetcher:retailFetch,clock}),publicationDiscovery=new PublicationDiscovery({fetcher:retailFetch,clock,sleep,record:{settings:{enabledGoogleBooks:false}}});
 const metadataServer={available:()=>true,searchTitles:async query=>(await fetch(titleOrigin+'/titles?query='+encodeURIComponent(query),{signal:AbortSignal.timeout(6000)})).json(),searchMany:async queries=>Promise.all(queries.map(query=>metadataServer.searchTitles(query)))};
 const addTitleSearch=new AddTitleSearch({metadataServer,titleDatabase:null,titleCovers:null,metadata,publicationDiscovery});
 const registered=[],covers={register:async(publicationId,url)=>{registered.push({publicationId,url});},source:async()=>null};
 const magazineAdd=new MagazineAdd({tags,discovery:addTitleSearch,retailDiscovery:publicationDiscovery,publicationIssues,metadata,profiles,rootFolders,libraryRoot:path.join(root,'library'),paceMs:Math.max(5,500/speed)});
 const magazineAddWorkflow=await MagazineAddWorkflow.fromRoot(root,{tags,covers,drafts:magazineAdd,metadata,monitors,profiles,jobs,magazineMetadata,rootFolders,...workflowOptions});
 const importListDiscovery=new ImportListDiscovery({drafts:magazineAdd,workflow:magazineAddWorkflow,profiles,rootFolders});
 const server=createApi({metadata,jobs,monitors,profiles,token,rootFolders,magazineAdd,magazineAddWorkflow,magazineMetadata,publicationDiscovery,publicationIssues,addTitleSearch,covers,settings:{},uiSettings:{system:async()=>({disks:[]})}});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 return {root,token,port:server.address().port,server,metadata,jobs,monitors,profiles,tags,rootFolders,magazineMetadata,publicationIssues,publicationDiscovery,addTitleSearch,magazineAdd,magazineAddWorkflow,importListDiscovery,covers:registered,
  async close(){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await magazineAddWorkflow.stop?.();await magazineMetadata.close();magazineAddWorkflow.close();for(const store of [monitors,profiles,jobs,metadata])(store.close?store:store.db).close();}};
}

// A keep-alive API caller that also times each call.
export function apiCaller({port,token}){
 const agent=new http.Agent({keepAlive:true,maxSockets:16});
 const call=(method,route,body)=>new Promise((resolve,reject)=>{
  const started=performance.now(),text=body===undefined?null:JSON.stringify(body);
  const req=http.request({host:'127.0.0.1',port,path:'/api/v1/'+route,method,agent,headers:{authorization:'Bearer '+token,...(text?{'content-type':'application/json','content-length':Buffer.byteLength(text)}:{})}},response=>{
   const parts=[];response.on('data',part=>parts.push(part));response.on('error',reject);
   response.on('end',()=>{const raw=Buffer.concat(parts).toString();let data=null;try{data=JSON.parse(raw);}catch{}resolve({status:response.statusCode,data,bytes:raw.length,ms:performance.now()-started});});
  });
  req.on('error',reject);req.end(text||undefined);
 });
 return {get:route=>call('GET',route),post:(route,body)=>call('POST',route,body),send:call,close:()=>agent.destroy()};
}
