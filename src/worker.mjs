import {writeMetadataSidecars} from './metadata-sidecars.mjs';
import {importExtraFiles} from './extra-file-import.mjs';
import {inspectDocument,supportedDocument,documentFormat} from './document-inspection.mjs';
import {stat} from 'node:fs/promises';
import {sourceFile,inspectPdf,verifiedCopy,sha256} from './importer.mjs';
import {previewPath} from './matcher.mjs';
import {importFailureCode} from './import-failures.mjs';
import {mapSourcePath} from './path-mapping.mjs';
import {checkPayloadPolicy} from './payload-policy.mjs';
import {describeTorrent} from './qbittorrent-policy.mjs';
import {connectionFailure} from './client-registry.mjs';
// The client a torrent job is bound to, as the registry resolves it.
const clientKey=job=>'client:'+(job.downloadClientId||'legacy-qbittorrent');
const stallAfter=6*3600000;
export class TorrentWorker {
  constructor({jobs,qbit,metadata,pdfinfo,rarInspector=null,minimumFreeSpaceMiB=1024,metadataSidecars=false,namingTemplate=null,sourceMappings=[],clock=Date.now,copy=verifiedCopy,inspect=file=>inspectDocument(file,pdfinfo,rarInspector),extraFiles=null,monitors=null,health=null}){Object.assign(this,{health,monitors,rarInspector,metadataSidecars,minimumFreeSpaceMiB,jobs,qbit,metadata,pdfinfo,namingTemplate,sourceMappings,clock,copy,inspect,extraFiles});this.running=null;this.timer=null;}
  tick(){if(this.running)return this.running;this.running=this.run().finally(()=>{this.running=null;});return this.running;}
  async run(){
    const down=new Set();
    for(const job of this.jobs.all().filter(j=>j.protocol==='torrent'&&(['prepared','submitting','downloading','importing'].includes(j.state)||j.state==='imported'&&j.pendingTorrentRemoval&&!j.torrentRemoved))){
      if(job.nextAttemptAt>this.clock())continue;
      // A client that did not answer is asked again only when its wait is over, and once per pass: its other
      // jobs do not each wait for the same timeout, so one dead client does not hold up the others.
      if(down.has(clientKey(job))||this.health?.waiting(clientKey(job)))continue;
      // The list is a snapshot: skip a job the user failed or retried while earlier jobs were processed.
      if(typeof this.jobs.get==='function'){const fresh=this.jobs.get(job.id);if(!fresh||fresh.state!==job.state)continue;}
      if(job.state==='imported'&&job.pendingTorrentRemoval){await this.settleSeedRemoval(job);continue;}
      if(job.state==='prepared'){await this.settlePrepared(job);continue;}
      try{
        const current=await this.qbit.get(job.id);
        if(!current)throw new Error('client-job-missing');
        if(typeof this.qbit.enforceSeedPolicy==='function')await this.qbit.enforceSeedPolicy(job.id);else await this.qbit.preserveForever(job.id);
        if(['error','missingFiles','unknown'].includes(current.state))throw new Error('client-needs-attention');
        if(current.progress!==1||current.amount_left!==0){this.trackTransfer(job,current);continue;}
        const files=await this.qbit.files(job.id);
        if(files.length!==1||!supportedDocument(files[0].name)||files[0].progress!==1)throw new Error('payload-requires-review');
        const source=await sourceFile(typeof this.qbit.mapSavePath==='function'?this.qbit.mapSavePath(current.save_path,this.sourceMappings,job.id):mapSourcePath(current.save_path,this.sourceMappings),files[0].name);
        const actualSize=(await stat(source)).size;
        if(actualSize!==files[0].size)throw new Error('source-size-mismatch');
        job.payloadPolicy=checkPayloadPolicy(job,actualSize,documentFormat(source));
        if(job.inspectionOnly){
          const before=await stat(source),inspection=await this.inspect(source),hash=await sha256(source),after=await stat(source);
          if(before.size!==after.size||before.mtimeMs!==after.mtimeMs)throw new Error('source-size-mismatch');
          job.inspection={source,size:actualSize,sha256:hash,...inspection};job.state='awaiting-review';job.attempts=0;delete job.nextAttemptAt;delete job.workerError;
          this.jobs.save(job,'Document ready for identity inspection; no library import; torrent and source retained');continue;
        }
        const issue=this.metadata.get('issue',job.issueId),edition=issue&&this.metadata.get('edition',issue.document.editionId),publication=edition&&this.metadata.get('publication',edition.document.publicationId);
        if(!issue||!edition||!publication)throw new Error('catalogue-record-missing');
        // Persist the exact planned destination before copying so later catalogue edits cannot redirect recovery.
        if(!job.importDestination)job.importDestination=previewPath(job.libraryRoot,publication.document.title,{...issue.document,id:job.upgrade?issue.id+'-'+job.id:issue.id,edition:edition.document.label},documentFormat(source),this.namingTemplate);
        job.state='importing';this.jobs.save(job,'Verified-copy import intent');
        job.import=await this.copy({minimumFreeSpaceMiB:this.minimumFreeSpaceMiB,source,destination:job.importDestination,libraryRoot:job.libraryRoot,inspect:this.inspect});
        job.sidecars=await writeMetadataSidecars({enabled:this.metadataSidecars,libraryRoot:job.libraryRoot,publication:{...publication.document,id:publication.id},edition:edition.document,issue:{...issue.document,id:issue.id},imported:job.import});if(this.extraFiles?.enabled)job.extraFiles=await importExtraFiles({policy:this.extraFiles,sourcePath:job.import.source,destinationPath:job.import.destination});job.state='imported';job.attempts=0;delete job.nextAttemptAt;delete job.workerError;
        this.jobs.save(job,this.finishImportedTorrent(job));
      }catch(error){
        // The user marked it failed while the client was being asked: keep that decision.
        if(this.jobs.get?.(job.id)?.state==='failed')continue;
        if(job.state==='awaiting-review')job.state='downloading';
        if(job.state==='imported')job.state='importing';
        // The client is down or refuses the sign-in. That is not this download's fault: it waits, however long
        // the outage lasts, and continues when the client answers. System > Status names the client.
        if(connectionFailure(error)&&!(job.state==='submitting'&&job.metadata?.magnet===true)){
          down.add(clientKey(job));const first=job.workerError!=='client-unavailable';job.workerError='client-unavailable';job.outages=(job.outages||0)+1;
          job.nextAttemptAt=this.clock()+Math.min(300000,15000*2**Math.min(job.outages,5));
          this.jobs.save(job,first?'Download client is not answering; waiting for it, all source data retained':undefined);continue;
        }
        job.attempts=(job.attempts||0)+1;
        const safe=['insufficient-library-space','client-job-missing','client-needs-attention','payload-requires-review','catalogue-record-missing','source-size-mismatch','payload-outside-profile'];
        job.workerError=safe.includes(error.message)?error.message:importFailureCode(error)?importFailureCode(error):/^Destination collision/.test(error.message)?'destination-conflict':/^(File is not a PDF|Encrypted PDF|PDF page count|Document archive)/.test(error.message)?'document-unreadable':'client-or-import-error';
        job.nextAttemptAt=this.clock()+Math.min(300000,15000*2**Math.min(job.attempts,5));
        // A magnet whose add call timed out and that the client still does not know after every retry was
        // never accepted. Nothing exists to reconcile, so it fails cleanly and the issue is searched again.
        if(job.attempts>=5&&job.state==='submitting'&&job.workerError==='client-job-missing'&&job.metadata?.magnet===true){
          job.failedFrom='submitting';job.state='failed';job.failure={message:'The download client never accepted the magnet',at:new Date(this.clock()).toISOString()};delete job.nextAttemptAt;
          this.jobs.save(job,'Magnet never reached the download client; download failed and the issue can be searched again');
          try{const monitor=job.issueId&&this.monitors?.get?.(job.issueId);if(monitor&&this.monitors.isEnabled?.(monitor))this.monitors.save({...monitor,nextSearchAt:this.clock(),status:'search-queued',failures:0,revision:(monitor.revision||0)+1});}catch{}
          continue;
        }
        if(job.attempts>=5||job.workerError==='payload-outside-profile'){job.resumeState=job.state;job.state='attention';}
        this.jobs.save(job,`Worker attempt ${job.attempts}: ${job.workerError}; all source data retained`);
      }
    }
  }
  // An unfinished transfer the client answered for. Earlier errors were outages that are over, so they
  // stop counting towards giving up; a transfer that receives nothing for hours is shown as stalled.
  trackTransfer(job,current){
    if(this.jobs.get?.(job.id)?.state==='failed')return;
    let changed=false,event;const stalled=job.workerError==='download-stalled',now=this.clock(),left=current.amount_left,mark=job.transfer;
    if(job.state==='submitting'){job.state='downloading';changed=true;event='Submission reconciled without duplicate grab';}
    if(job.attempts||job.outages||job.workerError&&!stalled){job.attempts=0;delete job.outages;delete job.workerError;delete job.nextAttemptAt;changed=true;event??='Download client answered again; transfer continues';}
    // Fetching a magnet's metadata counts as waiting for data: without peers it would sit there for good.
    const activity=current.activity??describeTorrent(current.state).activity;
    if(activity==='paused'||activity==='queued'&&!/metaDL$/i.test(String(current.state))){if(mark||stalled){delete job.transfer;if(stalled)delete job.workerError;changed=true;}}
    else if(Number.isFinite(left)){
      if(!mark||mark.left!==left&&(stalled||now-mark.at>=600000)){job.transfer={left,at:now};if(stalled){delete job.workerError;event??='Download is receiving data again';}changed=true;}
      else if(mark.left===left&&!stalled&&now-mark.at>=stallAfter){job.workerError='download-stalled';changed=true;event??='Download stalled: no data for 6 hours; torrent and files retained in the client';}
    }
    if(changed)this.jobs.save(job,event);
  }
  // A grab saves 'prepared' and 'submitting' back to back before the client is called, so a job still
  // 'prepared' was cut off by a crash before anything was sent. It is looked up, never added again:
  // found in the client it continues, otherwise it fails cleanly and the issue is searched again.
  async settlePrepared(job){
    const created=Date.parse(job.createdAt);if(Number.isFinite(created)&&this.clock()-created<120000)return;
    if(this.health?.waiting(clientKey(job)))return;
    let current;try{current=await this.qbit.get(job.id);}catch{return;}
    if(this.jobs.get?.(job.id)?.state==='failed')return;
    if(current){job.state='downloading';this.jobs.save(job,'Prepared download found in the client; no second add');return;}
    job.failedFrom='prepared';job.state='failed';job.failure={message:'Magarr stopped before the download reached the client',at:new Date(this.clock()).toISOString()};delete job.nextAttemptAt;
    this.jobs.save(job,'Prepared download never reached the client; download failed and the issue can be searched again');
    try{const monitor=job.issueId&&this.monitors?.get?.(job.issueId);if(monitor&&this.monitors.isEnabled?.(monitor))this.monitors.save({...monitor,nextSearchAt:this.clock(),status:'search-queued',failures:0,revision:(monitor.revision||0)+1});}catch{}
  }
  // An import is a separate verified copy. The worker never removes a torrent or its files and never
  // stops seeding, whatever cleanup capability the client adapter exposes.
  finishImportedTorrent(job){job.pendingTorrentRemoval=false;return 'Document inspected; SHA-256 verified; torrent and originals retained';}
  async settleSeedRemoval(job){
    // A cleanup request persisted by an older deployment is cancelled, never carried out.
    job.pendingTorrentRemoval=false;delete job.removalAttempts;delete job.nextAttemptAt;
    this.jobs.save(job,'Legacy cleanup cancelled; torrent and originals retained');
  }
  start(){if(this.timer)return;this.timer=setInterval(()=>this.tick().catch(()=>{}),15000);this.timer.unref();return this.tick();}
  async stop(){clearInterval(this.timer);this.timer=null;if(this.running)await this.running;}
}

