import {importFailureCode} from './import-failures.mjs';
import {readSabSnapshots,sabRowsForJob} from './client-routing.mjs';
import {writeMetadataSidecars} from './metadata-sidecars.mjs';
import {importExtraFiles} from './extra-file-import.mjs';
import {inspectDocument,supportedDocument,documentFormat} from './document-inspection.mjs';
import {readdir,readFile,realpath,stat} from 'node:fs/promises';
import path from 'node:path';
import {inspectPdf,verifiedCopy,isWithin,sha256} from './importer.mjs';
import {previewPath} from './matcher.mjs';
import {mapSourcePath} from './path-mapping.mjs';
import {sabFailureCode} from './job-diagnostics.mjs';
import {recordUsenetFailure} from './usenet-failure.mjs';
import {checkPayloadPolicy} from './payload-policy.mjs';
export class SabWorker {
  constructor({jobs,sab,metadata,root,pdfinfo,rarInspector=null,minimumFreeSpaceMiB=1024,metadataSidecars=false,namingTemplate=null,sourceMappings=[],clock=Date.now,downloadClients=null,extraFiles=null,blocklist=null,monitors=null,failedPolicy={}}){Object.assign(this,{rarInspector,metadataSidecars,minimumFreeSpaceMiB,jobs,sab,metadata,root,pdfinfo,namingTemplate,sourceMappings,clock,downloadClients,extraFiles,blocklist,monitors,failedPolicy});this.running=null;this.timer=null;this.seen=new WeakMap();}
  // The worker holds a snapshot of each job. A job whose stored state changed since then (the user marked it
  // failed or retried it) is left alone: nothing is saved over the user's decision.
  fresh(job){if(typeof this.jobs.get!=='function'||!this.seen.has(job))return true;const stored=this.jobs.get(job.id);return !!stored&&stored.state===this.seen.get(job);}
  save(job,event){if(!this.fresh(job))return false;this.jobs.save(job,event);this.seen.set(job,job.state);return true;}
  tick(){if(this.running)return this.running;this.running=this.run().finally(()=>{this.running=null;});return this.running;}
  async run(){
    const pending=this.jobs.all().filter(j=>j.protocol==='usenet'&&['submitting','downloading','importing'].includes(j.state)&&!(j.nextAttemptAt>this.clock()));if(!pending.length)return;for(const job of pending)this.seen.set(job,job.state);
    if(this.downloadClients){const snapshots=await readSabSnapshots({registry:this.downloadClients,jobs:pending});for(const snapshot of snapshots){if(snapshot.error){for(const job of snapshot.jobs)this.unavailable(job);continue;}await this.process(snapshot.jobs,snapshot.queue,snapshot.history,snapshot);}return;}
    let queue,history;
    try{[queue,history]=await Promise.all([this.sab.queue(),this.sab.history()]);}catch{for(const job of pending)this.unavailable(job);return;}
    await this.process(pending,queue,history);
  }
  async process(pending,queue,history,snapshot=null){
    for(const job of pending){try{
      if(!this.fresh(job))continue;
      const matches=(rows,nameKey)=>rows?.filter(x=>job.clientId?x.nzo_id===job.clientId:x[nameKey]===job.name)||[];
      const {queued,completed}=snapshot?sabRowsForJob(snapshot,job):{queued:matches(queue.slots,'filename'),completed:matches(history.slots,'name')};
      if(queued.length>1||completed.length>1)throw new Error('ambiguous-client-job');
      const client=snapshot&&this.downloadClients?this.downloadClients.forJob(job):null;
      const item=completed[0]||queued[0];
      if(!item){
        // A watch-folder client shows nothing between taking the NZB and delivering the files.
        if(client?.queueIsOpaque===true&&job.clientId){this.progressing(job);continue;}
        // The client was never reached (preparation failed) and the user chose Retry: send it now.
        if(client&&job.neverSent===true&&job.state==='submitting'){await this.send(job,client);continue;}
        throw new Error('client-job-missing');
      }
      delete job.neverSent;
      if(!job.clientId){job.clientId=item.nzo_id;this.save(job,'SAB job reconciled by deterministic name');}
      // SABnzbd pauses an encrypted job in the queue and prefixes its name; upstream treats that as failed.
      if(!completed[0]&&(item.encrypted===true||/^ENCRYPTED \//.test(String(item.filename||'')))){this.failed(job,'Password required: the download is encrypted',item.stage_log);continue;}
      // A full disk or an unfinished move is not the release's fault: keep the release, ask for attention.
      if(completed[0]?.status==='Warning'||completed[0]?.status==='Failed'&&/^unpacking failed, write error or disk is full\?$/i.test(String(item.fail_message||'').trim())){job.failure={message:item.fail_message,stageLog:item.stage_log};this.failure(job,'client-needs-attention');continue;}
      if(completed[0]?.status==='Failed'){this.failed(job,item.fail_message,item.stage_log);continue;}
      if(completed[0]?.status!=='Completed'){this.progressing(job);continue;}
      // SABnzbd is given Magarr's own folder. Other clients finish in the folder set on the client.
      const clientRoot=typeof client?.completedRoot==='function'?client.completedRoot():'';
      const base=await realpath(mapSourcePath(clientRoot||job.downloadRoot||path.join(this.root,'downloads','sab-complete'),this.sourceMappings)),storage=await realpath(mapSourcePath(item.storage,this.sourceMappings));
      if(!isWithin(base,storage))throw new Error('storage-outside-download-root');
      const pdfs=[];let entries=0;
      const scan=async(dir,depth=0)=>{if(depth>6)throw new Error('payload-requires-review');for(const entry of await readdir(dir,{withFileTypes:true})){if(++entries>1000)throw new Error('payload-requires-review');if(entry.isSymbolicLink())throw new Error('payload-requires-review');const filename=path.join(dir,entry.name),resolved=await realpath(filename);if(!isWithin(storage,resolved))throw new Error('storage-outside-download-root');if(entry.isDirectory())await scan(resolved,depth+1);else if(entry.isFile()&&supportedDocument(entry.name))pdfs.push(resolved);}};
      // A watch folder may deliver the document itself, not a folder holding it.
      if((await stat(storage)).isFile()){if(supportedDocument(path.basename(storage)))pdfs.push(storage);}else await scan(storage);
      if(pdfs.length!==1)throw new Error('payload-requires-review');
      const issue=this.metadata.get('issue',job.issueId),edition=issue&&this.metadata.get('edition',issue.document.editionId),publication=edition&&this.metadata.get('publication',edition.document.publicationId);if(!publication)throw new Error('catalogue-record-missing');
      const source=pdfs[0];job.payloadPolicy=checkPayloadPolicy(job,(await stat(source)).size,documentFormat(source));
      const hash=await sha256(source),libraryRoot=job.libraryRoot||path.join(this.root,'library');
      if(!job.importDestination)job.importDestination=previewPath(libraryRoot,publication.document.title,{...issue.document,id:issue.id+'-'+hash,edition:edition.document.label},documentFormat(source),this.namingTemplate);
      if(!this.fresh(job))continue;
      job.state='importing';this.save(job,'SAB verified-copy import intent');
      job.import=await verifiedCopy({minimumFreeSpaceMiB:this.minimumFreeSpaceMiB,source,destination:job.importDestination,libraryRoot,inspect:file=>inspectDocument(file,this.pdfinfo,this.rarInspector)});
      job.sidecars=await writeMetadataSidecars({enabled:this.metadataSidecars,libraryRoot:job.libraryRoot,publication:{...publication.document,id:publication.id},edition:edition.document,issue:{...issue.document,id:issue.id},imported:job.import});if(this.extraFiles?.enabled)job.extraFiles=await importExtraFiles({policy:this.extraFiles,sourcePath:job.import.source,destinationPath:job.import.destination});job.state='imported';job.attempts=0;delete job.workerError;delete job.nextAttemptAt;this.save(job,'SAB import verified; download and archives retained');
    }catch(error){if(!this.fresh(job))continue;if(job.state==='imported')job.state='importing';this.failure(job,['insufficient-library-space','ambiguous-client-job','client-job-missing','storage-outside-download-root','payload-requires-review','catalogue-record-missing','payload-outside-profile'].includes(error.message)?error.message:importFailureCode(error)||'sab-import-error');}}
  }
  failed(job,message,stageLog){job.state='failed';job.workerError=sabFailureCode(message);job.failure={message,stageLog};if(!this.save(job,'Usenet failure retained; no job or source deletion'))return;recordUsenetFailure({job,jobs:this.jobs.all(),blocklist:this.blocklist,monitors:this.monitors,failedPolicy:this.failedPolicy,clock:this.clock,reason:message||'Usenet download failed'});}
  async send(job,client){
    let bytes;try{bytes=await readFile(job.nzbPath);await client.ensurePilotCategory(job.downloadRoot);}catch{this.failure(job,'sab-client-preparation-failed');return;}
    // Saved before sending: after a lost answer the NZB is only looked up, never sent twice.
    delete job.neverSent;this.save(job,'Usenet submission intent persisted after retry');
    const result=await client.submit(bytes,job.name,{recent:job.recentIssue===true});if(!result?.nzo_ids?.[0])throw new Error('Uncertain submission');
    job.clientId=result.nzo_ids[0];this.progressing(job);
  }
  // The client answered and the job is still running: earlier outages must not add up to attention.
  progressing(job){const submitted=job.state==='submitting';if(!submitted&&!job.attempts&&!job.workerError)return;if(submitted)job.state='downloading';delete job.attempts;delete job.workerError;delete job.nextAttemptAt;delete job.failure;this.save(job,submitted?'SAB submission reconciled':'Usenet client reachable again; download in progress');}
  // The client did not answer. The download waits for it, however long the outage lasts.
  unavailable(job){const first=job.workerError!=='sab-unavailable';job.workerError='sab-unavailable';job.outages=(job.outages||0)+1;job.nextAttemptAt=this.clock()+Math.min(300000,30000*2**Math.min(job.outages-1,4));this.save(job,first?'Download client is not answering; waiting for it, originals retained':undefined);}
  failure(job,code){job.attempts=(job.attempts||0)+1;job.workerError=code;job.nextAttemptAt=this.clock()+Math.min(300000,30000*2**Math.min(job.attempts,4));if(job.attempts>=5||code==='payload-outside-profile'){job.resumeState=job.state;job.state='attention';}this.save(job,`SAB attempt ${job.attempts}: ${code}; originals retained`);}
  start(){if(this.timer)return;this.timer=setInterval(()=>this.tick().catch(()=>{}),15000);this.timer.unref();return this.tick();}
  async stop(){clearInterval(this.timer);this.timer=null;if(this.running)await this.running;}
}


