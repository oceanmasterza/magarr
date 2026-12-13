import {supportedDocument,documentFormat} from './document-inspection.mjs';
import {planAcquisition} from './upgrade-plan.mjs';
import path from 'node:path';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {inspectTorrent} from './torrent.mjs';
import {validateCandidate} from './release-review.mjs';
import {evaluateQuality} from './quality.mjs';
import {parseRelease} from './matcher.mjs';
export class AcquisitionService {
  constructor({search,jobs,qbit,client,root,downloadRoot=path.join(root,'downloads','magazines'),libraryRoot=path.join(root,'library'),rootFolders,downloadClients=null,publicationTags=()=>[]}){Object.assign(this,{search,jobs,qbit,client,root,downloadRoot,libraryRoot,rootFolders,downloadClients,publicationTags});this.busy=false;}
  async submit(resultId,options={}){
    if(this.busy)throw Object.assign(new Error('submission_busy'),{status:409,code:'submission_busy'});
    this.busy=true;
    try{
      const candidate=this.search.results.get(resultId);
      if(!candidate||candidate.expiresAt<=this.search.clock())throw new Error('Invalid or expired search result');
      if(this.search.sourcePermitted&&!this.search.sourcePermitted(candidate,{automatic:options.automatic===true}))throw Object.assign(Error('source_policy_rejected'),{status:409,code:'source_policy_rejected'});
      if(this.search.blocklist?.has(candidate.release,candidate.protocol||'torrent'))throw new Error('Release is blocklisted');
      if(candidate.protocol&&candidate.protocol!=='torrent')throw new Error('Invalid protocol for torrent submission');
      const profile=this.search.profiles.list().find(p=>p.document.id===candidate.profileId)?.document;
      if(!profile)throw new Error('Invalid profile');
      const inspectionOnly=options.inspectionOnly===true;
      const quality=evaluateQuality(candidate.release,profile);
      let match;
      if(inspectionOnly){
        if(options.confirmed!==true)throw new Error('Inspection download requires explicit confirmation');
        const parsed=parseRelease(candidate.release,this.search.catalogue());
        if(!parsed.publicationId||parsed.excludedSibling||parsed.audioOrVideo||parsed.vip||parsed.kind!=='regular'||!quality.eligible||quality.review||quality.format!=='pdf')throw new Error('Invalid inspection candidate; regular magazine PDF required');
        match={issueId:null,parsed};
      }else{
        match=validateCandidate(candidate,this.search.catalogue(),profile);
        if(!candidate.eligible||match.decision!=='catalogue-matched'||match.issueId!==candidate.issueId||match.parsed.vip||!quality.eligible||quality.review)throw new Error('Invalid release eligibility; search again');
      }
      if(options.automatic&&this.search.delayPolicy&&!this.search.delayPolicy.evaluate(candidate,quality).ready)throw Object.assign(Error('Automatic download delay pending'),{status:409,code:'download_delay_pending'});
      const plan=inspectionOnly?{}:planAcquisition(this.jobs.all(),match.issueId,candidate.release,profile,options),existing=plan.existing;
      if(existing)return {id:existing.id,issueId:existing.issueId,state:existing.state,existing:true};
      const bytes=await this.client.fetchTorrent(candidate.release),metadata=inspectTorrent(bytes);
      if(metadata.files.length!==1||!supportedDocument(metadata.files[0].name)||documentFormat(metadata.files[0].name)!==quality.format||metadata.totalSize<profile.minBytes||metadata.totalSize>profile.maxBytes)throw new Error('Invalid torrent payload; single document matching the selected format required');
      const old=this.jobs.get(metadata.infoHash);
      if(old){if(!inspectionOnly&&old.issueId!==match.issueId)throw new Error('Invalid torrent issue conflict');return {id:old.id,issueId:old.issueId,state:old.state,existing:true};}
      const runtime=path.join(this.root,'runtime'),downloadRoot=this.downloadRoot,libraryRoot=this.rootFolders?await this.rootFolders.resolveIssue(match.issueId,this.search.metadata):this.libraryRoot;await mkdir(runtime,{recursive:true});await mkdir(downloadRoot,{recursive:true});
      const torrentPath=path.join(runtime,metadata.infoHash+'.torrent');
      try{await writeFile(torrentPath,bytes,{flag:'wx'});}catch(error){if(error.code!=='EEXIST')throw error;if(inspectTorrent(await readFile(torrentPath)).infoHash!==metadata.infoHash)throw new Error('Invalid cached torrent');}
      const job={id:metadata.infoHash,issueId:match.issueId,protocol:'torrent',state:'prepared',title:candidate.release.title,indexerId:candidate.release.indexerId,metadata,torrentPath,downloadRoot,libraryRoot,createdAt:new Date().toISOString()};
      job.qualityProfile=structuredClone(profile);
      if(inspectionOnly)job.inspectionOnly=true;
      if(plan.upgrade)job.upgrade=plan.upgrade;
      if(candidate.review)job.review=candidate.review;
      if(this.downloadClients)Object.assign(job,this.downloadClients.pin(job,{tags:this.publicationTags(job.issueId)}));
      this.jobs.save(job,inspectionOnly?'Explicit inspection-only download; no catalogue identity or automatic import authorized':candidate.review?'Explicit user release mapping recorded; release prepared':'Reviewed release prepared');
      job.state='submitting';this.jobs.save(job,'Submission intent persisted before client call');
      try{
        await this.qbit.submit(bytes,{hash:job.id,savePath:downloadRoot});
        const current=await this.qbit.get(job.id);
        if(current){if(typeof this.qbit.enforceSeedPolicy==='function')await this.qbit.enforceSeedPolicy(job.id);else await this.qbit.preserveForever(job.id);job.state='downloading';this.jobs.save(job,'Torrent present; category, tags, save path, and seed policy verified');}
      }catch{
        this.jobs.save(job,'Submission outcome uncertain; reconcile client before retrying');
        throw Object.assign(new Error('submission_requires_reconciliation'),{status:502,code:'submission_requires_reconciliation'});
      }
      return {id:job.id,issueId:job.issueId,state:job.state,existing:false};
    }finally{this.busy=false;}
  }
}


