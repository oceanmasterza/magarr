import {writeMetadataSidecars} from './metadata-sidecars.mjs';
import {importExtraFiles} from './extra-file-import.mjs';
import {inspectDocument,supportedDocument,documentFormat} from './document-inspection.mjs';
import {stat} from 'node:fs/promises';
import {sourceFile,inspectPdf,verifiedCopy,sha256} from './importer.mjs';
import {previewPath} from './matcher.mjs';
import {mapSourcePath} from './path-mapping.mjs';
import {checkPayloadPolicy} from './payload-policy.mjs';
export class TorrentWorker {
  constructor({jobs,qbit,metadata,pdfinfo,rarInspector=null,minimumFreeSpaceMiB=1024,metadataSidecars=false,namingTemplate=null,sourceMappings=[],clock=Date.now,copy=verifiedCopy,inspect=file=>inspectDocument(file,pdfinfo,rarInspector),extraFiles=null}){Object.assign(this,{rarInspector,metadataSidecars,minimumFreeSpaceMiB,jobs,qbit,metadata,pdfinfo,namingTemplate,sourceMappings,clock,copy,inspect,extraFiles});this.running=null;this.timer=null;}
  tick(){if(this.running)return this.running;this.running=this.run().finally(()=>{this.running=null;});return this.running;}
  async run(){
    for(const job of this.jobs.all().filter(j=>j.protocol==='torrent'&&(['submitting','downloading','importing'].includes(j.state)||j.state==='imported'&&j.pendingTorrentRemoval&&!j.torrentRemoved))){
      if(job.nextAttemptAt>this.clock())continue;
      if(job.state==='imported'&&job.pendingTorrentRemoval){await this.settleSeedRemoval(job);continue;}
      try{
        const current=await this.qbit.get(job.id);
        if(!current)throw new Error('client-job-missing');
        if(typeof this.qbit.enforceSeedPolicy==='function')await this.qbit.enforceSeedPolicy(job.id);else await this.qbit.preserveForever(job.id);
        if(['error','missingFiles','unknown'].includes(current.state))throw new Error('client-needs-attention');
        if(current.progress!==1||current.amount_left!==0){if(job.state==='submitting'){job.state='downloading';this.jobs.save(job,'Submission reconciled without duplicate grab');}continue;}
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
        this.jobs.save(job,await this.finishImportedTorrent(job,current));
      }catch(error){
        if(job.state==='awaiting-review')job.state='downloading';
        if(job.state==='imported')job.state='importing';
        job.attempts=(job.attempts||0)+1;
        const safe=['insufficient-library-space','client-job-missing','client-needs-attention','payload-requires-review','catalogue-record-missing','source-size-mismatch','payload-outside-profile'];
        job.workerError=safe.includes(error.message)?error.message:'client-or-import-error';
        job.nextAttemptAt=this.clock()+Math.min(300000,15000*2**Math.min(job.attempts,5));
        if(job.attempts>=5||job.workerError==='payload-outside-profile'){job.resumeState=job.state;job.state='attention';}
        this.jobs.save(job,`Worker attempt ${job.attempts}: ${job.workerError}; all source data retained`);
      }
    }
  }
  async finishImportedTorrent(job,current){
    if(typeof this.qbit.removalDecision!=='function')return 'Document inspected; SHA-256 verified; torrent and originals retained';
    try{
      const fresh=await this.qbit.get(job.id)||current;
      const decision=this.qbit.removalDecision(job.id,fresh);
      if(decision==='remove'){await this.qbit.removeAfterImport(job.id,fresh);job.torrentRemoved=true;job.pendingTorrentRemoval=false;return 'Document inspected; SHA-256 verified; torrent and download data removed after seeding goals';}
      if(decision==='wait'){job.pendingTorrentRemoval=true;return 'Document inspected; SHA-256 verified; torrent kept until seeding goals are met';}
      job.pendingTorrentRemoval=false;return 'Document inspected; SHA-256 verified; torrent and originals retained';
    }catch{job.pendingTorrentRemoval=true;job.removalAttempts=1;job.nextAttemptAt=this.clock()+15000;return 'Document inspected; SHA-256 verified; torrent removal will be retried';}
  }
  async settleSeedRemoval(job){
    // A persisted cleanup request from an older deployment is not authorization
    // to contact a client or remove a source on a copy-only installation.
    if(typeof this.qbit.removalDecision!=='function'||typeof this.qbit.removeAfterImport!=='function'){
      job.pendingTorrentRemoval=false;
      delete job.removalAttempts;
      delete job.nextAttemptAt;
      this.jobs.save(job,'Legacy cleanup cancelled; torrent and originals retained');
      return;
    }
    try{
      const current=await this.qbit.get(job.id);
      if(!current){job.pendingTorrentRemoval=false;this.jobs.save(job,'Imported torrent is no longer in the download client; library copy kept');return;}
      if(typeof this.qbit.enforceSeedPolicy==='function')await this.qbit.enforceSeedPolicy(job.id);
      const fresh=await this.qbit.get(job.id);
      const decision=this.qbit.removalDecision(job.id,fresh);
      if(decision==='remove'){await this.qbit.removeAfterImport(job.id,fresh);job.pendingTorrentRemoval=false;job.torrentRemoved=true;this.jobs.save(job,'Seeding goals met; torrent and download data removed; library copy kept');}
      else if(decision!=='wait'){job.pendingTorrentRemoval=false;this.jobs.save(job,'Torrent remains in the download client; library copy kept');}
    }catch{job.removalAttempts=(job.removalAttempts||0)+1;job.nextAttemptAt=this.clock()+Math.min(300000,15000*2**Math.min(job.removalAttempts,5));this.jobs.save(job,'Seed-goal removal will be retried; library copy kept');}
  }
  start(){if(this.timer)return;this.timer=setInterval(()=>this.tick().catch(()=>{}),15000);this.timer.unref();return this.tick();}
  async stop(){clearInterval(this.timer);this.timer=null;if(this.running)await this.running;}
}

