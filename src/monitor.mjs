import {replacementPolicy} from './failed-downloads.mjs';
import {DatabaseSync} from 'node:sqlite';
import {monitorModes,selectMonitoredIssues,normalizeMonitorIssueKinds,monitorSelectionDiagnostics} from './monitor-selection.mjs';
import {upgradeBaselineQuality,shouldSeekUpgrade} from './upgrade-plan.mjs';
import {preferenceUpgradeDecision} from './quality.mjs';
import {initializeSettingsSchema} from './settings-schema.mjs';
export class MonitorStore {
  constructor(filename){this.db=new DatabaseSync(filename);initializeSettingsSchema(this.db,'monitors');}
  publications(){return this.db.prepare('SELECT document FROM publication_monitors ORDER BY edition_id').all().map(r=>JSON.parse(r.document));}
  configurePublicationBatch({items,patch},metadata,profiles){
    const allowed=['enabled','mode','profileId','protocol','intervalMinutes','issueKinds'];
    if(!Array.isArray(items)||!items.length||items.length>100||new Set(items.map(i=>i?.editionId)).size!==items.length||!patch||typeof patch!=='object'||Array.isArray(patch)||!Object.keys(patch).length||Object.keys(patch).some(k=>!allowed.includes(k)))throw new Error('Invalid bulk monitor settings');
    this.db.exec('BEGIN IMMEDIATE');
    try{
      const existing=this.publications(),saved=[];
      for(const item of items){
        if(!item||!Number.isInteger(item.expectedRevision)||item.expectedRevision<0)throw new Error('Revision required for each edition');
        const edition=metadata.get('edition',item.editionId),publication=edition&&metadata.get('publication',edition.document.publicationId);
        if(!publication)throw new Error('Unknown publication edition');
        const before=existing.find(m=>m.editionId===item.editionId);
        saved.push(this.configurePublication({enabled:false,query:publication.document.aliases?.[0]||publication.document.title,...before,...patch,...(patch.protocol&&patch.protocol!==before?.protocol?{indexerId:null}:{}),editionId:item.editionId,expectedRevision:item.expectedRevision},metadata,profiles));
      }
      this.db.exec('COMMIT');return {items:saved};
    }catch(error){this.db.exec('ROLLBACK');throw error;}
  }
  configurePublication({editionId,enabled,mode='future',query,profileId='magazine-pdf',intervalMinutes=360,protocol='torrent',indexerId=null,expectedRevision,issueKinds},metadata,profiles){
    if(!metadata.get('edition',editionId)||typeof enabled!=='boolean'||!monitorModes.includes(mode)||!['torrent','usenet','auto'].includes(protocol)||typeof query!=='string'||query.trim().length<2||query.length>100||!Number.isInteger(intervalMinutes)||intervalMinutes<60||intervalMinutes>10080||!profiles.list().some(p=>p.document.id===profileId))throw new Error('Invalid publication monitor settings');
    if(protocol==='auto'&&indexerId!==null&&indexerId!=='all'||indexerId!==null&&(indexerId!=='all'&&(!Number.isSafeInteger(indexerId)||indexerId<1)))throw Error('Invalid monitor tracker');
    const old=this.publications().find(m=>m.editionId===editionId);
    issueKinds=normalizeMonitorIssueKinds(issueKinds===undefined?old?.issueKinds:issueKinds);
    if(expectedRevision!==undefined&&expectedRevision!==(old?.revision||0))throw Object.assign(new Error('revision_conflict'),{status:409,code:'revision_conflict'});
    const baselineIds=old?.baselineIds||metadata.list('issue').filter(i=>i.document.editionId===editionId).map(i=>i.id);
    const document={editionId,enabled,mode,issueKinds,query:query.trim(),profileId,intervalMinutes,protocol,indexerId,baselineIds,revision:(old?.revision||0)+1};
    this.db.prepare('INSERT INTO publication_monitors VALUES(?,?) ON CONFLICT(edition_id) DO UPDATE SET document=excluded.document').run(editionId,JSON.stringify(document));return document;
  }
  reconcilePublications(metadata,profiles,jobs=[]){
    const parents=this.publications().filter(p=>p.enabled);if(!parents.length)return;
    const issues=metadata.list('issue');
    for(const parent of parents){
     parent.selectedIssueIds=selectMonitoredIssues(parent,issues,jobs);
     parent.selectionDiagnostics=monitorSelectionDiagnostics(parent,issues,parent.selectedIssueIds);
     this.db.prepare('UPDATE publication_monitors SET document=? WHERE edition_id=?').run(JSON.stringify(parent),parent.editionId);
     for(const issue of issues){
      if(!parent.selectedIssueIds.includes(issue.id))continue;
      const old=this.get(issue.id);
      // Explicit issue settings always win, including a user's opt-out.
      if(old&&(!old.parentEditionId||old.parentRevision===parent.revision))continue;
      const query=(parent.query+' '+(issue.document.number||issue.document.coverLabel)).slice(0,150);
      const child=this.configure({issueId:issue.id,enabled:true,query,profileId:parent.profileId,intervalMinutes:parent.intervalMinutes,protocol:parent.protocol,indexerId:parent.indexerId??null},metadata,profiles);
      this.save({...child,parentEditionId:parent.editionId,parentRevision:parent.revision});
     }
    }
  }
  isEnabled(monitor){
    if(!monitor?.enabled)return false;
    if(!monitor.parentEditionId)return true;
    const parent=this.publications().find(p=>p.editionId===monitor.parentEditionId);
    return !!parent?.enabled&&parent.revision===monitor.parentRevision&&(parent.selectedIssueIds?parent.selectedIssueIds.includes(monitor.issueId):parent.mode==='all'||parent.mode==='future'&&!parent.baselineIds.includes(monitor.issueId));
  }
  list(){return this.db.prepare('SELECT document FROM monitors ORDER BY issue_id').all().map(r=>JSON.parse(r.document));}
  get(id){const row=this.db.prepare('SELECT document FROM monitors WHERE issue_id=?').get(id);return row?JSON.parse(row.document):null;}
  save(document){this.db.prepare('INSERT INTO monitors VALUES(?,?) ON CONFLICT(issue_id) DO UPDATE SET document=excluded.document').run(document.issueId,JSON.stringify(document));return document;}
  configure({issueId,enabled,query,profileId='magazine-pdf',intervalMinutes=360,protocol='torrent',indexerId=null,expectedRevision},metadata,profiles){
    if(!['torrent','usenet','auto'].includes(protocol))throw new Error('Invalid monitor protocol');
    if(!metadata.get('issue',issueId)||typeof enabled!=='boolean'||typeof query!=='string'||query.trim().length<2||query.length>150||!Number.isInteger(intervalMinutes)||intervalMinutes<60||intervalMinutes>10080||!profiles.list().some(p=>p.document.id===profileId))throw new Error('Invalid monitor settings');
    if(protocol==='auto'&&indexerId!==null&&indexerId!=='all'||indexerId!==null&&(indexerId!=='all'&&(!Number.isSafeInteger(indexerId)||indexerId<1)))throw Error('Invalid monitor tracker');
    const old=this.get(issueId);
    if(expectedRevision!==undefined&&expectedRevision!==(old?.revision||0))throw Object.assign(new Error('revision_conflict'),{status:409,code:'revision_conflict'});
    return this.save({issueId,enabled,query:query.trim(),profileId,intervalMinutes,protocol,indexerId,nextSearchAt:0,status:enabled?'waiting':'disabled',revision:(old?.revision||0)+1,failures:0});
  }
  close(){this.db.close();}
  queueMissingSearches(issueIds,jobs){
    if(!Array.isArray(issueIds)||!issueIds.length||issueIds.length>100||issueIds.some(id=>typeof id!=='string'||id.length>128)||new Set(issueIds).size!==issueIds.length)throw Error('Select between 1 and 100 unique issues');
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
    try{for(const issueId of issueIds){const monitor=this.get(issueId),parent=monitor?.parentEditionId?this.publications().find(row=>row.editionId===monitor.parentEditionId):null,profileId=monitor?.parentEditionId?parent?.profileId:monitor?.profileId,related=jobs.filter(job=>job.issueId===issueId),profile=profiles.list().find(row=>row.document.id===profileId)?.document,imported=related.filter(job=>job.state==='imported');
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
    this.store.reconcilePublications(this.metadata,this.profiles,this.jobs.all());
    const monitor=this.store.list().filter(m=>this.store.isEnabled(m)&&m.nextSearchAt<=this.clock()).sort((a,b)=>a.nextSearchAt-b.nextSearchAt)[0];if(!monitor)return;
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
      const submitted=await this.acquisition.submit(eligible[0].id,{upgrade:!!seekUpgrade,automatic:true});
      save({status:submitted?.existing?'no-upgrade-available':'submitted',lastSearchAt:this.clock(),failures:0});
    }catch{
      const failures=(monitor.failures||0)+1;
      save({status:failures>=5?'attention':'retry-scheduled',failures,nextSearchAt:failures>=5?Number.MAX_SAFE_INTEGER:nextSearchAt});
    }
  }
  start(){if(this.timer)return;this.timer=setInterval(()=>this.tick().catch(()=>{}),30000);this.timer.unref();return this.tick();}
  async stop(){clearInterval(this.timer);this.timer=null;if(this.running)await this.running;}
}

