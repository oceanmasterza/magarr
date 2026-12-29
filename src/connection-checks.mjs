// Asks every enabled download client, every indexer in use and Prowlarr whether it answers, on a schedule, as
// upstream CheckHealthCommand does. Without it a client that is not running is only noticed while a download is
// being followed or a search runs. The answers go into the same record (source-health.mjs) that polls and
// searches write, so System > Status names a client or indexer after two failed checks in a row and drops it
// at the first answer.
const minute=60000;
// A download client or Prowlarr is one small request to a program on the same network: every 15 minutes.
// An indexer is asked every 6 hours, upstream's health check interval, because its test is a request against
// the account's daily limit. A poll, search or RSS sync that was answered counts as a check, so an indexer
// that is searched regularly is never asked by this task at all.
export const checkIntervalMs={client:15*minute,prowlarr:15*minute,indexer:360*minute};
// While it keeps failing: a local program is asked again sooner, so the message goes soon after it is started.
const failingIntervalMs={client:5*minute,prowlarr:5*minute,indexer:30*minute};
// A first failure is asked again after a minute: something that is down shows after about a minute, and one
// lost request never shows.
const confirmMs=minute;
// A refused sign-in or a used-up request limit is not helped by asking again, and repeated sign-ins with a wrong
// password lock accounts. After the confirming check: 1, 3, 6, 12, then 24 hours, as upstream EscalationBackOff.
const slowReasons=new Set(['unauthorized','limit_reached']);
const slowStepsMs=[60,180,360,720,1440].map(minutes=>minutes*minute);
export class ConnectionChecks{
 constructor({downloadClients=null,indexerRegistry=null,health={},prowlarrConfigured=()=>false,clock=Date.now,timeoutMs={client:10000,prowlarr:10000,indexer:15000}}={}){
  Object.assign(this,{downloadClients,indexerRegistry,health,prowlarrConfigured,clock,timeoutMs});
  this.state=new Map();this.running=new Map();this.revisions={};this.nudgedAt=0;
 }
 // Enabled clients, indexers with RSS or a search switched on, and Prowlarr when its connection is saved.
 sources(){
  const list=[];
  for(const entry of this.downloadClients?.status().items||[])if(entry.enabled&&!entry.restartRequired)list.push({key:'client:'+entry.id,kind:'client',health:this.health.clients,run:()=>this.downloadClients.check(entry.id,{deadlineMs:this.timeoutMs.client})});
  for(const item of this.indexerRegistry?.status().items||[])if(item.enableRss||item.enableAutomaticSearch||item.enableInteractiveSearch)list.push({key:'indexer:'+item.id,kind:'indexer',health:this.health.indexers,run:()=>this.indexerRegistry.check(item.id,{timeoutMs:this.timeoutMs.indexer})});
  let prowlarr=false;try{prowlarr=!!this.indexerRegistry&&this.prowlarrConfigured()===true;}catch{/* not set up */}
  if(prowlarr)list.push({key:'indexer:prowlarr',kind:'prowlarr',health:this.health.indexers,run:()=>this.indexerRegistry.check('prowlarr',{timeoutMs:this.timeoutMs.prowlarr})});
  // Saved client or indexer settings are checked again at once: a corrected password must not wait out a back-off.
  for(const [kind,registry] of [['client',this.downloadClients],['indexer',this.indexerRegistry]]){const revision=registry?.status().revision;if(revision!==this.revisions[kind]){if(kind in this.revisions)for(const source of list)if(source.kind===kind)this.state.set(source.key,{failures:0,checkedAt:0,asap:true});this.revisions[kind]=revision;}}
  const known=new Set(list.map(source=>source.key));for(const key of this.state.keys())if(!known.has(key))this.state.delete(key);
  return list;
 }
 // When a source is next asked. 0 means it has not been asked or answered since the start.
 dueAt(source){
  const state=this.state.get(source.key),row=source.health?.get(source.key)||null;
  // A poll or search that failed is already waiting before it asks again: never before that wait ends.
  const wait=row?.retryAt||0;
  if(state?.asap)return wait;
  if(row&&state?.failures)return Math.max(state.nextCheckAt,wait);
  // Seen failing by a poll or a search, not yet by a check: confirmed a minute later, a refused sign-in or a used-up limit an hour later.
  if(row)return Math.max(wait,row.lastFailureAt+(slowReasons.has(row.reason)?slowStepsMs[0]:confirmMs),(state?.checkedAt||0)+confirmMs);
  const last=Math.max(state?.checkedAt||0,source.health?.answeredAt?.(source.key)||0);
  return last?last+checkIntervalMs[source.kind]:0;
 }
 nextDueAt(){const times=this.sources().map(source=>this.dueAt(source));return times.length?Math.max(Math.min(...times),this.clock()):null;}
 anyDue(){const now=this.clock();return this.sources().some(source=>this.dueAt(source)<=now);}
 // One attempt, with the time limit of its kind. Two callers asking the same source share the one request.
 check(source){
  if(this.running.has(source.key))return this.running.get(source.key);
  const before=this.state.get(source.key),failing=!!source.health?.get(source.key);
  const work=(async()=>{
   let result;try{result=await source.run();}catch{result=null;}
   const now=this.clock();
   // Not a verdict on the client or indexer (it was removed meanwhile, or its change needs a restart): asked again next time.
   if(!result){this.state.set(source.key,{failures:0,checkedAt:now});return null;}
   if(result.ok){this.state.set(source.key,{failures:0,checkedAt:now});return true;}
   const failures=(failing?before?.failures||0:0)+1;
   const wait=failures===1?confirmMs:slowReasons.has(result.reason)?slowStepsMs[Math.min(failures-2,slowStepsMs.length-1)]:failingIntervalMs[source.kind];
   this.state.set(source.key,{failures,checkedAt:now,nextCheckAt:now+wait,reason:result.reason});return false;
  })().finally(()=>this.running.delete(source.key));
  this.running.set(source.key,work);return work;
 }
 // The scheduled task. On its timer ({due:true}) only what is due is asked; started by hand it asks everything now.
 // All at the same time: one that does not answer does not hold up the others.
 async tick({due=false}={}){
  const now=this.clock(),chosen=this.sources().filter(source=>!due||this.dueAt(source)<=now);
  const results=await Promise.all(chosen.map(source=>this.check(source)));
  return {checked:chosen.length,failed:results.filter(result=>result===false).length};
 }
 // Called when System > Status is read. A local program that is shown as not answering is asked again in the
 // background, at most once a minute, so the message goes soon after the program is started. Never an indexer,
 // and never a refused sign-in. Nothing waits for it.
 nudge(){
  const now=this.clock();if(this.stopped||now-this.nudgedAt<minute)return 0;
  let chosen=[];try{chosen=this.sources().filter(source=>{const row=source.kind!=='indexer'&&source.health?.get(source.key);return row&&row.reason==='unreachable';});}catch{/* the settings could not be read */}
  if(!chosen.length)return 0;
  this.nudgedAt=now;for(const source of chosen)this.check(source).catch(()=>{});
  return chosen.length;
 }
 start(){
  if(this.timer)return;this.stopped=false;
  const run=()=>{try{if(!this.stopped&&this.anyDue())this.tick({due:true}).catch(()=>{});}catch{/* the settings could not be read; asked again in a minute */}};
  this.timer=setInterval(run,minute);this.timer.unref();run();
 }
 stop(){this.stopped=true;clearInterval(this.timer);this.timer=null;}
}
