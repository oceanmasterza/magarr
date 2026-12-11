import path from 'node:path';
import {mkdir,mkdtemp,stat,writeFile} from 'node:fs/promises';
import {JobStore} from '../src/jobs.mjs';
import {MetadataStore} from '../src/metadata-store.mjs';
import {SabWorker} from '../src/sab-worker.mjs';
import {SabClient,localSabConfig} from '../src/usenet.mjs';
import {loadRuntimeConfig} from '../src/config.mjs';
import {sha256} from '../src/importer.mjs';
const root=path.resolve('.'),settings=await loadRuntimeConfig(root);
const original=new JobStore(path.join(root,'runtime/magarr.sqlite'));
const job=original.all().find(j=>j.protocol==='usenet'&&j.state==='imported');original.close();if(!job)throw new Error('No imported SAB pilot job');
const source=job.import.source,destination=job.import.destination,expected=job.import.sha256;
const before={source:await stat(source),destination:await stat(destination)};
await mkdir('runtime/test',{recursive:true});const directory=await mkdtemp(path.join(root,'runtime/test/live-sab-worker-'));
const jobs=new JobStore(path.join(directory,'jobs.sqlite')),metadata=new MetadataStore(path.join(root,'runtime/metadata.sqlite'));
try{
 jobs.save({...job,state:'importing',importDestination:destination,import:undefined},'Isolated completed-job reconciliation test');
 const client=new SabClient(await localSabConfig());
 // Expose read-only methods only. No submit, category update or cleanup capability.
 const sab={queue:()=>client.queue(),history:()=>client.history()};
 await new SabWorker({jobs,metadata,sab,root,pdfinfo:settings.pdfinfo}).tick();
 const result=jobs.get(job.id);if(result.state!=='imported')throw new Error(`Worker did not reconcile: ${result.workerError||result.state}`);
 if(!result.import.alreadyImported||await sha256(source)!==expected||await sha256(destination)!==expected||(await stat(source)).mtimeMs!==before.source.mtimeMs||(await stat(destination)).mtimeMs!==before.destination.mtimeMs)throw new Error('Import preservation verification failed');
 const evidence={checkedAt:new Date().toISOString(),issueId:job.issueId,state:result.state,reusedExistingCopy:true,sourceUnchanged:true,destinationUnchanged:true,sha256:expected,pages:result.import.pages,clientOperations:['queue-read','history-read']};
 await writeFile(path.join(root,'runtime/sab-worker-validation.json'),JSON.stringify(evidence,null,2));console.log(JSON.stringify(evidence,null,2));
}finally{jobs.close();metadata.close();}
