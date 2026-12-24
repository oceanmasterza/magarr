import {replacementPolicy} from './failed-downloads.mjs';
import {DatabaseSync} from 'node:sqlite';
import {monitorModes,selectMonitoredIssues,normalizeMonitorIssueKinds,monitorSelectionDiagnostics} from './monitor-selection.mjs';
import {upgradeBaselineQuality,shouldSeekUpgrade} from './upgrade-plan.mjs';
import {preferenceUpgradeDecision} from './quality.mjs';
import {initializeSettingsSchema} from './settings-schema.mjs';
import {childRecords} from './metadata-store.mjs';
import {RowCache,copyJson,parseDocument} from './row-cache.mjs';
// Stands in for settings whose stored JSON is damaged: switched off, visible, and repaired by saving it again.
const damagedSettings={enabled:false,query:'',profileId:'magazine-pdf',intervalMinutes:360,protocol:'torrent',indexerId:null,revision:0,status:'damaged-record'};
// Whether a monitor searches, given the cached entry of the magazine it was created by.
function isActive(monitor,entry){
  if(!monitor?.enabled)return false;
  if(!monitor.parentEditionId)return true;
  const parent=entry?.value;
  if(!parent?.enabled||parent.revision!==monitor.parentRevision)return false;
  if(parent.selectedIssueIds)return (entry.selected??=new Set(parent.selectedIssueIds)).has(monitor.issueId);
  return parent.mode==='all'||parent.mode==='future'&&!parent.baselineIds.includes(monitor.issueId);
}
export class MonitorStore {
  constructor(filename){
    this.db=new DatabaseSync(filename);initializeSettingsSchema(this.db,'monitors');
    const decode=row=>parseDocument(row.document);
    this.children=new RowCache(this.db,{table:'monitors',key:'issue_id',decode,damaged:row=>({...damagedSettings,issueId:row.issue_id,nextSearchAt:Number.MAX_SAFE_INTEGER,failures:0})});
    this.parents=new RowCache(this.db,{table:'publication_monitors',key:'edition_id',decode,damaged:row=>({...damagedSettings,editionId:row.edition_id,mode:'none',issueKinds:['regular']})});
    this.putMonitor=this.db.prepare('INSERT INTO monitors VALUES(?,?) ON CONFLICT(issue_id) DO UPDATE SET document=excluded.document');
    this.putParent=this.db.prepare('INSERT INTO publication_monitors VALUES(?,?) ON CONFLICT(edition_id) DO UPDATE SET document=excluded.document');
  }
  // Callers edit what they are given, so each call returns its own copies.
  publications(){return this.parents.entries().map(entry=>copyJson(entry.value));}
  publication(editionId){const entry=this.parents.find(editionId);return entry?copyJson(entry.value):null;}
  configurePublicationBatch({items,patch},metadata,profiles){
    const allowed=['enabled','mode','profileId','protocol','intervalMinutes','issueKinds'];
    if(!Array.isArray(items)||!items.length||items.length>100||new Set(items.map(i=>i?.editionId)).size!==items.length||!patch||typeof patch!=='object'||Array.isArray(patch)||!Object.keys(patch).length||Object.keys(patch).some(k=>!allowed.includes(k)))throw new Error('Invalid bulk monitor settings');
    this.db.exec('BEGIN IMMEDIATE');
    try{
      const saved=[];
      for(const item of items){
        if(!item||!Number.isInteger(item.expectedRevision)||item.expectedRevision<0)throw new Error('Revision required for each edition');
        const edition=metadata.get('edition',item.editionId),publication=edition&&metadata.get('publication',edition.document.publicationId);
        if(!publication)throw new Error('Unknown publication edition');
        const before=this.publication(item.editionId);
        saved.push(this.configurePublication({enabled:false,query:publication.document.aliases?.[0]||publication.document.title,...before,...patch,...(patch.protocol&&patch.protocol!==before?.protocol?{indexerId:null}:{}),editionId:item.editionId,expectedRevision:item.expectedRevision},metadata,profiles));
      }
      this.db.exec('COMMIT');return {items:saved};
    }catch(error){this.db.exec('ROLLBACK');throw error;}
  }
  configurePublication({editionId,enabled,mode='future',query,profileId='magazine-pdf',intervalMinutes=360,protocol='torrent',indexerId=null,expectedRevision,issueKinds},metadata,profiles){
    if(!metadata.get('edition',editionId)||typeof enabled!=='boolean'||!monitorModes.includes(mode)||!['torrent','usenet','auto'].includes(protocol)||typeof query!=='string'||query.trim().length<2||query.length>100||!Number.isInteger(intervalMinutes)||intervalMinutes<60||intervalMinutes>10080||!profiles.list().some(p=>p.document.id===profileId))throw new Error('Invalid publication monitor settings');
    if(protocol==='auto'&&indexerId!==null&&indexerId!=='all'||indexerId!==null&&(indexerId!=='all'&&(!Number.isSafeInteger(indexerId)||indexerId<1)))throw Error('Invalid monitor tracker');
    const old=this.publication(editionId);
    issueKinds=normalizeMonitorIssueKinds(issueKinds===undefined?old?.issueKinds:issueKinds);
    if(expectedRevision!==undefined&&expectedRevision!==(old?.revision||0))throw Object.assign(new Error('revision_conflict'),{status:409,code:'revision_conflict'});
    const baselineIds=old?.baselineIds||childRecords(metadata,'issue',[editionId]).map(i=>i.id);
    const document={editionId,enabled,mode,issueKinds,query:query.trim(),profileId,intervalMinutes,protocol,indexerId,baselineIds,revision:(old?.revision||0)+1};
    this.putParent.run(editionId,JSON.stringify(document));return document;
  }
  reconcilePublications(metadata,profiles,jobs=[]){
    const parents=this.publications().filter(p=>p.enabled);if(!parents.length)return;
    const byEdition=Map.groupBy(metadata.list('issue'),issue=>issue.document.editionId),imported=jobs.filter(job=>job.state==='imported');
    let failure=null;
    // One commit for the whole run: a commit waits for the disk, and one per issue stopped the server for minutes on
    // a large library. A magazine that fails (a missing profile) is undone alone and does not hold back the others.
    const own=!this.db.isTransaction;if(own){this.children.view();this.db.exec('BEGIN IMMEDIATE');}
    try{
      // Each issue is written at most once below, so the settings read here stay right for the whole run.
      const existing=this.children.view().entries;
      for(const parent of parents){
        this.db.exec('SAVEPOINT magazine');
        try{this.reconcilePublication(parent,byEdition.get(parent.editionId)||[],imported,existing,metadata,profiles);}
        catch(error){this.db.exec('ROLLBACK TO magazine');failure??=error;}
        this.db.exec('RELEASE magazine');
      }
      if(own)this.db.exec('COMMIT');
    }catch(error){if(own)this.db.exec('ROLLBACK');throw error;}
    if(failure)throw failure;
  }
  // The same for one magazine, reading only its own issues: what adding a magazine needs, whatever the size of the library.
  reconcileEdition(editionId,metadata,profiles,jobs=[]){
    const parent=this.publication(editionId);if(!parent?.enabled)return;
    const issues=childRecords(metadata,'issue',[editionId]),own=!this.db.isTransaction;
    if(own){this.children.view();this.db.exec('BEGIN IMMEDIATE');}
    try{this.reconcilePublication(parent,issues,jobs.filter(job=>job.state==='imported'),this.children.view().entries,metadata,profiles);if(own)this.db.exec('COMMIT');}
    catch(error){if(own)this.db.exec('ROLLBACK');throw error;}
  }
  // "New issues only" counts from the issues the magazine has now.
  rebasePublication(editionId,metadata){
    const parent=this.publication(editionId);if(!parent)return;
    this.putParent.run(editionId,JSON.stringify({...parent,baselineIds:childRecords(metadata,'issue',[editionId]).map(issue=>issue.id)}));
  }
  reconcilePublication(parent,issues,imported,existing,metadata,profiles){
    const before=JSON.stringify(parent);
    parent.selectedIssueIds=selectMonitoredIssues(parent,issues,imported);
    parent.selectionDiagnostics=monitorSelectionDiagnostics(parent,issues,parent.selectedIssueIds);
    const after=JSON.stringify(parent);if(after!==before)this.putParent.run(parent.editionId,after);
    const selected=new Set(parent.selectedIssueIds);
    for(const issue of issues){
      if(!selected.has(issue.id))continue;
      const old=existing.get(issue.id)?.value;
      // Explicit issue settings always win, including a user's opt-out.
      if(old&&(!old.parentEditionId||old.parentRevision===parent.revision))continue;
      const query=(parent.query+' '+(issue.document.number||issue.document.coverLabel)).slice(0,150);
      const child=this.build({issueId:issue.id,enabled:true,query,profileId:parent.profileId,intervalMinutes:parent.intervalMinutes,protocol:parent.protocol,indexerId:parent.indexerId??null},metadata,profiles);
      this.save({...child,parentEditionId:parent.editionId,parentRevision:parent.revision});
    }
  }
  isEnabled(monitor){return isActive(monitor,monitor?.parentEditionId&&this.parents.find(monitor.parentEditionId));}
  // isEnabled for the whole library, reading the magazines' settings once.
  enabled(){
    const parents=new Map(this.parents.entries().map(entry=>[entry.key,entry]));
    return this.list().filter(monitor=>isActive(monitor,parents.get(monitor.parentEditionId)));
  }
  list(){return this.children.entries().map(entry=>copyJson(entry.value));}
  get(id){const entry=this.children.find(id);return entry?copyJson(entry.value):null;}
  save(document){this.putMonitor.run(document.issueId,JSON.stringify(document));return document;}
  configure(input,metadata,profiles){return this.save(this.build(input,metadata,profiles));}
  // Checked settings for one issue, not yet saved.
  build({issueId,enabled,query,profileId='magazine-pdf',intervalMinutes=360,protocol='torrent',indexerId=null,expectedRevision},metadata,profiles){
    if(!['torrent','usenet','auto'].includes(protocol))throw new Error('Invalid monitor protocol');
    if(!metadata.get('issue',issueId)||typeof enabled!=='boolean'||typeof query!=='string'||query.trim().length<2||query.length>150||!Number.isInteger(intervalMinutes)||intervalMinutes<60||intervalMinutes>10080||!profiles.list().some(p=>p.document.id===profileId))throw new Error('Invalid monitor settings');
    if(protocol==='auto'&&indexerId!==null&&indexerId!=='all'||indexerId!==null&&(indexerId!=='all'&&(!Number.isSafeInteger(indexerId)||indexerId<1)))throw Error('Invalid monitor tracker');
    const old=this.get(issueId);
    if(expectedRevision!==undefined&&expectedRevision!==(old?.revision||0))throw Object.assign(new Error('revision_conflict'),{status:409,code:'revision_conflict'});
    return {issueId,enabled,query:query.trim(),profileId,intervalMinutes,protocol,indexerId,nextSearchAt:0,status:enabled?'waiting':'disabled',revision:(old?.revision||0)+1,failures:0};
  }
  close(){this.db.close();}
  queueMissingSearches(issueIds,jobs){
    if(!Array.isArray(issueIds)||!issueIds.length||issueIds.length>100||issueIds.some(id=>typeof id!=='string'||id.length>128)||new Set(issueIds).size!==issueIds.length)throw Object.assign(Error('Select between 1 and 100 unique issues'),{status:400,code:'invalid_issue_selection'});
    const queued=[],skipped=[];
    this.db.exec('BEGIN IMMEDIATE');
    try{
      for(const issueId of issueIds){
        const monitor=this.get(issueId);
        if(!this.isEnabled(monitor)||jobs.some(job=>job.issueId===issueId&&['prepared','submitting','downloading','importing','imported','attention','awaiting-review'].includes(job.state))){skipped.push(issueId);continue;}
        this.save({...monitor,nextSearchAt:0,status:'search-queued',failures:0,revision:monitor.revision+1});
        queued.push(issueId);
      }
      this.db.exec('COMMIT');return {queued,skipped,intervalSeconds:30};
    }catch(error){this.db.exec('ROLLBACK');throw error;}
  }
  queueUpgradeSearches(issueIds,jobs,profiles){
    if(!Array.isArray(issueIds)||!issueIds.length||issueIds.length>100||issueIds.some(id=>typeof id!=='string'||id.length>128)||new Set(issueIds).size!==issueIds.length)throw Object.assign(Error('Select between 1 and 100 unique issues'),{status:400,code:'invalid_issue_selection'});
    const queued=[],skipped=[];this.db.exec('BEGIN IMMEDIATE');
    try{for(const issueId of issueIds){const monitor=this.get(issueId),parent=monitor?.parentEditionId?this.publication(monitor.parentEditionId):null,profileId=monitor?.parentEditionId?parent?.profileId:monitor?.profileId,related=jobs.filter(job=>job.issueId===issueId),profile=profiles.list().find(row=>row.document.id===profileId)?.document,imported=related.filter(job=>job.state==='imported');
      if(!this.isEnabled(monitor)||!profile||!profile.allowUpgrades||!imported.length||related.some(job=>['prepared','submitting','downloading','importing','attention','awaiting-review'].includes(job.state))||!shouldSeekUpgrade(imported,profile)){skipped.push(issueId);continue;}
      this.save({...monitor,nextSearchAt:0,status:'upgrade-search-queued',failures:0,revision:monitor.revision+1});queued.push(issueId);
    }this.db.exec('COMMIT');return {queued,skipped,intervalSeconds:30};}catch(error){this.db.exec('ROLLBACK');throw error;}
  }
}
export class MonitorWorker {
  constructor({store,metadata,profiles,jobs,search,acquisition,publisherRefresh=null,failedPolicy={},clock=Date.now}){Object.assign(this,{store,metadata,profiles,jobs,search,acquisition,publisherRefresh,failedPolicy,clock});this.running=null;this.timer=null;}
  tick(){if(this.running)return this.running;this.running=this.run().finally(()=>{this.running=null;});return this.running;}
  async run(){
    if(this.publisherRefresh)await this.publisherRefresh.tick();
    // Magazines that did reconcile are still searched; the failure is then reported as this run's outcome.
    let failure=null;try{this.store.reconcilePublications(this.metadata,this.profiles,this.jobs.all());}catch(error){failure=error;}
    await this.searchNext();
    if(failure)throw failure;
  }
  async searchNext(){
    const monitor=this.store.enabled().filter(m=>m.nextSearchAt<=this.clock()).sort((a,b)=>a.nextSearchAt-b.nextSearchAt)[0];if(!monitor)return;
    // At most one query per tick. Recheck user settings after each asynchronous search.
    const save=patch=>{const current=this.store.get(monitor.issueId);if(current?.revision===monitor.revision&&current.enabled)this.store.save({...current,...patch});};
    const nextSearchAt=this.clock()+monitor.intervalMinutes*60000;
    const related=this.jobs.all().filter(j=>j.issueId===monitor.issueId),profile=this.profiles.list().find(p=>p.document.id===monitor.profileId)?.document;
    if(!replacementPolicy(related,monitor.issueId,this.failedPolicy).allowed){save({status:'failed-download-needs-review',nextSearchAt});return;}
    const imported=related.filter(j=>j.state==='imported');
    const baseline=imported.length&&profile?.allowUpgrades?upgradeBaselineQuality(imported,profile):null;
    const seekUpgrade=imported.length&&shouldSeekUpgrade(imported,profile);
    if(related.some(j=>['prepared','submitting','downloading','importing','attention'].includes(j.state))||imported.length&&!seekUpgrade){save({status:'acquired-or-in-progress',nextSearchAt});return;}
    save({status:'searching',nextSearchAt});
    try{
      const result=await this.search.search({query:monitor.query,profileId:monitor.profileId,issueId:monitor.issueId,protocol:monitor.protocol||'torrent',indexerId:monitor.indexerId??null},{automatic:true});
      const current=this.store.get(monitor.issueId);if(!this.store.isEnabled(current)||current.revision!==monitor.revision)return;
      const matches=result.items.filter(i=>i.eligible&&i.issueId===monitor.issueId&&(!seekUpgrade||i.quality&&preferenceUpgradeDecision(i.quality,baseline,profile).allowed)),eligible=matches.filter(i=>i.delay?.ready!==false);
      if(!eligible.length&&matches.length){save({status:'download-delay',lastSearchAt:this.clock(),failures:0,nextSearchAt:Math.max(this.clock()+30000,Math.min(...matches.map(i=>i.delay.readyAt)))});return;}
      if(!eligible.length){save({status:'no-eligible-release',lastSearchAt:this.clock(),failures:0});return;}
      // A release that cannot be grabbed must not hide the next one. Stop as soon as a submission may have reached a client.
      let submitted;
      for(const [index,item]of eligible.slice(0,5).entries()){
        try{submitted=await this.acquisition.submit(item.id,{upgrade:!!seekUpgrade,automatic:true});break;}
        catch(error){
          if(error?.code==='submission_busy'){save({status:'waiting-for-search-slot',nextSearchAt:this.clock()+60000});return;}
          if(['submission_requires_reconciliation','client_preparation_failed'].includes(error?.code)||index===Math.min(eligible.length,5)-1||this.jobs.all().some(j=>j.issueId===monitor.issueId&&['prepared','submitting','downloading','importing','attention'].includes(j.state)))throw error;
          const latest=this.store.get(monitor.issueId);if(!this.store.isEnabled(latest)||latest.revision!==monitor.revision)return;
        }
      }
      save({status:submitted?.existing?'no-upgrade-available':'submitted',lastSearchAt:this.clock(),failures:0});
    }catch(error){
      // Another search holding the slot is not an indexer failure: try again shortly without counting it.
      if(error?.code==='search_rate_limited'){save({status:'waiting-for-search-slot',nextSearchAt:this.clock()+60000});return;}
      const failures=(monitor.failures||0)+1;
      save({status:failures>=5?'attention':'retry-scheduled',failures,nextSearchAt:failures>=5?Number.MAX_SAFE_INTEGER:nextSearchAt});
    }
  }
  start(){if(this.timer)return;this.timer=setInterval(()=>this.tick().catch(()=>{}),30000);this.timer.unref();return this.tick();}
  async stop(){clearInterval(this.timer);this.timer=null;if(this.running)await this.running;}
}

