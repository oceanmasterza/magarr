import {createHash} from 'node:crypto';
export function failedDownloadSettings(input={}){const autoRedownloadFailed=input.autoRedownloadFailed??false,maximumFailedReplacements=input.maximumFailedReplacements??3;if(typeof autoRedownloadFailed!=='boolean'||!Number.isInteger(maximumFailedReplacements)||maximumFailedReplacements<1||maximumFailedReplacements>10)throw Error('Invalid failed download settings');return {autoRedownloadFailed,maximumFailedReplacements};}
export function knownFailedRelease(release,protocol,jobs){if(protocol!=='usenet'||typeof release.guid!=='string'||!release.guid)return false;const id='nzb-'+createHash('sha256').update(release.guid).digest('hex');return jobs.some(job=>job.protocol==='usenet'&&job.state==='failed'&&job.id===id);}
export function replacementPolicy(jobs,issueId,settings={}){const policy=failedDownloadSettings(settings),failed=jobs.filter(job=>job.protocol==='usenet'&&job.issueId===issueId&&job.state==='failed'&&!job.failure?.manual);return {allowed:!failed.length||policy.autoRedownloadFailed&&failed.length<=policy.maximumFailedReplacements,failedIds:failed.map(job=>job.id)};}
// A download Magarr cannot finish is marked failed only in Magarr's own records. The download and its
// files stay in the client and a torrent keeps seeding; the release is blocklisted and the issue is
// searched again, so one broken grab no longer blocks the issue for good.
const failable=new Set(['prepared','submitting','downloading','attention']);
export function failJob({jobs,id,blocklist=null,monitors=null,clock=Date.now,reason='Marked failed from the queue'}={}){
 const job=jobs?.get(id);
 if(!job||!['torrent','usenet'].includes(job.protocol)||job.inspectionOnly||!failable.has(job.state))throw Object.assign(Error('Invalid job failure state'),{status:409,code:'invalid_job_failure_state'});
 const note=String(reason||'Marked failed from the queue').replace(/[\r\n]+/g,' ').trim().slice(0,500)||'Marked failed from the queue';
 job.failedFrom=job.resumeState||job.state;job.state='failed';job.failure={message:note,manual:true,at:new Date(clock()).toISOString()};delete job.resumeState;delete job.nextAttemptAt;
 jobs.save(job,'Download marked failed; download and source files retained in the download client');
 let blocked=false,searchQueued=false;
 try{
  // Title and size use what the indexer reported at grab time, the key search compares against.
  const usenet=job.protocol==='usenet',title=usenet?job.releaseTitle:job.releaseTitle||job.title,size=usenet||Number.isSafeInteger(job.releaseSize)&&job.releaseSize>0?job.releaseSize:job.metadata?.totalSize;
  const infoHash=usenet?null:[job.metadata?.infoHash,job.id].find(value=>typeof value==='string'&&/^[a-f0-9]{40}$/i.test(value));
  if(blocklist&&infoHash&&typeof blocklist.addInfoHash==='function'){blocklist.addInfoHash(infoHash,title||job.title||infoHash,note);blocked=true;job.failure.infoHashBlocked=true;jobs.save(job);}
  if(blocklist&&typeof title==='string'&&title.trim()&&Number.isSafeInteger(size)&&size>0){blocklist.add({title,size},job.protocol,note);blocked=true;}
  const monitor=job.issueId&&monitors?.get&&monitors?.save?monitors.get(job.issueId):null;
  if(monitor&&monitors.isEnabled?.(monitor)){monitors.save({...monitor,nextSearchAt:clock(),status:'search-queued',failures:0,revision:(monitor.revision||0)+1});searchQueued=true;}
 }catch{}
 return {id:job.id,state:job.state,blocked,searchQueued};
}
// Name the jobs route in api.mjs imports.
export const failTorrentJob=failJob;
