import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
const raw=await readFile('assessment/private/mam-searches.json','utf8'),snapshot=JSON.parse(raw.replace(/^\uFEFF/,''));
const groups=snapshot.filter(g=>Array.isArray(g.samples)&&g.samples.length),seen=new Set(),cases=[];
// Round robin samples cover the queried titles without copying private URLs or source identifiers.
for(let offset=0;cases.length<120&&offset<100;offset++)for(const group of groups){
 if(cases.length>=120)break;const row=group.samples[offset];if(!row)continue;
 const id=createHash('sha256').update(String(row.title)).digest('hex');if(seen.has(id))continue;seen.add(id);
 cases.push({id,query:group.query,release:{title:row.title,size:row.size??null,seeders:row.seeders??null},expected:null,labelEvidence:null});
}
const dataset={schemaVersion:1,split:'development',heldOut:false,sourceDigest:createHash('sha256').update(raw).digest('hex'),reason:'This historical search snapshot has already been used during development. It cannot establish held-out accuracy.',cases};
await mkdir('assessment/private/benchmark',{recursive:true});
await writeFile('assessment/private/benchmark/development-unlabelled.json',JSON.stringify(dataset,null,2),{flag:'wx'});
console.log(JSON.stringify({cases:cases.length,heldOut:false,labelled:0,privateLinksCopied:false}));
