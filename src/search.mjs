import {knownFailedRelease} from './failed-downloads.mjs';
import {indexerPolicy,sourceEligibility} from './indexer-policy.mjs';
import {randomUUID} from 'node:crypto';
import {resolveRelease} from './matcher.mjs';
import {evaluateQuality,compareQualityPreferences} from './quality.mjs';
import {confirmReview} from './release-review.mjs';
function boundedRelease(value){
 if(!value||typeof value.title!=='string'||!value.title.trim()||value.title.length>2000)return null;
 const release={title:value.title,size:Number.isSafeInteger(value.size)&&value.size>0?value.size:null,seeders:Number.isSafeInteger(value.seeders)&&value.seeders>=0?value.seeders:null,leechers:Number.isSafeInteger(value.leechers)&&value.leechers>=0?value.leechers:null};
 const name=value.indexerName??value.indexer;
 if(typeof name==='string'&&name.trim()&&name.length<=120&&!/[\x00-\x1f\x7f]|:\/\//.test(name))release.indexerName=name.trim();
 if(Number.isSafeInteger(value.indexerId)&&value.indexerId>0)release.indexerId=value.indexerId;
 // A magnet-only result has no downloadUrl: its magnet address is what the grab uses.
 for(const [key,limit]of [['downloadUrl',16384],['magnetUrl',16384],['guid',8192]])if(typeof value[key]==='string'&&value[key].length<=limit)release[key]=value[key];
 if(typeof value.infoHash==='string'&&/^[A-Fa-f0-9]{40}$/.test(value.infoHash))release.infoHash=value.infoHash.toLowerCase();
 if(typeof value.publishDate==='string'&&value.publishDate.length<=128&&/^(?:\d{4}-\d{2}-\d{2}T|(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun),? \d{1,2} [A-Za-z]{3} \d{4} )/.test(value.publishDate)){const time=Date.parse(value.publishDate);if(Number.isFinite(time)&&time>=0)release.publishDate=new Date(time).toISOString();}
 return release;
}
const monthNames=['January','February','March','April','May','June','July','August','September','October','November','December'];
const notConfigured=error=>error?.code==='connection_not_configured'||/not configured|credential missing/i.test(error?.message||'');
// Nothing to search is an answer for the user ("set up an indexer"), not a provider failure.
const unconfigured=()=>Object.assign(new Error('connection_not_configured'),{status:409,code:'connection_not_configured'});
// Evaluate every release an indexer returned, then keep the best. Truncating
// before matching used to drop the wanted issue behind unrelated releases.
const MAX_EVALUATED=3000,MAX_RETURNED=500;
// Remembered results are bounded per kind, so background searches (automatic, RSS) can never
// push out a result the user is still looking at.
const MAX_INTERACTIVE=5000,MAX_BACKGROUND=1000;
// An issue search asks more than one way: indexers match every query word, so
// "Title 142" alone never finds a release named "Title - March 2026".
export function issueQueries(query,target){
 const base=String(query||'').trim(),queries=[base],title=typeof target?.publicationTitle==='string'?target.publicationTitle.trim():'';
 if(!target||!title)return queries;
 const add=value=>{const text=value.replace(/\s+/g,' ').trim().slice(0,150);if(text.length>=2&&!queries.some(q=>q.toLowerCase()===text.toLowerCase()))queries.push(text);};
 const date=/^((?:19|20)\d{2})(?:-(\d{2}))?/.exec(typeof target.coverDate==='string'?target.coverDate:'');
 if(date)add(title+' '+date[1]);
 if(typeof target.number==='string'&&/^\d{1,6}$/.test(target.number))add(title+' '+target.number);
 if(date?.[2]&&monthNames[Number(date[2])-1])add(title+' '+monthNames[Number(date[2])-1]+' '+date[1]);
 return queries.slice(0,3);
}
// How often a publication appears, for the matcher: a stored frequency word, or a stored cadence
// ({amount,unit}, as the forecast uses). Undefined when neither is stored; the matcher then reads it
// from the catalogue's own issue dates.
export function publicationFrequency(document){
 if(typeof document?.frequency==='string'&&document.frequency.trim())return document.frequency.trim().toLowerCase().slice(0,40);
 const unit=document?.cadence?.unit;
 return {day:'daily',week:'weekly',month:'monthly',year:'yearly'}[unit];
}
// How long a search waits for its indexers, in milliseconds: for each wording (round) and in all (total). One that has
// not answered by then is named in the result as timed out. With a single indexer there is nothing else to show, so
// it is given longer. A search nobody is waiting for (automatic, RSS) is given longer too. slow is how long an
// indexer is waited for when its last answer took longer than a round.
export const searchDeadlines={interactive:{round:10000,total:20000,slow:2500},single:{round:20000,total:30000},background:{round:20000,total:45000}};
export class SearchService {
  constructor({metadata,profiles,client,usenetClient=null,indexerId=null,category=7010,clock=Date.now,statistics=null,blocklist=null,sourcePolicy={},jobs=null,delayPolicy=null,indexerSettings=null,supportedFormats=['pdf','epub','cbz'],assumeUntaggedLanguage=false,deadlines=searchDeadlines}){this.deadlines={...searchDeadlines,...deadlines};this.assumeUntaggedLanguage=assumeUntaggedLanguage===true;this.indexerSettings=indexerSettings;this.supportedFormats=supportedFormats;this.jobs=jobs;this.delayPolicy=delayPolicy;this.sourcePolicy=indexerPolicy(sourcePolicy);Object.assign(this,{metadata,profiles,client,usenetClient,indexerId,category,clock,statistics,blocklist});this.results=new Map();this.lastSearch=-Infinity;this.busy=false;}
  catalogue(){
    const editions=new Map(this.metadata.list('edition').map(record=>[record.id,record]));
    const publications=new Map(this.metadata.list('publication').map(record=>[record.id,record]));
    return this.metadata.list('issue').flatMap(record=>{
      const edition=editions.get(record.document.editionId);if(!edition)return [];
      const publication=publications.get(edition.document.publicationId);
      return [{...record.document,id:record.id,publicationId:edition.document.publicationId,publicationTitle:publication?.document.title,publicationAliases:publication?.document.aliases||[],publicationFrequency:publicationFrequency(publication?.document),edition:edition.document.label,language:edition.document.language}];
    });
  }
  sourcePermitted(candidate,{automatic=false,issueId=candidate?.issueId}={}){if(!this.indexerSettings)return true;const source=candidate?.source==='newznab'?'newznab':Number.isSafeInteger(candidate?.release?.indexerId)?'prowlarr-'+candidate.release.indexerId:null;if(!source)return false;return this.indexerSettings.allows(source,candidate.policyMode==='rss'?'rss':automatic?'automatic':'interactive',{issueId});}
  review({resultId,issueId,confirmed,note}){
    const candidate=this.results.get(resultId);
    if(!candidate||candidate.expiresAt<=this.clock())throw new Error('Invalid or expired search result');
    if(!this.sourcePermitted(candidate,{issueId}))throw new Error('source_policy_rejected');
    if(!this.supportedFormats.includes(evaluateQuality(candidate.release,this.profiles.list().find(p=>p.document.id===candidate.profileId)?.document).format))throw Error('Unsupported document inspector');
    if(knownFailedRelease(candidate.release,candidate.protocol,this.jobs?.all()||[]))throw Error('Previously failed release requires client reconciliation');
    if(!sourceEligibility(candidate.release,candidate.protocol,this.sourcePolicy,this.clock()).eligible)throw new Error('Release age policy rejects this result');
    if(this.blocklist?.has(candidate.release,candidate.protocol))throw new Error('Release is blocklisted');
    const profile=this.profiles.list().find(p=>p.document.id===candidate.profileId)?.document;
    if(!profile)throw new Error('Invalid profile');
    const reviewed=confirmReview(candidate,this.catalogue(),profile,{issueId,confirmed,note},this.clock());
    this.results.set(resultId,reviewed);
    return {id:resultId,issueId,eligible:true,review:reviewed.review};
  }
  async indexers(protocol='torrent'){if(!['torrent','usenet'].includes(protocol))throw Error('Invalid indexer protocol');try{return {items:await this.client.indexers(protocol),defaultId:protocol==='torrent'?this.indexerId:null};}catch(error){if(notConfigured(error))throw unconfigured();throw Object.assign(new Error('indexer_inventory_failed'),{status:502,code:'indexer_inventory_failed'});}}
  rss(options){return this.search({...options,query:''},{rss:true});}
  async searchBoth(input,{rss=false,automatic=false}={}){
    if(this.combinedBusy||this.busy||this.clock()-this.lastSearch<5000)throw Object.assign(Error('search_rate_limited'),{status:429,code:'search_rate_limited'});
    if(input.indexerId!==null&&input.indexerId!==undefined&&input.indexerId!=='all')throw Error('Invalid combined indexer selection');
    this.combinedBusy=true;const responses=[],failedReports=[];let failures=0;
    // A protocol with no indexer configured is not a failure of the other one.
    try{await Promise.all(['torrent','usenet'].map(async protocol=>{try{responses.push(await this.search({...input,protocol},{rss,automatic,combined:true}));}catch(error){if(error?.code==='connection_not_configured')return;failures++;failedReports.push(...error?.sources||[]);}}));responses.sort((a,b)=>Number(b.protocol==='torrent')-Number(a.protocol==='torrent'));if(!responses.length){if(!failures)throw unconfigured();throw Object.assign(Error('indexer_search_failed'),{status:502,code:'indexer_search_failed',sources:failedReports});}const preferred=this.delayPolicy?.preference(input.profileId||'magazine-pdf')||'none',profile=this.profiles.list().find(p=>p.document.id===(input.profileId||'magazine-pdf'))?.document;const items=responses.flatMap(response=>response.items).sort((a,b)=>Number(b.eligible)-Number(a.eligible)||compareQualityPreferences(b.quality,a.quality,profile)||(a.sourcePriority??25)-(b.sourcePriority??25)||Number(b.protocol===preferred)-Number(a.protocol===preferred));return {items:items.slice(0,MAX_RETURNED),limited:items.length>MAX_RETURNED||responses.some(r=>r.limited),sources:[...responses.flatMap(r=>r.sources||[]),...failedReports],partialFailure:failures>0||responses.some(r=>r.partialFailure),invalidResults:responses.reduce((sum,r)=>sum+(r.invalidResults||0),0),sourcePolicyExcluded:responses.length>0&&responses.every(r=>r.sourcePolicyExcluded===true),expiresInSeconds:900};}finally{this.combinedBusy=false;}
  }
  async search({query,profileId='magazine-pdf',issueId=null,protocol='torrent',indexerId=null,issueIds=[]},{rss=false,combined=false,automatic=false}={}){
    if(protocol==='auto')return this.searchBoth({query,profileId,issueId,indexerId,issueIds},{rss,automatic});
    if(this.combinedBusy&&!combined)throw Object.assign(Error('search_rate_limited'),{status:429,code:'search_rate_limited'});
    if(!['torrent','usenet'].includes(protocol)||protocol==='usenet'&&indexerId===null&&!this.usenetClient&&typeof this.ownIndexers!=='function')throw new Error('Invalid search protocol');
    if(typeof query!=='string'||(rss?query!=='':query.trim().length<2)||query.length>150)throw new Error('Invalid search query');
    const profile=this.profiles.list().find(p=>p.document.id===profileId)?.document;if(!profile)throw new Error('Invalid quality profile');
    const catalogue=this.catalogue(),target=issueId?catalogue.find(i=>i.id===issueId):null;
    if(issueId&&!target)throw new Error('Invalid target issue');
    if(!combined&&(this.busy||this.clock()-this.lastSearch<5000))throw Object.assign(new Error('search_rate_limited'),{status:429,code:'search_rate_limited'});
    if(!combined)this.busy=true;this.lastSearch=this.clock();
    try{
      let selectedId=protocol==='torrent'?this.indexerId:null,category=this.category;
      let selections=null,inventoryFailed=false,selectedName;
      const mode=rss?'rss':automatic?'automatic':'interactive',context={issueId,issueIds},policy=this.indexerSettings,sourceId=id=>id===null?'newznab':'prowlarr-'+id;
      // "All" on Usenet also asks the directly configured Newznab indexer.
      const includeDirect=indexerId==='all'&&protocol==='usenet'&&typeof this.usenetClient?.search==='function'&&(!policy||policy.allows('newznab',mode,context));
      if(indexerId==='all'){
        try{selections=(await this.indexers(protocol)).items;}catch(error){if(!includeDirect)throw error;selections=[];inventoryFailed=error?.code!=='connection_not_configured';}
        if(selections.length>100||!selections.length&&!includeDirect)throw new Error('Select between 1 and 100 enabled book or magazine trackers');
        selectedId=null;
      }else if(indexerId!==null){
        if(!Number.isSafeInteger(indexerId)||indexerId<1)throw new Error('Invalid tracker selection');
        const selected=(await this.indexers(protocol)).items.find(item=>item.id===indexerId);
        if(!selected)throw new Error('Indexer is not enabled for the selected protocol');
        selectedId=selected.id;selectedName=selected.name;category=selectedId===this.indexerId?this.category:selected.category;
      }
      // No indexer named: the indexers set up in Magarr itself, with the default Prowlarr tracker when one is chosen.
      if(indexerId===null&&typeof this.ownIndexers==='function'){
        const own=this.ownIndexers(protocol);
        if(protocol==='usenet'&&!this.usenetClient){if(!own.length)throw unconfigured();selections=own;}
        else if(protocol==='torrent'&&own.length&&selectedId!==null){selections=[{id:selectedId,category:this.category},...own];selectedId=null;}
      }
      if(policy){
        if(protocol==='torrent'&&selectedId===null&&!selections)selections=(await this.indexers(protocol)).items;
        if(selections){selections=selections.filter(item=>policy.allows(sourceId(item.id),mode,context)).sort((a,b)=>policy.priority(sourceId(a.id))-policy.priority(sourceId(b.id)));if(!selections.length&&!includeDirect)return {items:[],expiresInSeconds:900,limited:false,partialFailure:false,sourcePolicyExcluded:true};}
        else if(!policy.allows(sourceId(protocol==='usenet'&&indexerId===null?null:selectedId),mode,context))return {items:[],expiresInSeconds:900,limited:false,partialFailure:false,sourcePolicyExcluded:true};
      }
      const started=this.clock(),viaProwlarr=protocol==='torrent'||indexerId!==null||!!selections,direct=new WeakSet();
      // The next wording is asked only when the one before found no release of the wanted issue.
      // Both settings are read for each search, so a change in Settings applies without a restart.
      const assume=this.assumeUntaggedLanguage||typeof policy?.settings==='function'&&policy.settings().assumeUntaggedLanguage===true;
      const chosenCategories=id=>typeof policy?.categories==='function'?policy.categories(sourceId(id)):null,categoriesFor=(id,fallback)=>chosenCategories(id)||fallback,directOptions=()=>{const own=categoriesFor(null,null);return own?[{categories:own}]:[];};
      const queries=rss?['']:issueQueries(query,target),preference={...(target?{publicationId:target.publicationId,edition:target.edition,language:target.language}:{}),assumeUntaggedLanguage:assume},outcomes=[];let asked=0;
      const single=!includeDirect&&(!selections||selections.length===1),patience=mode!=='interactive'?this.deadlines.background:single?this.deadlines.single:this.deadlines.interactive,waited=performance.now();
      // Magarr asks an indexer for magazines (7010) unless categories were chosen for it. When that finds nothing, the
      // indexer is asked once for all books (7000): many trackers file magazines there.
      const magazinesOnly=value=>value===7010||Array.isArray(value)&&value.length===1&&value[0]===7010,widen=(id,value)=>!chosenCategories(id)&&magazinesOnly(value);
      for(const text of queries){
        // Another wording is asked only while enough of the time is left to hear an answer.
        const left=patience.total-(performance.now()-waited);if(asked&&left<patience.round/4)break;
        const deadlineMs=Math.max(1,Math.round(Math.min(patience.round,left))),limits=wider=>({deadlineMs,...(patience.slow?{slowDeadlineMs:Math.min(patience.slow,deadlineMs)}:{}),...(wider?{fallbackCategory:7000}:{})});
        const tasks=[];
        if(selections){
          const groups=new Map();for(const item of selections){const value=categoriesFor(item.id,item.id===this.indexerId?this.category:item.category),wider=widen(item.id,value),key=String(value)+(wider?'+':'');if(!groups.has(key))groups.set(key,{value,wider,ids:[]});groups.get(key).ids.push(item.id);}
          for(const {value,wider,ids}of groups.values())for(let offset=0;offset<ids.length;offset+=20){const batch=ids.slice(offset,offset+20);tasks.push({ids:batch,run:()=>this.client.search(text,batch,value,limits(wider))});}
          if(includeDirect)tasks.push({direct:true,optional:true,run:()=>this.usenetClient.search(text,...directOptions())});
        }else if(viaProwlarr){const value=categoriesFor(selectedId,category);tasks.push({run:()=>this.client.search(text,selectedId,value,limits(widen(selectedId,value)))});}
        else tasks.push({direct:true,run:()=>this.usenetClient.search(text,...directOptions())});
      // Every indexer is asked at once. One that fails or times out is reported and the rest are kept.
      const round=new Array(tasks.length),attempt=async task=>{
        let timer;
        try{
          // The clients keep to the deadline themselves. This is the guard for one that does not: nothing holds a search past it.
          const pending=Promise.resolve(task.run());pending.catch(()=>{});
          const rows=await Promise.race([pending,new Promise((resolve,reject)=>{timer=setTimeout(()=>reject(Object.assign(Error('indexer_timeout'),{code:'indexer_timeout',sources:(task.ids||[task.direct?null:selectedId]).map(id=>({id,...(task.direct?{name:'Newznab'}:{}),status:'timeout',code:'indexer_timeout',returned:0}))})),deadlineMs+1500);})]);
          if(!Array.isArray(rows))return {status:'invalid',sources:[]};
          const inspected=rows.slice(0,MAX_EVALUATED),value=inspected.filter(row=>!task.ids||row&&task.ids.includes(row.indexerId)).map(boundedRelease).filter(Boolean);
          if(task.direct)for(const release of value)direct.add(release);
          const sources=Array.isArray(rows.sources)?rows.sources:task.direct?[{id:null,name:'Newznab',status:'responded',returned:value.length}]:[];
          return {status:'fulfilled',value,partialFailure:rows.partialFailure===true,sources,invalidResults:inspected.length-value.length,limited:typeof rows.limited==='boolean'?rows.limited||rows.length>MAX_EVALUATED:rows.length>=100};
        }catch(error){
          if(notConfigured(error))return {status:'skipped',sources:[]};
          return {status:'rejected',sources:Array.isArray(error?.sources)?error.sources:task.direct?[{id:null,name:'Newznab',status:'error',code:typeof error?.code==='string'?error.code:'indexer_unavailable',returned:0}]:[]};
        }finally{clearTimeout(timer);}
      };
      // Prowlarr batches run two at a time (each batch fans out inside the indexer pool); the direct Newznab request runs beside them.
      const paired=task=>task.direct&&!!selections;let next=0;
      const worker=async()=>{for(;;){const index=next++;if(index>=tasks.length)return;if(!paired(tasks[index]))round[index]=await attempt(tasks[index]);}};
      await Promise.all([worker(),worker(),...tasks.map(async(task,index)=>{if(paired(task))round[index]=await attempt(task);})]);
        outcomes.push(...round);asked++;
        const answered=round.filter(outcome=>outcome.status==='fulfilled');
        if(!target||!answered.length||answered.some(outcome=>outcome.value.some(release=>resolveRelease(release,catalogue,preference).issueId===target.id)))break;
      }
      const attempted=outcomes.filter(outcome=>outcome.status!=='skipped'),successful=attempted.filter(outcome=>outcome.status==='fulfilled');
      const failedSources=attempted.length-successful.length+successful.filter(outcome=>outcome.partialFailure).length+Number(inventoryFailed);
      const reports=new Map();
      for(const outcome of attempted)for(const report of outcome.sources){
        const key=String(report.id),previous=reports.get(key),name=report.name??selections?.find(item=>item.id===report.id)?.name;
        if(!previous)reports.set(key,{...report,name});
        else reports.set(key,{...(previous.status==='responded'?previous:report),name,returned:(previous.returned||0)+(report.returned||0),limited:previous.limited===true||report.limited===true});
      }
      const sourceReports=[...reports.values()];
      if(inventoryFailed)sourceReports.push({id:null,name:'Prowlarr',status:'error',code:'indexer_inventory_failed',returned:0});
      // Each indexer that was asked is counted on its own, so a slow or failing one shows in the statistics.
      if(selections&&this.statistics)for(const outcome of attempted)for(const report of outcome.sources)if(Number.isSafeInteger(report.id)&&report.id>0&&Number.isFinite(report.durationMs)&&report.cached!==true)this.statistics.record({protocol,indexerId:report.id,name:report.name??selections.find(item=>item.id===report.id)?.name,success:report.status==='responded',count:report.status==='responded'?report.returned||0:0,durationMs:report.durationMs});
      if(!successful.length){
        if(!attempted.length&&!inventoryFailed)throw unconfigured();
        this.statistics?.record({protocol,indexerId:selectedId,name:selectedName,success:false,durationMs:this.clock()-started});
        const invalid=!selections&&attempted.length>0&&attempted.every(outcome=>outcome.status==='invalid');
        throw Object.assign(new Error(invalid?'invalid_indexer_response':'indexer_search_failed'),{status:502,code:invalid?'invalid_indexer_response':'indexer_search_failed',sources:sourceReports});
      }
      let invalidResults=successful.reduce((sum,outcome)=>sum+outcome.invalidResults,0),limited=successful.some(outcome=>outcome.limited);
      const longest=Math.max(0,...successful.map(outcome=>outcome.value.length)),seen=new Set();let releases=[];
      for(let row=0;row<longest;row++)for(const outcome of successful){
        const release=outcome.value[row];if(!release)continue;
        if(asked>1){const key=(direct.has(release)?'direct':release.indexerId??'')+'|'+(release.guid||release.downloadUrl||release.magnetUrl||release.title);if(seen.has(key))continue;seen.add(key);}
        releases.push(release);
      }
      this.statistics?.record({protocol,indexerId:selectedId,name:selectedName,success:true,count:releases.length,durationMs:this.clock()-started});
      for(const [id,value] of this.results)if(value.expiresAt<=this.clock())this.results.delete(id);
      if(releases.length>MAX_EVALUATED){releases=releases.slice(0,MAX_EVALUATED);limited=true;}
      const bounded=releases.filter(release=>direct.has(release)||!viaProwlarr||selectedId===null||!release.indexerId||release.indexerId===selectedId).map(release=>{if(direct.has(release)||!viaProwlarr||selectedId===null)return release;const own={...release,indexerId:selectedId};return own;});
      invalidResults+=releases.length-bounded.length;
      // Failed-release matching is Usenet-only. Read a single consistent snapshot,
      // not every saved job and its JSON payload once per indexer result.
      const failures=protocol==='usenet'&&bounded.length?
        (this.jobs?.all()||[]).filter(job=>job.protocol==='usenet'&&job.state==='failed'):[];
      const evaluated=bounded.map(release=>{
        const via=viaProwlarr&&!direct.has(release);
        const match=resolveRelease(release,catalogue,preference),quality=evaluateQuality(release,profile);
        const source=sourceEligibility(release,protocol,this.sourcePolicy,this.clock()),reasons=[...match.reasons,...quality.reasons,...source.reasons];
        if(target&&match.issueId!==target.id)reasons.push('not-requested-issue');
        const failed=knownFailedRelease(release,protocol,failures);if(failed)reasons.push('previous-download-failed');
        // As upstream: a torrent whose known seeder count is below the indexer's minimum is not grabbed.
        const minimumSeeders=protocol==='torrent'&&typeof policy?.minimumSeeders==='function'?policy.minimumSeeders(sourceId(via?(release.indexerId||selectedId):null))||0:0,seeded=!minimumSeeders||!Number.isSafeInteger(release.seeders)||release.seeders>=minimumSeeders;if(!seeded)reasons.push('below-minimum-seeders');
        const blocked=this.blocklist?.has(release,protocol)||false;if(blocked)reasons.push('release-blocklisted');
        if(quality.format&&!this.supportedFormats.includes(quality.format)){quality.eligible=false;quality.reasons.push('format-import-not-supported');reasons.push('format-import-not-supported');}
        const sourceAllowed=!policy||policy.allows(sourceId(via?(release.indexerId||selectedId):null),mode,{issueId:match.issueId});if(!sourceAllowed)reasons.push('source-policy-rejected');
        const eligible=sourceAllowed&&seeded&&!failed&&source.eligible&&!blocked&&match.decision==='catalogue-matched'&&quality.eligible&&!quality.review&&!match.parsed.vip&&(!target||match.issueId===target.id);
        const delay=eligible?this.delayPolicy?.evaluate({release,protocol,profileId,issueId:match.issueId},quality):null;
        return {stored:{release,protocol,policyMode:mode,source:via?'prowlarr':'newznab',issueId:match.issueId,profileId,eligible,...(assume?{assumeUntaggedLanguage:true}:{})},item:{delay,sourcePriority:policy?.priority(sourceId(via?(release.indexerId||selectedId):null))??25,releaseKind:match.parsed.kind,title:release.title,size:release.size??null,seeders:protocol==='torrent'?(release.seeders??null):null,leechers:protocol==='torrent'?(release.leechers??null):null,publishDate:release.publishDate??null,indexerName:release.indexerName??null,indexerId:via?(release.indexerId||selectedId):null,protocol,issueId:match.issueId,decision:blocked?'rejected':match.decision,quality,eligible,reasons,blocked}};
      }).sort((a,b)=>Number(b.item.eligible)-Number(a.item.eligible)||compareQualityPreferences(b.item.quality,a.item.quality,profile)||(a.item.sourcePriority??25)-(b.item.sourcePriority??25));
      if(evaluated.length>MAX_RETURNED)limited=true;
      // Only results that are returned can be grabbed, so only those are remembered. An automatic or
      // RSS search acts on eligible results alone, so it remembers nothing else.
      const items=evaluated.slice(0,MAX_RETURNED).map(({stored,item})=>{const id=randomUUID();if(mode==='interactive'||stored.eligible)this.results.set(id,{...stored,expiresAt:this.clock()+15*60000});return {id,...item};});
      let interactive=0,background=0;for(const value of this.results.values())if(value.policyMode==='interactive')interactive++;else background++;
      for(const [id,value]of this.results){
        if(interactive<=MAX_INTERACTIVE&&background<=MAX_BACKGROUND)break;
        if(value.policyMode==='interactive'){if(interactive>MAX_INTERACTIVE){this.results.delete(id);interactive--;}}
        else if(background>MAX_BACKGROUND){this.results.delete(id);background--;}
      }
      return {items,protocol,queries:asked,expiresInSeconds:900,limited,invalidResults,partialFailure:failedSources>0,sources:sourceReports};
    }finally{if(!combined)this.busy=false;}
  }
  // Title discovery only. Reads indexer release names and does not fetch a torrent or NZB.
  async discoverReleases(query){
    if(typeof query!=='string'||query.trim().length<2||query.length>150)throw new Error('Invalid search query');
    const term=query.trim(),releases=[],errors=[],skipped=[];
    const configured=error=>error?.code==='connection_not_configured'||/not configured|credential missing/i.test(error?.message||'');
    const policy=this.indexerSettings;
    const idle=new Set();
    const collectProwlarr=async protocol=>{
      if(typeof this.client?.indexers!=='function'||typeof this.client?.search!=='function'){idle.add(protocol);return;}
      let selections;
      try{selections=await this.client.indexers(protocol);}catch(error){
        if(configured(error))idle.add(protocol);
        else errors.push({source:'Prowlarr',code:error?.code||'indexer_inventory_failed'});
        return;
      }
      if(!Array.isArray(selections)){errors.push({source:'Prowlarr',code:'indexer_inventory_failed'});return;}
      if(policy?.allows)selections=selections.filter(item=>policy.allows('prowlarr-'+item.id,'interactive',{}));
      if(!selections.length){idle.add(protocol);return;}
      const groups=new Map();
      for(const item of selections){const category=item.id===this.indexerId?this.category:item.category;if(!groups.has(category))groups.set(category,[]);groups.get(category).push(item.id);}
      const batches=[];
      for(const [category,ids] of groups)for(let offset=0;offset<ids.length&&batches.length<2;offset+=20)batches.push({category,ids:ids.slice(offset,offset+20)});
      let failed=0;
      await Promise.all(batches.map(async batch=>{
        try{
          const rows=await this.client.search(term,batch.ids,batch.category);
          if(!Array.isArray(rows))throw Error('invalid_indexer_response');
          for(const row of rows.slice(0,100)){
            if(!row||!batch.ids.includes(row.indexerId))continue;
            const release=boundedRelease(row);
            if(release)releases.push({title:release.title});
          }
        }catch(error){failed++;if(configured(error))idle.add(protocol);}
      }));
      if(failed===batches.length&&!idle.has(protocol))errors.push({source:'Prowlarr',code:'indexer_search_failed'});
    };
    const collectNewznab=async()=>{
      if(typeof this.usenetClient?.search!=='function'){skipped.push('Newznab');return;}
      if(policy?.allows&&!policy.allows('newznab','interactive',{})){skipped.push('Newznab');return;}
      try{
        const rows=await this.usenetClient.search(term);
        if(!Array.isArray(rows))throw Error('invalid_indexer_response');
        for(const row of rows.slice(0,100)){const release=boundedRelease(row);if(release)releases.push({title:release.title});}
      }catch(error){
        if(configured(error))skipped.push('Newznab');
        else errors.push({source:'Newznab',code:error?.code||'indexer_search_failed'});
      }
    };
    await Promise.all([collectProwlarr('torrent'),collectProwlarr('usenet'),collectNewznab()]);
    if(idle.size===2)skipped.push('Prowlarr');
    return {releases:releases.slice(0,800),errors,skipped};
  }
}


