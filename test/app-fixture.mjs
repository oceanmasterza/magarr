import {Readable} from 'node:stream';
import {randomUUID} from 'node:crypto';
import {createApi} from '../src/api.mjs';
import {defaultProfile} from '../src/quality.mjs';

// Exercise the real HTTP handler and deployment snapshot without opening a socket.
export function fixtureRequests(options){
 const token=randomUUID();
 const server=createApi({...options,token});
 const [handle]=server.listeners('request');
 return async(url,method='GET',body=null)=>{
  const request=Object.assign(Readable.from(body?[Buffer.from(body)]:[]),{
   url,method,headers:{host:'localhost:443','content-type':'application/json',authorization:'Bearer '+token},
   socket:{localPort:443,remoteAddress:'127.0.0.1',encrypted:true}
  });
  const result={headers:{}};
  await handle(request,{
   writeHead(status,headers){result.status=status;Object.assign(result.headers,headers);},
   setHeader(key,value){result.headers[key]=value;},
   end(bytes){result.body=bytes;}
  });
  return result;
 };
}

export function magazineFixture(){
 const publication=['Atlas','Beacon','Chronicle','Delta'].map((title,index)=>({id:'pub'+index,document:{title,aliases:[]}}));
 const edition=publication.map(({id},index)=>({id:'ed'+index,document:{publicationId:id,label:'English'}}));
 const issue=Array.from({length:36},(_,index)=>({
  id:'issue'+index,document:{editionId:'ed'+(index%3),coverLabel:'Issue '+index,number:String(index),
   status:'publisher-verified',kind:'regular',coverDate:index===1?'2026-11-30':'2026-12-14',datePrecision:'day'}
 }));
 const records={publication,edition,issue};
 const parent={editionId:'ed0',enabled:true,revision:2,selectedIssueIds:['issue0','issue3','issue6'],protocol:'auto'};
 const children=issue.map(({id},index)=>({
  issueId:id,enabled:index!==9,revision:1,protocol:'auto',profileId:'magazine-pdf',query:'Atlas '+index,
  intervalMinutes:360,...(index%3===0?{parentEditionId:'ed0',parentRevision:index===6?1:2}:{})
 }));
 const imported={id:'copy',issueId:'issue0',state:'imported',title:'Atlas 0',protocol:'manual',
  import:{size:1024,sha256:'a'.repeat(64),destination:'fixture.pdf',pages:40}};
 const jobs=[imported,{...imported,id:'second-copy'},{id:'active',issueId:'issue1',protocol:'torrent',state:'downloading',title:'Beacon 1'}];
 const queued=[],searches=[],scans=[];
 const request=fixtureRequests({
  settings:{urlBase:'/app'},
  metadata:{list:kind=>records[kind],get:(kind,id)=>records[kind].find(item=>item.id===id)},
  jobs:{all:()=>jobs},profiles:{list:()=>[{revision:1,document:defaultProfile}]},
  sessions:{},passwordAuth:{options:()=>({passwordEnabled:true})},
  monitors:{
   list:()=>children,publications:()=>[parent],
   queueMissingSearches:ids=>{queued.push(...ids);return {queued:ids,skipped:[]};}
  },
  search:{search:input=>{searches.push(input);return {items:[],results:[]};}},
  libraryScan:{
   status:()=>({state:'complete',items:[{relativePath:'untracked.pdf',status:'untracked'}]}),
   request:trigger=>{scans.push(trigger);return {state:'running',items:[]};}
  },
  rootFolders:{status:()=>({items:[],assignments:[]})},
  downloadProgress:{status:()=>({items:[{jobId:'active',percent:42,speedBytesPerSecond:1024,etaSeconds:30,client:'Fixture'}]})},
  magazineAdd:{prepare:()=>({alreadyAdded:true,existingPublicationId:'pub0'})},
  rss:{settings:()=>({enabled:false,intervalMinutes:30,status:'disabled'})}
 });
 return {request,queued,searches,scans};
}
