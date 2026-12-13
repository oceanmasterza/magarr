import {readSabSnapshots,sabRowsForJob} from './client-routing.mjs';
import {writeMetadataSidecars} from './metadata-sidecars.mjs';
import {importExtraFiles} from './extra-file-import.mjs';
import {inspectDocument,supportedDocument,documentFormat} from './document-inspection.mjs';
import {readdir,realpath,stat} from 'node:fs/promises';
import path from 'node:path';
import {inspectPdf,verifiedCopy,isWithin,sha256} from './importer.mjs';
import {previewPath} from './matcher.mjs';
import {mapSourcePath} from './path-mapping.mjs';
import {sabFailureCode} from './job-diagnostics.mjs';
import {recordUsenetFailure} from './usenet-failure.mjs';
import {checkPayloadPolicy} from './payload-policy.mjs';
export class SabWorker {
  constructor({jobs,sab,metadata,root,pdfinfo,rarInspector=null,minimumFreeSpaceMiB=1024,metadataSidecars=false,namingTemplate=null,sourceMappings=[],clock=Date.now,downloadClients=null,extraFiles=null,blocklist=null,monitors=null,failedPolicy={}}){Object.assign(this,{rarInspector,metadataSidecars,minimumFreeSpaceMiB,jobs,sab,metadata,root,pdfinfo,namingTemplate,sourceMappings,clock,downloadClients,extraFiles,blocklist,monitors,failedPolicy});this.running=null;this.timer=null;}
  tick(){if(this.running)return this.running;this.running=this.run().finally(()=>{this.running=null;});return this.running;}
  async run(){
    const pending=this.jobs.all().filter(j=>j.protocol==='usenet'&&['submitting','downloading','importing'].includes(j.state)&&!(j.nextAttemptAt>this.clock()));if(!pending.length)return;
    if(this.downloadClients){const snapshots=await readSabSnapshots({registry:this.downloadClients,jobs:pending});for(const snapshot of snapshots){if(snapshot.error){for(const job of snapshot.jobs)this.failure(job,'sab-unavailable');continue;}await this.process(snapshot.jobs,snapshot.queue,snapshot.history,snapshot);}return;}
    let queue,history;
    try{[queue,history]=await Promise.all([this.sab.queue(),this.sab.history()]);}catch{for(const job of pending)this.failure(job,'sab-unavailable');return;}
    await this.process(pending,queue,history);
  }
  async process(pending,queue,history,snapshot=null){
    for(const job of pending){try{
      const matches=(rows,nameKey)=>rows?.filter(x=>job.clientId?x.nzo_id===job.clientId:x[nameKey]===job.name)||[];
      const {queued,completed}=snapshot?sabRowsForJob(snapshot,job):{queued:matches(queue.slots,'filename'),completed:matches(history.slots,'name')};
      if(queued.length>1||completed.length>1)throw new Error('ambiguous-client-job');
      const item=completed[0]||queued[0];if(!item)throw new Error('client-job-missing');
      if(!job.clientId){job.clientId=item.nzo_id;this.jobs.save(job,'SAB job reconciled by deterministic name');}
      if(completed[0]?.status==='Failed'){job.state='failed';job.workerError=sabFailureCode(item.fail_message);job.failure={message:item.fail_message,stageLog:item.stage_log};this.jobs.save(job,'Usenet failure retained; no job or source deletion');recordUsenetFailure({job,jobs:this.jobs.all(),blocklist:this.blocklist,monitors:this.monitors,failedPolicy:this.failedPolicy,clock:this.clock,reason:item.fail_message||'Usenet download failed'});continue;}
      if(completed[0]?.status!=='Completed'){if(job.state==='submitting'){job.state='downloading';this.jobs.save(job,'SAB submission reconciled');}continue;}
      const base=await realpath(mapSourcePath(job.downloadRoot||path.join(this.root,'downloads','sab-complete'),this.sourceMappings)),storage=await realpath(mapSourcePath(item.storage,this.sourceMappings));
      if(!isWithin(base,storage))throw new Error('storage-outside-download-root');
      const pdfs=[];let entries=0;
      const scan=async(dir,depth=0)=>{if(depth>6)throw new Error('payload-requires-review');for(const entry of await readdir(dir,{withFileTypes:true})){if(++entries>1000)throw new Error('payload-requires-review');if(entry.isSymbolicLink())throw new Error('payload-requires-review');const filename=path.join(dir,entry.name),resolved=await realpath(filename);if(!isWithin(storage,resolved))throw new Error('storage-outside-download-root');if(entry.isDirectory())await scan(resolved,depth+1);else if(entry.isFile()&&supportedDocument(entry.name))pdfs.push(resolved);}};
      await scan(storage);if(pdfs.length!==1)throw new Error('payload-requires-review');
      const issue=this.metadata.get('issue',job.issueId),edition=issue&&this.metadata.get('edition',issue.document.editionId),publication=edition&&this.metadata.get('publication',edition.document.publicationId);if(!publication)throw new Error('catalogue-record-missing');
      const source=pdfs[0];job.payloadPolicy=checkPayloadPolicy(job,(await stat(source)).size,documentFormat(source));
      const hash=await sha256(source),libraryRoot=job.libraryRoot||path.join(this.root,'library');
      if(!job.importDestination)job.importDestination=previewPath(libraryRoot,publication.document.title,{...issue.document,id:issue.id+'-'+hash,edition:edition.document.label},documentFormat(source),this.namingTemplate);
      job.state='importing';this.jobs.save(job,'SAB verified-copy import intent');
      job.import=await verifiedCopy({minimumFreeSpaceMiB:this.minimumFreeSpaceMiB,source,destination:job.importDestination,libraryRoot,inspect:file=>inspectDocument(file,this.pdfinfo,this.rarInspector)});
      job.sidecars=await writeMetadataSidecars({enabled:this.metadataSidecars,libraryRoot:job.libraryRoot,publication:{...publication.document,id:publication.id},edition:edition.document,issue:{...issue.document,id:issue.id},imported:job.import});if(this.extraFiles?.enabled)job.extraFiles=await importExtraFiles({policy:this.extraFiles,sourcePath:job.import.source,destinationPath:job.import.destination});job.state='imported';job.attempts=0;delete job.workerError;delete job.nextAttemptAt;this.jobs.save(job,'SAB import verified; download and archives retained');
    }catch(error){if(job.state==='imported')job.state='importing';this.failure(job,['insufficient-library-space','ambiguous-client-job','client-job-missing','storage-outside-download-root','payload-requires-review','catalogue-record-missing','payload-outside-profile'].includes(error.message)?error.message:'sab-import-error');}}
  }
  failure(job,code){job.attempts=(job.attempts||0)+1;job.workerError=code;job.nextAttemptAt=this.clock()+Math.min(300000,30000*2**Math.min(job.attempts,4));if(job.attempts>=5||code==='payload-outside-profile'){job.resumeState=job.state;job.state='attention';}this.jobs.save(job,`SAB attempt ${job.attempts}: ${code}; originals retained`);}
  start(){if(this.timer)return;this.timer=setInterval(()=>this.tick().catch(()=>{}),15000);this.timer.unref();return this.tick();}
  async stop(){clearInterval(this.timer);this.timer=null;if(this.running)await this.running;}
}


