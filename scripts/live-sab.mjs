import { DatabaseSync } from 'node:sqlite';
import { readFile,writeFile,mkdir,readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { NewznabClient,SabClient,localSabConfig } from '../src/usenet.mjs';
import { JobStore } from '../src/jobs.mjs';
import { inspectPdf,verifiedCopy,sha256 } from '../src/importer.mjs';
import { previewPath } from '../src/matcher.mjs';
const root=fileURLToPath(new URL('../',import.meta.url)),runtime=path.join(root,'runtime');
const readJson=async f=>JSON.parse((await readFile(f,'utf8')).replace(/^\uFEFF/,''));
const mode=process.argv[2]||'status';if(!['prepare','submit','poll','status'].includes(mode))throw new Error('Invalid action');
const sab=new SabClient(await localSabConfig()),store=new JobStore(path.join(runtime,'magarr.sqlite'));
try{
  if(mode==='prepare'){
    if(!store.all().some(j=>j.issueId==='magpi-en-137'&&j.protocol==='usenet')){
      const rows=await readJson(path.join(runtime,'magpi-nzb-candidates.json'));
      const release=rows.find(r=>r.query==='MagPi 137')?.items.find(r=>r.title==='The.MagPi-Issue.137.[Jan.2024].TruePDF');
      if(!release)throw new Error('Identified issue 137 release missing; requires review');
      const id='nzb-'+createHash('sha256').update(release.guid).digest('hex');
      const db=new DatabaseSync('C:/ProgramData/Sonarr/sonarr.db',{readOnly:true});
      const settings=JSON.parse(db.prepare('SELECT Settings FROM Indexers WHERE Name=?').get('NZBgeek').Settings);db.close();
      const bytes=await new NewznabClient(settings).getNzb(release),nzbPath=path.join(runtime,id+'.nzb');
      await writeFile(nzbPath,bytes,{flag:'wx'}).catch(error=>{if(error.code!=='EEXIST')throw error;});
      store.save({id,protocol:'usenet',issueId:'magpi-en-137',title:release.title,name:`Magarr-magpi-en-137-${id.slice(4,16)}`,state:'prepared',nzbPath,createdAt:new Date().toISOString()},'NZB prepared for publisher-identified issue 137');
    }
  }
  const queue=await sab.queue(),history=await sab.history();
  for(const job of store.all().filter(j=>j.protocol==='usenet')){
    let queued=queue.slots?.find(x=>x.nzo_id===job.clientId||x.filename===job.name);
    let completed=history.slots?.find(x=>x.nzo_id===job.clientId||x.name===job.name);
    if(mode==='submit'&&job.state==='prepared'&&!queued&&!completed){
      const target=path.join(root,'downloads','sab-complete');await mkdir(target,{recursive:true});await sab.ensurePilotCategory(target);
      job.state='submitting';store.save(job,'SAB submission intent');
      const result=await sab.submit(await readFile(job.nzbPath),job.name);
      if(!result.nzo_ids?.[0])throw new Error('SAB submission outcome uncertain; do not resubmit');
      job.clientId=result.nzo_ids[0];job.state='downloading';store.save(job,'SAB job acknowledged');
    }
    if((queued||completed)&&!job.clientId){job.clientId=(queued||completed).nzo_id;store.save(job,'Reconciled SAB job by deterministic name');}
    if(mode==='poll'&&completed){
      job.clientStatus=completed.status;
      if(completed.status==='Failed'){
        job.state='failed';job.failure={message:completed.fail_message,stageLog:completed.stage_log};store.save(job,'Upstream failure retained; no deletion');
      }else if(completed.status==='Completed'&&job.state!=='imported'){
        const storage=completed.storage,pdfs=[];
        const scan=async(directory,depth=0)=>{if(depth>6)throw new Error('Unexpected extraction depth');for(const entry of await readdir(directory,{withFileTypes:true})){if(entry.isSymbolicLink())continue;const f=path.join(directory,entry.name);if(entry.isDirectory())await scan(f,depth+1);else if(entry.isFile()&&/\.pdf$/i.test(entry.name))pdfs.push(f);}};
        await scan(storage);if(pdfs.length!==1)throw new Error('Completed SAB job requires per-file review');
        const issue=(await readJson(path.join(root,'data/verified-issues.json'))).issues.find(i=>i.id===job.issueId);
        const source=pdfs[0],sourceHash=await sha256(source);
        // Preserve the independently acquired variant; never overwrite the torrent copy.
        const destination=previewPath(path.join(root,'library'),'Raspberry Pi Official Magazine',{...issue,id:issue.id+'-'+sourceHash});
        job.state='importing';store.save(job,'SAB verified-copy intent');
        job.import=await verifiedCopy({source,destination,libraryRoot:path.join(root,'library'),inspect:f=>inspectPdf(f,process.env.MAGARR_PDFINFO)});
        job.state='imported';store.save(job,'SAB PDF copied and verified; originals retained');
      }
    }
    console.log(JSON.stringify({issueId:job.issueId,protocol:'usenet',state:job.state,clientId:job.clientId,clientStatus:completed?.status||queued?.status||null,remainingMB:queued?.mbleft,import:job.import||null,failure:job.failure||null}));
  }
  await writeFile(path.join(runtime,'live-sab-evidence.json'),JSON.stringify(store.all().filter(j=>j.protocol==='usenet'),null,2));
}finally{store.close();}
