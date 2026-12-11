import {setTimeout as delay} from 'node:timers/promises';
import {mkdir,writeFile} from 'node:fs/promises';
import {PublicationDiscovery} from '../src/publication-discovery.mjs';
import {PublicationIssues} from '../src/publication-issues.mjs';

// Explicit read-only pilot: public title search and HTML metadata only.
const queries=['Birdwatch','BBC History','National Geographic','PC Gamer','New Scientist','The Economist'];
const requests=[];let lastStart=0;
const fetcher=async(url,options)=>{
 await delay(Math.max(0,2100-(Date.now()-lastStart)));
 lastStart=Date.now();requests.push({url:String(url),startedAt:new Date(lastStart).toISOString()});
 return fetch(url,options);
};
const discovery=new PublicationDiscovery({fetcher}),issues=new PublicationIssues({fetcher});
const report={startedAt:new Date().toISOString(),mode:'read-only-public-metadata',minimumRequestIntervalMs:2100,queries:[],requests};
for(const query of queries){
 const row={query};report.queries.push(row);
 try{
  await delay(2100);
  row.search=await discovery.search({query});
  row.previews=[];
  // Select actual retailer title records; multiple editions stay separate.
  const candidates=row.search.items.filter(item=>item.source==='Pocketmags');
  row.candidateCount=candidates.length;row.previewLimit=6;
  for(const candidate of candidates.slice(0,row.previewLimit)){
   await delay(2100);
   const item={candidate};row.previews.push(item);
   try{item.preview=await issues.preview({sourceUrl:candidate.sourceUrl});}catch(error){item.error={code:error.code||'request_failed',status:error.status||null};}
  }
 }catch(error){row.error={code:error.code||'request_failed',status:error.status||null};}
 console.log(JSON.stringify({query,candidates:row.candidateCount,previews:row.previews?.map(x=>({title:x.candidate.title,label:x.preview?.latestIssue.coverLabel,onSaleDate:x.preview?.latestIssue.onSaleDate,backReturned:x.preview?.backIssues.items.length,backTotal:x.preview?.backIssues.total,error:x.error})),errors:row.search?.errors||row.error}));
 await mkdir('tmp',{recursive:true});await writeFile('tmp/metadata-newsstand-pilot.json',JSON.stringify(report,null,2));
}
report.finishedAt=new Date().toISOString();await writeFile('tmp/metadata-newsstand-pilot.json',JSON.stringify(report,null,2));
