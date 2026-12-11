import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {readBoundedResponse} from '../src/bounded-response.mjs';

// Fetch only license/notice documents from repository commits recorded in restored packages.
// This gathers evidence; it does not grant redistribution approval.
const assets=JSON.parse(await readFile('dotnet/ArrBridge/obj/project.assets.json','utf8'));
const groups=new Map(),unresolved=[];
const tagEvidence={'IPAddressRange/6.3.0':{repo:'jsakamoto/ipaddressrange',commit:'db32a5642023b27c26af6ebd3b678271724a2fc5',tag:'v.6.3.0',basis:'Official upstream version tag; package does not declare a repository commit'}};
for(const [identity,entry] of Object.entries(assets.libraries)){
 if(entry.type!=='package')continue;
 const spec=entry.files.find(f=>f.endsWith('.nuspec'));
 const xml=await readFile('runtime/nuget/'+entry.path+'/'+spec,'utf8');
 const repository=xml.match(/<repository\b[^>]*\/>/)?.[0]||'';
 const url=repository.match(/url="([^"]+)"/)?.[1]||'',commit=repository.match(/commit="([^"]+)"/)?.[1]||'';
 const match=url.match(/^(?:https|git):\/\/github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?$/);
 if(!match||!/^[a-f0-9]{40}$/.test(commit)){
  if(tagEvidence[identity]){const known=tagEvidence[identity];groups.set(known.repo+'@'+known.commit,{...known,packages:[identity]});}
  else unresolved.push({package:identity,reason:'No pinned GitHub repository in package metadata'});
  continue;
 }
 const repo=match[1]+'/'+match[2],key=repo+'@'+commit;
 if(!groups.has(key))groups.set(key,{repo,commit,packages:[]});groups.get(key).packages.push(identity);
}
const output='licenses/upstream';await mkdir(output,{recursive:true});
const report={schemaVersion:1,createdAt:new Date().toISOString(),redistributionApproved:false,repositories:[],unresolved};
async function get(url){const response=await fetch(url,{headers:{'User-Agent':'Magarr-internal-notice-audit',Accept:'application/vnd.github+json'},redirect:'error',signal:AbortSignal.timeout(20000)});if(!response.ok)throw new Error('HTTP '+response.status);return readBoundedResponse(response,4*1024*1024);}
for(const group of groups.values()){
 const record={...group,files:[]};report.repositories.push(record);
 try{
  const tree=JSON.parse((await get(`https://api.github.com/repos/${group.repo}/git/trees/${group.commit}`)).toString('utf8'));
  const notices=tree.tree.filter(e=>e.type==='blob'&&/^(?:licen[cs]e|notice|copying|copyright|third[-_]?party[-_]?notices)(?:[._-].*)?$/i.test(e.path));
  if(!notices.length)record.error='No root license/notice files discovered; nested evidence needs review';
  for(const entry of notices){
   if(!/^[a-f0-9]{40}$/.test(entry.sha))throw new Error('Invalid Git blob identity');
   const blob=JSON.parse((await get(`https://api.github.com/repos/${group.repo}/git/blobs/${entry.sha}`)).toString('utf8'));
   if(blob.encoding!=='base64')throw new Error('Unsupported Git blob encoding');
   const bytes=Buffer.from(blob.content,'base64');
   const gitHash=createHash('sha1').update(Buffer.from('blob '+bytes.length+'\0')).update(bytes).digest('hex');
   if(gitHash!==entry.sha)throw new Error('Git notice content mismatch');
   const filename=entry.sha+'.txt';await writeFile(output+'/'+filename,bytes);
   record.files.push({sourcePath:entry.path,gitBlob:entry.sha,file:output+'/'+filename,sha256:createHash('sha256').update(bytes).digest('hex'),sourceUrl:`https://github.com/${group.repo}/blob/${group.commit}/${encodeURIComponent(entry.path)}`});
  }
 }catch(error){record.error=error.message;}
 console.log(JSON.stringify({repo:group.repo,packages:group.packages.length,files:record.files.length,error:record.error}));
 await writeFile(output+'/manifest.json',JSON.stringify(report,null,2)+'\n');
}
console.log(JSON.stringify({repositories:report.repositories.length,packagesWithoutPinnedRepository:unresolved.map(x=>x.package),redistributionApproved:false}));
