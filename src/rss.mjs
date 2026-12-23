import {replacementPolicy} from './failed-downloads.mjs';
import {upgradeBaselineQuality,shouldSeekUpgrade} from './upgrade-plan.mjs';
import {preferenceUpgradeDecision} from './quality.mjs';
export class RssSync {
 constructor({monitors,metadata,profiles,jobs,search,acquisition,failedPolicy={},clock=Date.now}){
  Object.assign(this,{monitors,metadata,profiles,jobs,search,acquisition,failedPolicy,clock});this.db=monitors.db;
  this.db.exec('CREATE TABLE IF NOT EXISTS rss_settings(id INTEGER PRIMARY KEY CHECK(id=1),document TEXT NOT NULL)');
 }
 settings(){const row=this.db.prepare('SELECT document FROM rss_settings WHERE id=1').get();return row?JSON.parse(row.document):{enabled:false,intervalMinutes:15,revision:0,nextRunAt:0,cursor:0,status:'disabled'};}
 write(document){this.db.prepare('INSERT INTO rss_settings VALUES(1,?) ON CONFLICT(id) DO UPDATE SET document=excluded.document').run(JSON.stringify(document));return document;}
 configure({enabled,intervalMinutes,expectedRevision}){
  if(typeof enabled!=='boolean'||!Number.isInteger(intervalMinutes)||intervalMinutes<15||intervalMinutes>1440)throw Object.assign(Error('Invalid RSS settings'),{status:400,code:'invalid_rss_settings'});
  const old=this.settings();if(expectedRevision!==old.revision)throw Object.assign(Error('RSS settings changed'),{status:409,code:'revision_conflict'});
  return this.write({...old,enabled,intervalMinutes,revision:old.revision+1,cursor:0,nextRunAt:0,status:enabled?'waiting':'disabled'});
 }
 request(){const settings=this.settings();if(!settings.enabled)throw Object.assign(Error('RSS disabled'),{status:409,code:'rss_disabled'});return this.write({...settings,nextRunAt:0,status:'queued'});}
 tick(){if(this.running)return this.running;this.running=this.run().finally(()=>{this.running=null;});return this.running;}
 async run(){
  const settings=this.settings();const wait=settings.nextRunAt-this.clock();
  // A run is never planned further ahead than one interval; a longer wait means the clock was set back.
  if(!settings.enabled||wait>0&&wait<=settings.intervalMinutes*60000)return {status:'skipped'};
  // One magazine with a missing profile must not stop the feeds for all the others; the monitored search reports it.
  try{this.monitors.reconcilePublications(this.metadata,this.profiles,this.jobs.all());}catch{}
  const active=this.monitors.enabled(),groups=new Map();
  for(const monitor of active){const key=JSON.stringify([monitor.protocol||'torrent',monitor.indexerId??null,monitor.profileId]);if(!groups.has(key))groups.set(key,{protocol:monitor.protocol||'torrent',indexerId:monitor.indexerId??null,profileId:monitor.profileId});}
  const sources=[...groups.values()],save=patch=>{const current=this.settings();if(current.revision===settings.revision&&current.enabled)this.write({...current,...patch});};
  if(!sources.length){save({status:'no-enabled-monitors',nextRunAt:this.clock()+settings.intervalMinutes*60000});return {status:'skipped'};}
  const cursor=settings.cursor%sources.length,source=sources[cursor];save({status:'syncing',nextRunAt:this.clock()+settings.intervalMinutes*60000});
  try{
   const issueIds=active.filter(m=>(m.protocol||'torrent')===source.protocol&&(m.indexerId??null)===source.indexerId&&m.profileId===source.profileId).map(m=>m.issueId);
   let results;
   // A source that fails must not hold the others back: the next run starts at the following source.
   try{results=await this.search.rss({...source,issueIds});}catch(error){const waiting=error?.code==='search_rate_limited';save({status:waiting?'waiting-for-search-slot':'provider-or-submission-failed',cursor:waiting?cursor:(cursor+1)%sources.length,nextRunAt:this.clock()+(waiting||cursor+1<sources.length?30000:settings.intervalMinutes*60000)});return {status:waiting?'skipped':'failed'};}
   let submitted=0,rejected=0;
   for(const result of results.items){
    if(this.stopped||!this.settings().enabled||this.settings().revision!==settings.revision)return {status:'skipped'};
    if(!result.eligible||result.delay?.ready===false)continue;const monitor=this.monitors.get(result.issueId);
    if(!this.monitors.isEnabled(monitor)||monitor.profileId!==source.profileId||(monitor.protocol||'torrent')!==source.protocol||(monitor.indexerId??null)!==source.indexerId)continue;
    const related=this.jobs.all().filter(job=>job.issueId===result.issueId);if(!replacementPolicy(related,result.issueId,this.failedPolicy).allowed)continue;if(related.some(job=>['prepared','submitting','downloading','importing','attention','awaiting-review'].includes(job.state)))continue;
    const profile=this.profiles.list().find(row=>row.document.id===source.profileId)?.document;if(!profile)continue;
    const imported=related.filter(job=>job.state==='imported');let upgrade=false;
    if(imported.length){const baseline=profile.allowUpgrades?upgradeBaselineQuality(imported,profile):null;upgrade=baseline!==null&&shouldSeekUpgrade(imported,profile)&&result.quality&&preferenceUpgradeDecision(result.quality,baseline,profile).allowed;if(!upgrade)continue;}
    // One release that cannot be submitted does not end the run: the next candidate is tried.
    let job;try{job=await this.acquisition.submit(result.id,{upgrade,automatic:true});}catch{rejected++;if(rejected>=5)break;continue;}
    if(!job?.existing)submitted++;if(submitted>=5)break;
   }
   save({status:rejected?'provider-or-submission-failed':results.partialFailure?'partial-provider-failure':'completed',lastRunAt:this.clock(),lastResults:results.items.length,lastSubmitted:submitted,cursor:(cursor+1)%sources.length,nextRunAt:this.clock()+(cursor+1<sources.length?30000:settings.intervalMinutes*60000)});
   return {status:rejected||results.partialFailure?'failed':'succeeded'};
  }catch(error){save({status:error.code==='search_rate_limited'?'waiting-for-search-slot':'provider-or-submission-failed',nextRunAt:this.clock()+(error.code==='search_rate_limited'?30000:settings.intervalMinutes*60000)});return {status:error.code==='search_rate_limited'?'skipped':'failed'};}
 }
 start(){if(this.timer)return;this.stopped=false;this.timer=setInterval(()=>this.tick().catch(()=>{}),30000);this.timer.unref();}
 async stop(){this.stopped=true;clearInterval(this.timer);this.timer=null;if(this.running)await this.running;}
}


