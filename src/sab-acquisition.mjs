import {replacementPolicy,knownFailedRelease} from './failed-downloads.mjs';
import {sourceEligibility} from './indexer-policy.mjs';
import {planAcquisition} from './upgrade-plan.mjs';
import {createHash} from 'node:crypto';
import {mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {validateCandidate} from './release-review.mjs';
import {evaluateQuality} from './quality.mjs';
export class SabAcquisition {
  constructor({search,jobs,client,sab,root,libraryRoot,rootFolders,failedPolicy={},downloadClients=null,publicationTags=()=>[]}){Object.assign(this,{search,jobs,client,sab,root,libraryRoot,rootFolders,failedPolicy,downloadClients,publicationTags});this.busy=false;}
  async submit(resultId,options={}){
    if(this.busy)throw Object.assign(new Error('submission_busy'),{status:409,code:'submission_busy'});this.busy=true;
    try{
      const candidate=this.search.results.get(resultId);
      if(!candidate||candidate.protocol!=='usenet'||candidate.expiresAt<=this.search.clock())throw new Error('Invalid or expired Usenet result');
      if(this.search.sourcePermitted&&!this.search.sourcePermitted(candidate,{automatic:options.automatic===true}))throw Object.assign(Error('source_policy_rejected'),{status:409,code:'source_policy_rejected'});
      if(!sourceEligibility(candidate.release,'usenet',this.search.sourcePolicy,this.search.clock()).eligible)throw new Error('Invalid Usenet release age');
      if(this.search.blocklist?.has(candidate.release,candidate.protocol))throw new Error('Release is blocklisted');
      const profile=this.search.profiles.list().find(p=>p.document.id===candidate.profileId)?.document;if(!profile)throw new Error('Invalid profile');
      const match=validateCandidate(candidate,this.search.catalogue(),profile),quality=evaluateQuality(candidate.release,profile);
      if(!candidate.eligible||match.decision!=='catalogue-matched'||match.issueId!==candidate.issueId||!quality.eligible||quality.review)throw new Error('Invalid Usenet release eligibility');
      if(options.automatic&&this.search.delayPolicy&&!this.search.delayPolicy.evaluate(candidate,quality).ready)throw Object.assign(Error('Automatic download delay pending'),{status:409,code:'download_delay_pending'});
      const plan=planAcquisition(this.jobs.all(),match.issueId,candidate.release,profile,options),existing=plan.existing;
      if(existing)return {id:existing.id,issueId:existing.issueId,state:existing.state,existing:true};
      if(typeof candidate.release.guid!=='string'||!candidate.release.guid)throw new Error('Invalid NZB identity');
      const id='nzb-'+createHash('sha256').update(candidate.release.guid).digest('hex'),old=this.jobs.get(id);
      if(old){if(old.issueId!==match.issueId)throw new Error('Invalid NZB issue conflict');return {id:old.id,issueId:old.issueId,state:old.state,existing:true};}
      const replacement=replacementPolicy(this.jobs.all(),match.issueId,this.failedPolicy);if(knownFailedRelease(candidate.release,'usenet',this.jobs.all())||options.automatic&&!replacement.allowed)throw Error('Invalid failed download replacement');
      const bytes=await this.client.getNzb(candidate.release,candidate.source),nzbPath=path.join(this.root,'runtime',id+'.nzb'),downloadRoot=path.join(this.root,'downloads','sab-complete');
      await mkdir(downloadRoot,{recursive:true});await mkdir(path.join(this.root,'runtime'),{recursive:true});
      await writeFile(nzbPath,bytes,{flag:'wx'}).catch(error=>{if(error.code!=='EEXIST')throw error;});
      const job={id,protocol:'usenet',issueId:match.issueId,title:candidate.release.title,releaseTitle:candidate.release.title,releaseSize:candidate.release.size,name:`Magarr-${match.issueId}-${id.slice(4,16)}`,state:'submitting',nzbPath,downloadRoot,libraryRoot:this.rootFolders?await this.rootFolders.resolveIssue(match.issueId,this.search.metadata):this.libraryRoot,createdAt:new Date().toISOString()};
      // Recent as upstream IsRecentEpisode: dated within the last 14 days. It picks the client's add priority.
      const cover=Date.parse(this.search.metadata?.get?.('issue',match.issueId)?.document?.coverDate||''),published=Date.parse(candidate.release.publishDate||'');
      const dated=Number.isFinite(cover)?cover:published;job.recentIssue=Number.isFinite(dated)&&dated>=this.search.clock()-14*86400000;
      job.qualityProfile=structuredClone(profile);if(replacement.failedIds.length)job.replacementFor=replacement.failedIds;
      if(plan.upgrade)job.upgrade=plan.upgrade;
      if(candidate.review)job.review=candidate.review;
      if(this.downloadClients)Object.assign(job,this.downloadClients.pin(job,{tags:this.publicationTags(job.issueId),clientId:this.search.indexerSettings?.downloadClientId?.('prowlarr-'+candidate.release.indexerId)}));
      this.jobs.save(job,'Reviewed SAB submission intent persisted');
      let target;try{target=this.downloadClients?this.downloadClients.forJob(job):this.sab;await target.ensurePilotCategory(downloadRoot);}catch{job.state='attention';job.resumeState='submitting';job.workerError='sab-client-preparation-failed';job.neverSent=true;this.jobs.save(job,'SAB client preparation failed before submission; pinned client and source retained');throw Object.assign(Error('client_preparation_failed'),{status:502,code:'client_preparation_failed'});}
      try{const result=await target.submit(bytes,job.name,{recent:job.recentIssue===true});if(!result.nzo_ids?.[0])throw new Error('Uncertain submission');job.clientId=result.nzo_ids[0];job.state='downloading';this.jobs.save(job,'SAB job acknowledged; repair/unpack only, scripts disabled');}
      catch{this.jobs.save(job,'SAB submission uncertain; reconcile before any retry');throw Object.assign(new Error('submission_requires_reconciliation'),{status:502,code:'submission_requires_reconciliation'});}
      return {id,issueId:job.issueId,state:job.state,existing:false};
    }finally{this.busy=false;}
  }
}


