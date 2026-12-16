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
 for(const [key,limit]of [['downloadUrl',16384],['guid',8192]])if(typeof value[key]==='string'&&value[key].length<=limit)release[key]=value[key];
 if(typeof value.publishDate==='string'&&value.publishDate.length<=128&&/^(?:\d{4}-\d{2}-\d{2}T|(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun),? \d{1,2} [A-Za-z]{3} \d{4} )/.test(value.publishDate)){const time=Date.parse(value.publishDate);if(Number.isFinite(time)&&time>=0)release.publishDate=new Date(time).toISOString();}
 return release;
}
export class SearchService {
  constructor({metadata,profiles,client,usenetClient=null,indexerId=null,category=7010,clock=Date.now,statistics=null,blocklist=null,sourcePolicy={},jobs=null,delayPolicy=null,indexerSettings=null,supportedFormats=['pdf','epub','cbz']}){this.indexerSettings=indexerSettings;this.supportedFormats=supportedFormats;this.jobs=jobs;this.delayPolicy=delayPolicy;this.sourcePolicy=indexerPolicy(sourcePolicy);Object.assign(this,{metadata,profiles,client,usenetClient,indexerId,category,clock,statistics,blocklist});this.results=new Map();this.lastSearch=-Infinity;this.busy=false;}
  catalogue(){
    const editions=new Map(this.metadata.list('edition').map(record=>[record.id,record]));
    const publications=new Map(this.metadata.list('publication').map(record=>[record.id,record]));
    return this.metadata.list('issue').flatMap(record=>{
      const edition=editions.get(record.document.editionId);if(!edition)return [];
      const publication=publications.get(edition.document.publicationId);
      return [{...record.document,id:record.id,publicationId:edition.document.publicationId,publicationTitle:publication?.document.title,publicationAliases:publication?.document.aliases||[],edition:edition.document.label,language:edition.document.language}];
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
  async indexers(protocol='torrent'){if(!['torrent','usenet'].includes(protocol))throw Error('Invalid indexer protocol');try{return {items:await this.client.indexers(protocol),defaultId:protocol==='torrent'?this.indexerId:null};}catch{throw Object.assign(new Error('indexer_inventory_failed'),{status:502,code:'indexer_inventory_failed'});}}
  rss(options){return this.search({...options,query:''},{rss:true});}
  async searchBoth(input,{rss=false,automatic=false}={}){
    if(this.combinedBusy||this.busy||this.clock()-this.lastSearch<5000)throw Object.assign(Error('search_rate_limited'),{status:429,code:'search_rate_limited'});
    if(input.indexerId!==null&&input.indexerId!==undefined&&input.indexerId!=='all')throw Error('Invalid combined indexer selection');
    this.combinedBusy=true;const responses=[];let failures=0;
    try{for(const protocol of ['torrent','usenet']){const wait=Math.max(0,5000-(this.clock()-this.lastSearch));if(wait)await new Promise(resolve=>setTimeout(resolve,wait));try{responses.push(await this.search({...input,protocol},{rss,automatic,combined:true}));}catch{failures++;}}if(!responses.length)throw Object.assign(Error('indexer_search_failed'),{status:502,code:'indexer_search_failed'});const preferred=this.delayPolicy?.preference(input.profileId||'magazine-pdf')||'none',profile=this.profiles.list().find(p=>p.document.id===(input.profileId||'magazine-pdf'))?.document;const items=responses.flatMap(response=>response.items).sort((a,b)=>Number(b.eligible)-Number(a.eligible)||compareQualityPreferences(b.quality,a.quality,profile)||(a.sourcePriority??25)-(b.sourcePriority??25)||Number(b.protocol===preferred)-Number(a.protocol===preferred));return {items:items.slice(0,100),limited:items.length>100||responses.some(r=>r.limited),partialFailure:failures>0||responses.some(r=>r.partialFailure),invalidResults:responses.reduce((sum,r)=>sum+(r.invalidResults||0),0),sourcePolicyExcluded:responses.length>0&&responses.every(r=>r.sourcePolicyExcluded===true),expiresInSeconds:900};}finally{this.combinedBusy=false;}
  }
  async search({query,profileId='magazine-pdf',issueId=null,protocol='torrent',indexerId=null,issueIds=[]},{rss=false,combined=false,automatic=false}={}){
    if(protocol==='auto')return this.searchBoth({query,profileId,issueId,indexerId,issueIds},{rss,automatic});
    if(this.combinedBusy&&!combined)throw Object.assign(Error('search_rate_limited'),{status:429,code:'search_rate_limited'});
    if(!['torrent','usenet'].includes(protocol)||protocol==='usenet'&&indexerId===null&&!this.usenetClient)throw new Error('Invalid search protocol');
    if(typeof query!=='string'||(rss?query!=='':query.trim().length<2)||query.length>150)throw new Error('Invalid search query');
    const profile=this.profiles.list().find(p=>p.document.id===profileId)?.document;if(!profile)throw new Error('Invalid quality profile');
    const catalogue=this.catalogue(),target=issueId?catalogue.find(i=>i.id===issueId):null;
    if(issueId&&!target)throw new Error('Invalid target issue');
    if(this.busy||this.clock()-this.lastSearch<5000)throw Object.assign(new Error('search_rate_limited'),{status:429,code:'search_rate_limited'});
    this.busy=true;this.lastSearch=this.clock();
    try{
      let selectedId=protocol==='torrent'?this.indexerId:null,category=this.category;
      let selections=null,failedSources=0,batchInvalidResults=0,batchLimited=false;
      if(indexerId==='all'){
        selections=(await this.indexers(protocol)).items;
        if(!selections.length||selections.length>100)throw new Error('Select between 1 and 100 enabled book or magazine trackers');
        selectedId=null;
      }else if(indexerId!==null){
        if(!Number.isSafeInteger(indexerId)||indexerId<1)throw new Error('Invalid tracker selection');
        const selected=(await this.indexers(protocol)).items.find(item=>item.id===indexerId);
        if(!selected)throw new Error('Indexer is not enabled for the selected protocol');
        selectedId=selected.id;category=selectedId===this.indexerId?this.category:selected.category;
      }
      const mode=rss?'rss':automatic?'automatic':'interactive',context={issueId,issueIds},policy=this.indexerSettings,sourceId=id=>id===null?'newznab':'prowlarr-'+id;
      if(policy){
        if(protocol==='torrent'&&selectedId===null&&!selections)selections=(await this.indexers(protocol)).items;
        if(selections){selections=selections.filter(item=>policy.allows(sourceId(item.id),mode,context)).sort((a,b)=>policy.priority(sourceId(a.id))-policy.priority(sourceId(b.id)));if(!selections.length)return {items:[],expiresInSeconds:900,limited:false,partialFailure:false,sourcePolicyExcluded:true};}
        else if(!policy.allows(sourceId(protocol==='usenet'&&indexerId===null?null:selectedId),mode,context))return {items:[],expiresInSeconds:900,limited:false,partialFailure:false,sourcePolicyExcluded:true};
      }
      const started=this.clock();
      let releases;try{
        if(selections){
          const groups=new Map();for(const item of selections){const category=item.id===this.indexerId?this.category:item.category;if(!groups.has(category))groups.set(category,[]);groups.get(category).push(item.id);}
          const batches=[];for(const [category,ids]of groups)for(let offset=0;offset<ids.length;offset+=20)batches.push({category,ids:ids.slice(offset,offset+20)});
          const responses=new Array(batches.length);let next=0;
          const run=async()=>{for(;;){const index=next++;if(index>=batches.length)return;const {category,ids}=batches[index];try{
            const rows=await this.client.search(query.trim(),ids,category);
            if(!Array.isArray(rows))throw Error('Invalid indexer response');
            const inspected=rows.slice(0,100),value=inspected.filter(row=>row&&ids.includes(row.indexerId)).map(boundedRelease).filter(Boolean);
            responses[index]={status:'fulfilled',value,invalidResults:inspected.length-value.length,limited:rows.length>=100};
          }catch{responses[index]={status:'rejected'};}}};
          await Promise.all([run(),run()]);
          const successful=responses.filter(response=>response.status==='fulfilled');failedSources=responses.length-successful.length;
          batchInvalidResults=successful.reduce((sum,response)=>sum+response.invalidResults,0);batchLimited=successful.some(response=>response.limited);
          releases=[];for(let row=0;row<100;row++)for(const response of successful)if(response.value[row])releases.push(response.value[row]);
          if(failedSources===responses.length)throw Error('All tracker groups failed');
        }else releases=protocol==='torrent'||indexerId!==null?await this.client.search(query.trim(),selectedId,category):await this.usenetClient.search(query.trim());
      }catch{this.statistics?.record({protocol,indexerId:selectedId,success:false,durationMs:this.clock()-started});throw Object.assign(new Error('indexer_search_failed'),{status:502,code:'indexer_search_failed'});}
      this.statistics?.record({protocol,indexerId:selectedId,success:Array.isArray(releases),count:Array.isArray(releases)?releases.length:0,durationMs:this.clock()-started});
      if(!Array.isArray(releases))throw Object.assign(new Error('invalid_indexer_response'),{status:502,code:'invalid_indexer_response'});
      for(const [id,value] of this.results)if(value.expiresAt<=this.clock())this.results.delete(id);
      const viaProwlarr=protocol==='torrent'||indexerId!==null;
      const bounded=releases.slice(0,100).map(boundedRelease).filter(Boolean).filter(release=>!viaProwlarr||selectedId===null||!release.indexerId||release.indexerId===selectedId).map(release=>viaProwlarr&&selectedId!==null?{...release,indexerId:selectedId}:release);
      // Failed-release matching is Usenet-only. Read a single consistent snapshot,
      // not every saved job and its JSON payload once per indexer result.
      const failures=protocol==='usenet'&&bounded.length?
        (this.jobs?.all()||[]).filter(job=>job.protocol==='usenet'&&job.state==='failed'):[];
      const items=bounded.map(release=>{
        const match=resolveRelease(release,catalogue,target?{publicationId:target.publicationId,edition:target.edition,language:target.language}:{}),quality=evaluateQuality(release,profile);
        const source=sourceEligibility(release,protocol,this.sourcePolicy,this.clock()),reasons=[...match.reasons,...quality.reasons,...source.reasons];
        if(target&&match.issueId!==target.id)reasons.push('not-requested-issue');
        const failed=knownFailedRelease(release,protocol,failures);if(failed)reasons.push('previous-download-failed');
        const blocked=this.blocklist?.has(release,protocol)||false;if(blocked)reasons.push('release-blocklisted');
        if(quality.format&&!this.supportedFormats.includes(quality.format)){quality.eligible=false;quality.reasons.push('format-import-not-supported');reasons.push('format-import-not-supported');}
        const sourceAllowed=!policy||policy.allows(sourceId(viaProwlarr?(release.indexerId||selectedId):null),mode,{issueId:match.issueId});if(!sourceAllowed)reasons.push('source-policy-rejected');
        const eligible=sourceAllowed&&!failed&&source.eligible&&!blocked&&match.decision==='catalogue-matched'&&quality.eligible&&!quality.review&&!match.parsed.vip&&(!target||match.issueId===target.id);
        const delay=eligible?this.delayPolicy?.evaluate({release,protocol,profileId,issueId:match.issueId},quality):null;
        const id=randomUUID();this.results.set(id,{release,protocol,policyMode:mode,source:viaProwlarr?'prowlarr':'newznab',issueId:match.issueId,profileId,eligible,expiresAt:this.clock()+15*60000});
        return {id,delay,sourcePriority:policy?.priority(sourceId(viaProwlarr?(release.indexerId||selectedId):null))??25,releaseKind:match.parsed.kind,title:release.title,size:release.size??null,seeders:protocol==='torrent'?(release.seeders??null):null,leechers:protocol==='torrent'?(release.leechers??null):null,publishDate:release.publishDate??null,indexerName:release.indexerName??null,indexerId:viaProwlarr?(release.indexerId||selectedId):null,protocol,issueId:match.issueId,decision:blocked?'rejected':match.decision,quality,eligible,reasons,blocked};
      });
      while(this.results.size>500)this.results.delete(this.results.keys().next().value);
      return {items:items.sort((a,b)=>Number(b.eligible)-Number(a.eligible)||compareQualityPreferences(b.quality,a.quality,profile)||(a.sourcePriority??25)-(b.sourcePriority??25)),expiresInSeconds:900,limited:batchLimited||releases.length>=100,invalidResults:batchInvalidResults+Math.min(100,releases.length)-bounded.length,partialFailure:failedSources>0};
    }finally{this.busy=false;}
  }
  // Title discovery only. Reads indexer release names and does not fetch a torrent or NZB.
  async discoverReleases(query){
    if(typeof query!=='string'||query.trim().length<2||query.length>150)throw new Error('Invalid search query');
    const term=query.trim(),releases=[],errors=[],skipped=[];
    const configured=error=>error?.code==='connection_not_configured'||/not configured|credential missing/i.test(error?.message||'');
    const policy=this.indexerSettings;
    const collectProwlarr=async protocol=>{
      if(typeof this.client?.indexers!=='function'||typeof this.client?.search!=='function'){skipped.push('Prowlarr');return;}
      let selections;
      try{selections=await this.client.indexers(protocol);}catch(error){
        if(configured(error))skipped.push('Prowlarr');
        else errors.push({source:'Prowlarr',code:error?.code||'indexer_inventory_failed'});
        return;
      }
      if(!Array.isArray(selections)){errors.push({source:'Prowlarr',code:'indexer_inventory_failed'});return;}
      if(policy?.allows)selections=selections.filter(item=>policy.allows('prowlarr-'+item.id,'interactive',{}));
      if(!selections.length){skipped.push('Prowlarr');return;}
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
        }catch(error){failed++;if(configured(error))skipped.push('Prowlarr');}
      }));
      if(failed===batches.length&&!skipped.includes('Prowlarr'))errors.push({source:'Prowlarr',code:'indexer_search_failed'});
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
    return {releases:releases.slice(0,800),errors,skipped};
  }
}


