import {randomUUID} from 'node:crypto';
import {coverDate} from './publisher-issues.mjs';
import {cadenceFromIntervals,cadenceLabel,forecastIssueWindow} from './magazine-forecast.mjs';
// An archive-supplied date is evidence for the scan, kept at the precision the archive gave.
const archiveDate=value=>{const m=/^(\d{4})(?:-(0[1-9]|1[0-2])(?:-(0[1-9]|[12]\d|3[01]))?)?/.exec(typeof value==='string'?value:'');if(!m)return {coverDate:null,datePrecision:'unknown'};if(m[3]&&new Date(m[0]+'T00:00:00Z').toISOString().slice(0,10)===m[0])return {coverDate:m[0],datePrecision:'day'};return m[2]?{coverDate:m[1]+'-'+m[2],datePrecision:'month'}:{coverDate:m[1],datePrecision:'year'};};
const fail=(code,status=400)=>Object.assign(Error(code),{code,status});
const clean=(v,n=200)=>typeof v==='string'?v.replace(/[\u0000-\u001f]/g,' ').trim().slice(0,n):'';
const normal=v=>clean(v).normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
const languageName=code=>{try{return new Intl.DisplayNames(['en'],{type:'language'}).of(code);}catch{return code;}};
// A title source gives a language as a code ("en") or as a name ("English", "British English"). Both become a code.
const languageCodes='aa ab af ak am ar as ay az ba be bg bh bi bn bo br bs ca ce co cs cv cy da de dv dz ee el en eo es et eu fa ff fi fj fo fr fy ga gd gl gn gu ha he hi hr ht hu hy ia id ig is it ja jv ka kk kl km kn ko ks ku ky la lb lg ln lo lt lv mg mi mk ml mn mr ms mt my nb nd ne nl nn no ny oc om or os pa pl ps pt qu rm rn ro ru rw sa sc sd se sg si sk sl sm sn so sq sr ss st su sv sw ta te tg th ti tk tl tn to tr ts tt ug uk ur uz ve vi vo wa wo xh yi yo zh zu en-GB en-US en-AU en-CA pt-BR pt-PT es-MX es-ES fr-CA zh-Hans zh-Hant nl-BE de-AT de-CH'.split(' ');
let languageNames=null;
export function languageCode(value){
 const text=clean(value,60).toLowerCase();
 if(/^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/.test(text))return text;
 if(!text)return 'und';
 languageNames??=new Map(languageCodes.map(code=>[String(languageName(code)).toLowerCase(),code.toLowerCase()]));
 return languageNames.get(text)||languageNames.get(text.replace(/ language$/,''))||'und';
}
// The frequencies a title can have: the word that is stored, the name shown, and the time between two issues.
// "Twice a month" and the like have no fixed time between issues, so they are never forecast.
const frequencyList=[['daily','Daily',1,'day'],['semiweekly','Twice a Week'],['weekly','Weekly',1,'week'],['three times a month','Three Times a Month'],['fortnightly','Every 2 Weeks',2,'week'],['semimonthly','Twice a Month'],['monthly','Monthly',1,'month'],['bimonthly','Every 2 Months',2,'month'],['quarterly','Quarterly',3,'month'],['semiannual','Twice a Year',6,'month'],['annual','Yearly',1,'year']];
const frequencySteps=new Map(frequencyList.map(([word,,amount,unit])=>[word,amount?{amount,unit}:null]));
const frequencyNames={'every day':'daily','semi-weekly':'semiweekly','twice a week':'semiweekly','twice weekly':'semiweekly','every week':'weekly','3 times a month':'three times a month',biweekly:'fortnightly','bi-weekly':'fortnightly','every other week':'fortnightly','semi-monthly':'semimonthly','twice a month':'semimonthly','twice monthly':'semimonthly','every month':'monthly','bi-monthly':'bimonthly','every other month':'bimonthly','semi-annual':'semiannual','semi-annually':'semiannual',semiannually:'semiannual',biannual:'semiannual',biannually:'semiannual','half-yearly':'semiannual','twice a year':'semiannual','twice yearly':'semiannual',yearly:'annual',annually:'annual','every year':'annual',triannual:'every 4 months','three times a year':'every 4 months',biennial:'every 2 years','every other year':'every 2 years'};
const perYear={365:'daily',104:'semiweekly',52:'weekly',36:'three times a month',26:'fortnightly',24:'semimonthly'};
const modes=['latest','all','missing','future','none'];
const isIdentity=id=>/^Q\d+$/.test(id);
const year=value=>Number.isSafeInteger(value)&&value>1500&&value<2200?value:null;
const httpsUrl=value=>{if(typeof value!=='string'||!value)return '';try{const url=new URL(value);return url.protocol==='https:'&&!url.username&&!url.password?url.href:'';}catch{return '';}};
// The retailer and the identity source space their requests; a lookup waits for its turn instead of failing.
const throttled=new Set(['publication_issue_preview_busy','publication_issue_preview_rate_limited','publication_search_rate_limited','publication_search_busy','identity_search_rate_limited','identity_search_busy']);
// The source answered, but not with a page that can be read. Asking again gives the same answer.
const unreadable=code=>typeof code==='string'&&/layout_changed|identity_mismatch|latest_unconfirmed|provider_invalid|invalid_publication|invalid_archive/.test(code);

// The stored word for a time between issues: "quarterly" for three months, "every 4 months" where there is no word.
// Fourteen days are two weeks and twelve months are a year.
export function frequencyOf(cadence){
 if(!cadence)return '';
 let {amount,unit}=cadence;
 if(unit==='day'&&amount%7===0){amount/=7;unit='week';}else if(unit==='month'&&amount%12===0){amount/=12;unit='year';}
 for(const [word,step] of frequencySteps)if(step&&step.amount===amount&&step.unit===unit)return word;
 return 'every '+amount+' '+unit+'s';
}
// "Monthly", "every 3 months", "6 issues per year": the frequency as a source states it, as the stored word.
// Empty when the text does not state one.
export function frequencyWord(text){
 const value=clean(text,100).toLowerCase().replace(/\s+/g,' ');if(!value)return '';
 if(frequencySteps.has(value))return value;
 if(frequencyNames[value])return frequencyNames[value];
 const every=/^every (\d{1,3}) (day|week|month|year)s?$/.exec(value);if(every)return Number(every[1])>=1&&Number(every[1])<=366?frequencyOf({amount:Number(every[1]),unit:every[2]}):'';
 const yearly=/^(\d{1,3})\s*(?:issues?|times|x)?\s*(?:(?:per|a|an|each|\/)\s*(?:year|annum)|yearly|annually)$/.exec(value);
 if(yearly){const count=Number(yearly[1]);if(perYear[count])return perYear[count];return count>=1&&count<=12&&12%count===0?frequencyOf(count===1?{amount:1,unit:'year'}:{amount:12/count,unit:'month'}):'';}
 return '';
}
// The time between two issues for a stated frequency. Null when none is stated or it has no fixed time.
export function cadenceFromFrequency(text){
 const word=frequencyWord(text);if(!word)return null;
 if(frequencySteps.has(word)){const step=frequencySteps.get(word);return step?{...step}:null;}
 const every=/^every (\d{1,3}) (day|week|month|year)s$/.exec(word);
 return every?{amount:Number(every[1]),unit:every[2]}:null;
}
// The Frequency list of the add window and the Edit window: Unknown, the frequencies with a fixed time between
// issues, and the one the title's own record states where that is another.
export function frequencyOptions(stated=''){
 const options=[{id:'unknown',label:'Unknown'},...frequencyList.filter(([word,,amount])=>amount||word===stated).map(([id,label])=>({id,label}))];
 if(stated&&!frequencySteps.has(stated))options.push({id:stated,label:stated.replace(/\b[a-z]/g,letter=>letter.toUpperCase())});
 return options;
}
// What a search result says about a title, kept to the fields the add form and the forecast use.
export function candidateSnapshot(input){
 if(!input||typeof input!=='object'||Array.isArray(input)||typeof input.id!=='string'||!input.id||input.id.length>150)return null;
 const title=clean(input.title,300);if(!title)return null;
 const item={id:input.id,title,source:clean(input.source,60)||'Search result',sourceUrl:httpsUrl(input.sourceUrl),publisher:clean(input.publisher,300),language:clean(input.language,60),coverage:clean(input.coverage,500)};
 if(input.recordType==='catalogue-title')item.recordType='catalogue-title';
 if(clean(input.description,400))item.description=clean(input.description,400);
 for(const key of ['country','frequency','issn'])if(clean(input[key],100))item[key]=clean(input[key],100);
 for(const key of ['firstYear','lastYear','inceptionYear','endYear'])if(year(input[key])!==null)item[key]=input[key];
 if(typeof input.stillPublished==='boolean')item.stillPublished=input.stillPublished;
 if(Array.isArray(input.intervals))item.intervals=input.intervals.slice(0,5).map(claim=>({value:{amount:clean(String(claim?.value?.amount??''),10),unit:clean(claim?.value?.unit,80)}}));
 if(Array.isArray(input.issns))item.issns=input.issns.slice(0,20).filter(claim=>typeof claim?.value==='string').map(claim=>({value:clean(claim.value,20),name:clean(claim.name??claim.qualifiers?.P1810?.find(s=>s?.datavalue?.value)?.datavalue.value,200)}));
 if(Array.isArray(input.issnL))item.issnL=input.issnL.slice(0,5).filter(claim=>typeof claim?.value==='string').map(claim=>({value:clean(claim.value,20)}));
 if(Array.isArray(input.sourceIssues))item.sourceIssues=input.sourceIssues.slice(0,50).filter(row=>row&&typeof row.id==='string'&&row.id).map(row=>({id:row.id.slice(0,200),title:clean(row.title,300),date:clean(row.date,40),url:httpsUrl(row.url)}));
 return item;
}
// Identity facts: the ISSNs to choose an edition from, the stated frequency and the years the title ran.
const factsOf=row=>row&&(Array.isArray(row.issns)||Array.isArray(row.intervals)||year(row.inceptionYear)!==null||year(row.endYear)!==null)?{
 issns:(row.issns||[]).slice(0,20).filter(claim=>typeof claim?.value==='string').map(claim=>({value:claim.value,name:clean(claim.name??claim.qualifiers?.P1810?.find(s=>s?.datavalue?.value)?.datavalue.value,200)})),
 issnL:row.issnL?.length===1&&typeof row.issnL[0]?.value==='string'?row.issnL[0].value:null,cadence:cadenceFromIntervals(row.intervals),inceptionYear:year(row.inceptionYear),endYear:year(row.endYear)}:null;

export class MagazineAdd{
 constructor({discovery,publicationIssues,magazineIdentity=null,metadata,profiles,rootFolders=null,tags=null,libraryRoot='',clock=Date.now,retailDiscovery=null,paceMs=500,sleep=ms=>new Promise(resolve=>{setTimeout(resolve,ms).unref?.();})}={}){
  Object.assign(this,{discovery,publicationIssues,magazineIdentity,metadata,profiles,rootFolders,tags,libraryRoot,clock,retailDiscovery,paceMs,sleep});
  this.drafts=new Map();this.completed=new Map();this.lookups=new Map();this.names=new Map();this.tail=Promise.resolve();
  // Requests held open for a late answer are let go when Magarr stops.
  this.released=new Promise(resolve=>{this.release=resolve;});
 }
 // The magazine already in the library under this name, if any.
 // The magazine already in the library under this name. Every add asks this, so the names are compared as they were
 // last normalised instead of copying and normalising the whole library each time.
 existing(title,{aliases=true}={}){
  const wanted=normal(title),entries=this.metadata.cache?.entries?.('publication');
  if(!entries)return this.metadata.list('publication').find(p=>normal(p.document.title)===wanted||aliases&&p.document.aliases?.some(a=>normal(a)===wanted));
  let other=null;
  for(const {value} of entries){
   let names=this.names.get(value.id);
   if(!names||names.revision!==value.revision){names={revision:value.revision,title:normal(value.document.title),aliases:(value.document.aliases||[]).map(alias=>normal(alias))};this.names.set(value.id,names);}
   if(names.title===wanted)return structuredClone(value);
   if(aliases&&!other&&names.aliases.includes(wanted))other=value;
  }
  return other?structuredClone(other):undefined;
 }
 choices(){
  const profileChoices=this.profiles.list().map(p=>({id:p.document.id,label:p.document.name||p.document.id}));
  const rootPath=typeof this.libraryRoot==='function'?this.libraryRoot():this.libraryRoot,roots=this.rootFolders?this.rootFolders.list():[{id:'configured-library',path:rootPath,label:rootPath||'Configured library folder'}];
  return {profiles:profileChoices,roots,monitorModes:modes,tags:(this.tags?.get().items||[]).map(({id,label})=>({id,label}))};
 }
 // The parts of a draft that depend on what the sources said. `state` is 'pending' while the retailer and the
 // identity source are still being asked, 'done' when they answered and 'failed' when they did not.
 // How often the title appears. `frequency` is the user's own choice, '' for Unknown; left out, it is what the
 // sources state. Nothing is assumed: a title whose frequency nobody states has none.
 frequencyFacts({candidate,facts=null,frequency}){
  const known=candidate.recordType==='catalogue-title',identityCadence=facts?.cadence||cadenceFromIntervals(candidate.intervals),stated=identityCadence?frequencyOf(identityCadence):frequencyWord(candidate.frequency),word=frequency===undefined?stated:frequency;
  // A title record's last year only ends the title when the record says it stopped.
  return {stated,word,cadence:word?cadenceFromFrequency(word):null,cadenceSource:frequency!==undefined&&frequency!==stated?'user':identityCadence?'wikidata':known?'title-record':'source',
   endYear:facts?.endYear??year(candidate.endYear)??(known&&candidate.stillPublished===false?year(candidate.lastYear):null),startYear:facts?.inceptionYear??year(candidate.inceptionYear)??(known?year(candidate.firstYear):null)};
 }
 // Issue periods forecast from a known frequency, each marked as an estimate. None for a title that has ended.
 forecastIssues({cadence,endYear,startYear}){return cadence&&endYear===null?forecastIssueWindow({cadence,now:this.clock(),startYear}):[];}
 compose({candidate,facts=null,details=null,retailUrl=null,state='done',failureCode=null,checkedAt=null,frequency}){
  const identity=isIdentity(candidate.id),warnings=[],retailer=candidate.source==='Pocketmags';
  if(retailer&&!details&&state==='failed')warnings.push('Source details could not be loaded ('+(failureCode||'unavailable')+'). The title can be added now; its edition details and issues are fetched when the retailer answers.');
  if(retailer&&!details&&state==='done')warnings.push('Source details could not be loaded ('+(failureCode||'unavailable')+'). The title can still be added with unspecified edition details; no issues will be invented.');
  const title=clean(details?.publication.title||candidate.title),publisher=clean(details?.publication.publisher||candidate.publisher)||null,language=languageCode(details?.publication.language||candidate.language);
  // A title from the Magarr server or the title database is a record of the magazine itself, so its country is the
  // edition's market. A shop's country is only where the shop sells.
  const known=candidate.recordType==='catalogue-title',market=known?clean(candidate.country,64)||null:null,issn=known&&/^\d{4}-\d{3}[\dX]$/.test(candidate.issn||'')?candidate.issn:null;
  const stated=this.frequencyFacts({candidate,facts,frequency}),{endYear}=stated;
  if(!title)throw fail('add_source_missing_title',502);
  const edition={id:'source-edition',label:language==='und'?(market||'Edition unspecified'):languageName(language)+(market?' · '+market:' — source listing'),language,market,...(issn?{issn}:{}),sourceUrl:candidate.sourceUrl,verification:'source-supplied',notice:known?'Language and country come from the title record.':'Language comes from the selected source. Storefront country does not establish an edition market.'};
  const editionOptions=identity&&facts?.issns?.length?facts.issns.map((claim,index)=>({id:'issn-'+index,label:(claim.name||candidate.title)+' · ISSN '+claim.value,language:'und',market:null,issn:claim.value,issnL:facts.issnL,sourceUrl:candidate.sourceUrl,verification:'source-supplied',notice:'Source identifiers may represent different media or historical titles. Select the edition you intend; market and language are not inferred.'})):[edition];
  const issues=[];
  if(details){const rows=[details.latestIssue,...(details.backIssues?.items||[]),...(details.specialIssues?.items||[]).map(r=>({...r,isSpecial:true}))],seen=new Set();for(const row of rows){if(!row||seen.has(String(row.sourceIssueId)))continue;seen.add(String(row.sourceIssueId));const label=clean(row.coverLabel);if(!label)continue;issues.push({sourceIssueId:String(row.sourceIssueId),sourceUrl:row.sourceUrl,coverLabel:label,number:null,...coverDate(label),kind:row.isSpecial?'special':'regular',onSaleDate:row.onSaleDate||null});}}
  let issueSource=issues.length?{kind:'retailer',provider:'Pocketmags',label:issues.length+(issues.length===1?' issue':' issues')+' from Pocketmags'}:null;
  if(!issues.length&&Array.isArray(candidate.sourceIssues)){const seen=new Set();for(const row of candidate.sourceIssues.slice(0,50)){const label=clean(row?.title);if(!label||typeof row.id!=='string'||!row.id||seen.has(row.id))continue;seen.add(row.id);issues.push({sourceIssueId:row.id,sourceUrl:typeof row.url==='string'&&row.url.startsWith('https://')?row.url:null,coverLabel:label,number:null,...archiveDate(row.date),kind:'regular',onSaleDate:null});}if(issues.length)issueSource={kind:'archive',provider:'Internet Archive',label:issues.length+(issues.length===1?' item':' items')+' from Internet Archive: dates are the archive\'s, not verified cover dates'};}
  // A retailer's own title waits for the retailer's issue list, unless the user chose a frequency for it.
  if(!issues.length&&(!retailer||frequency!==undefined)){
   // Last resort: periods forecast from the publication frequency, marked as estimates on every row.
   const {cadence}=stated,forecast=this.forecastIssues(stated);
   if(endYear!==null)warnings.push('The source records this title as ended in '+endYear+'; no issues were forecast.');
   else if(forecast.length){issues.push(...forecast);issueSource={kind:'forecast',provider:null,cadence,cadenceSource:stated.cadenceSource,label:issues.length+(cadence.amount===1?' forecast '+cadenceLabel(cadence)+(issues.length===1?' issue':' issues'):' forecast'+(issues.length===1?' issue':' issues')+', '+cadenceLabel(cadence))+': dates are estimates'};warnings.push('Issue dates are forecast from the publication frequency. They are estimates, not confirmed cover dates; review them before adding.');}
  }
  if(!issueSource)issueSource=state==='pending'&&retailer?{kind:'pending',provider:'Pocketmags',label:'Fetching the issue list from Pocketmags'}:{kind:'none',provider:null,label:'No issues are available for this title'};
  // What the chosen result showed, for the add window: the same publisher, country, language, frequency and years.
  const titleDetails={publisher,language:language==='und'?null:languageName(language),languageCode:language,country:clean(candidate.country,64)||null,frequency:clean(candidate.frequency,30)||(issueSource.kind==='forecast'&&issueSource.cadenceSource!=='user'?cadenceLabel(issueSource.cadence):null),firstYear:year(candidate.firstYear)??facts?.inceptionYear??year(candidate.inceptionYear),lastYear:year(candidate.lastYear)??endYear,stillPublished:endYear!==null?false:typeof candidate.stillPublished==='boolean'?candidate.stillPublished:null,issn:issn||(typeof candidate.issn==='string'&&/^\d{4}-\d{3}[\dX]$/.test(candidate.issn)?candidate.issn:null),description:clean(candidate.description,400)||null};
  const record=candidate.sourceUrl||'magarr-search:'+candidate.id,retrievedAt=details?.checkedAt||checkedAt||new Date(this.clock()).toISOString();
  return {title,publisher,details:titleDetails,aliases:normal(title)!==normal(candidate.title)?[candidate.title]:[],sourceCoverUrl:details?.latestIssue?.imageUrl||null,source:{provider:candidate.source,record,retrievedAt},
   // Issues that came from the retailer are recorded as the retailer's, whichever source listed the title.
   issueProvenance:details?{provider:'pocketmags',record:retailUrl,retrievedAt}:{provider:candidate.source,record,retrievedAt},
   editionOptions,baseEdition:edition,issueCandidates:issues,issueCount:issues.length,issueSource,coverage:details?.coverage||candidate.coverage||'Title metadata only; issue coverage unknown.',binding:details?{provider:'pocketmags',sourceUrl:retailUrl}:null,retailerClosed:details?.publication.retailerClosed===true,
   editionDefault:editionOptions.length===1?editionOptions[0].id:'',
   // The Frequency field: what the sources state, or Unknown.
   frequencyOptions:frequencyOptions(stated.stated),frequencyDefault:stated.word||'unknown',
   // While the retailer is still being asked the choice stays open; it only takes effect when the retailer lists the title.
   refreshDefault:state==='done'?!!details&&details.publication.retailerClosed!==true:this.canLookup(candidate).retail,
   warnings:[...warnings,...(details?.publication.retailerClosed===true?['The retailer marks this title closed. Historical issues remain available; new issues and current publisher circulation are unconfirmed. Scheduled updates default to off.']:[]),...(language==='und'&&state!=='pending'?['Source language is unknown; the edition is explicitly unspecified.']:[]),...(issueSource.kind==='retailer'?['Only the displayed source issue sample will be added. Backfill can retrieve further source pages.']:issues.length||state==='pending'?[]:['No issues are available for this title, so nothing will be wanted until issue metadata is added.'])]};
 }
 // Which remote sources could still add to what the search result says.
 canLookup(candidate,facts=null){return {identity:isIdentity(candidate.id)&&!facts&&typeof this.magazineIdentity?.search==='function',retail:!!this.publicationIssues&&(candidate.source==='Pocketmags'?!!candidate.sourceUrl:typeof this.retailDiscovery?.search==='function')};}
 build({candidate,facts=null,query='',found=null,checkedAt=null,draftId=randomUUID()}){
  const possible=this.canLookup(candidate,facts),state=found?(found.failure?'failed':'done'):possible.identity||possible.retail?'pending':'done';
  const parts=this.compose({candidate,facts:found?.facts||facts,details:found?.details,retailUrl:found?.retailUrl,state,failureCode:found?.failure?.code||found?.note,checkedAt}),{editionDefault,refreshDefault,frequencyDefault,...shown}=parts;
  const choices=this.choices();
  return {draftId,...shown,country:candidate.country||null,frequency:candidate.frequency||null,firstYear:year(candidate.firstYear)??year(candidate.inceptionYear),lastYear:year(candidate.lastYear)??year(candidate.endYear),
   enrichment:{state,...(found?.failure?{code:found.failure.code}:{}),...(found?.note?{note:found.note}:{})},revision:1,
   choices,defaults:{tagIds:[],editionOptionId:editionDefault,rootFolderId:choices.roots[0]?.id||'',profileId:choices.profiles.find(p=>p.id==='magazine-pdf')?.id||choices.profiles[0]?.id||'',monitorMode:'latest',protocol:'auto',searchOnAdd:false,enableMetadataRefresh:refreshDefault,frequency:frequencyDefault},
   lookup:{query:clean(query,100),candidate,facts:found?.facts||facts},expiresAt:this.clock()+15*60000};
 }
 // The title as its search listed it. `candidate` is what the page holds for it, used when the server no longer remembers the search.
 async find({query,candidateId,candidate}){
  const identity=isIdentity(candidateId),recalled=this.discovery?.recall?.({query,candidateId});
  if(recalled?.items?.[0])return {candidate:recalled.items[0],checkedAt:recalled.checkedAt};
  if(candidate!==undefined){const supplied=candidateSnapshot(candidate);if(!supplied||supplied.id!==candidateId)throw fail('invalid_add_candidate');return {candidate:supplied,checkedAt:null};}
  const found=await(identity&&this.magazineIdentity?this.magazineIdentity:this.discovery).search({query});let item=found.items.find(i=>i.id===candidateId);
  if(!item&&!identity&&this.discovery){const widened=await this.discovery.search({query,more:true});item=(widened.items||[]).find(i=>i.id===candidateId);}
  if(!item&&!identity&&this.retailDiscovery&&this.retailDiscovery!==this.discovery){const retail=await this.retailDiscovery.search({query});item=(retail.items||[]).find(i=>i.id===candidateId);}
  if(!item)throw fail('add_candidate_expired_search_again',409);
  return {candidate:item,checkedAt:found.checkedAt||null};
 }
 // Answers from what the search result already says. The retailer and the identity source are asked afterwards;
 // `wait` holds the answer until they have replied, for callers that are not a person waiting at a screen.
 async prepare({query,candidateId,candidate}={},{wait=false}={}){
  if(typeof candidateId!=='string'||!candidateId||candidateId.length>150)throw fail('invalid_add_candidate');
  const found=await this.find({query,candidateId,candidate}),listed=found.candidate,facts=factsOf(listed);
  const existing=this.existing(listed.title);
  if(existing)return {existingPublicationId:existing.id,title:existing.document.title,alreadyAdded:true};
  const draft=this.build({candidate:candidateSnapshot(listed),facts,query,checkedAt:found.checkedAt});
  this.drafts.set(draft.draftId,draft);for(const [id,d]of this.drafts)if(d.expiresAt<=this.clock())this.drafts.delete(id);if(this.drafts.size>50)this.drafts.delete(this.drafts.keys().next().value);
  if(draft.enrichment.state==='pending'){const settled=this.enrich(draft.draftId);if(wait)await settled;}
  return this.view(this.drafts.get(draft.draftId)||draft);
 }
 view(draft){return structuredClone(draft);}
 // Ask the remote sources for one draft and fold the answer into it. Never rejects.
 enrich(draftId){
  const draft=this.drafts.get(draftId);if(!draft)return Promise.resolve(null);
  // An answer that arrives while Magarr is stopping has no store left to read the choices from; the draft stays as it was.
  const running=this.lookup(draft.lookup).then(found=>{try{this.settle(draftId,found);}catch{}return found;});
  this.lookups.set(draftId,running);if(this.lookups.size>200)this.lookups.delete(this.lookups.keys().next().value);
  return running;
 }
 settle(draftId,found){
  const draft=this.drafts.get(draftId);if(!draft)return;
  const next=this.build({candidate:draft.lookup.candidate,facts:draft.lookup.facts,query:draft.lookup.query,found,draftId});
  // The choices and their defaults were shown already; only the edition list, the update default and the stated frequency follow the sources.
  Object.assign(draft,next,{choices:draft.choices,defaults:{...draft.defaults,editionOptionId:next.defaults.editionOptionId,enableMetadataRefresh:next.defaults.enableMetadataRefresh,frequency:next.defaults.frequency},expiresAt:draft.expiresAt,revision:draft.revision+1});
 }
 // GET magazine-add/draft: the draft as it is now; with `wait` the answer is held until the sources have replied or the time is up.
 async current(draftId,{waitMs=0}={}){
  let draft=this.drafts.get(draftId);if(!draft||draft.expiresAt<=this.clock())throw fail('add_draft_expired',409);
  const running=this.lookups.get(draftId);
  if(waitMs>0&&draft.enrichment.state==='pending'&&running){await Promise.race([running,this.sleep(Math.min(waitMs,25000)),this.released]);draft=this.drafts.get(draftId);if(!draft)throw fail('add_draft_expired',409);}
  return this.view(draft);
 }
 lane(work){const run=this.tail.then(work,work);this.tail=run.catch(()=>{});return run;}
 async paced(work){for(let attempt=0;;attempt++){try{return await work();}catch(error){if(!throttled.has(error?.code)||error?.quota===true||attempt>=40)throw error;await this.sleep(this.paceMs);}}}
 // One title's remote details: {facts, details, retailUrl, failure, note}. `failure` means a source did not answer
 // and may answer later; `note` means it answered with something that cannot be used. Never rejects.
 lookup({query='',candidate,facts=null,force=false}={}){
  return this.lane(async()=>{
   const found={facts,details:null,retailUrl:null,failure:null,note:null},possible=this.canLookup(candidate,facts);
   const missed=error=>{const code=error?.code||'source_unavailable';if(unreadable(code)||error?.status===400)found.note??=code;else found.failure??={code};};
   if(possible.identity)try{
    for(const text of new Set([clean(query,100),clean(candidate.title,100)].filter(text=>text.length>1))){const answer=await this.paced(()=>this.magazineIdentity.search({query:text})),row=(answer.items||[]).find(item=>item.id===candidate.id);if(row){found.facts=factsOf(row)||{issns:[],issnL:null,cadence:null,inceptionYear:null,endYear:null};break;}}
   }catch(error){missed(error);}
   if(possible.retail)try{
    let sourceUrl=candidate.source==='Pocketmags'?candidate.sourceUrl:null;
    if(!sourceUrl){
     // A title found elsewhere is looked up at the retailer by its exact name, so it starts with real issues when the retailer lists it.
     const retail=await this.paced(()=>this.retailDiscovery.search({query:candidate.title.slice(0,100),...(force?{force:true}:{})}));
     const refused=(retail.errors||[]).find(error=>error.source==='Pocketmags');
     if(refused)throw Object.assign(Error(refused.code||'publication_provider_unavailable'),{code:refused.code||'publication_provider_unavailable'});
     sourceUrl=(retail.items||[]).find(item=>item.source==='Pocketmags'&&typeof item.sourceUrl==='string'&&normal(item.title)===normal(candidate.title))?.sourceUrl||null;
    }
    if(sourceUrl){found.details=await this.paced(()=>this.publicationIssues.preview({sourceUrl}));found.retailUrl=sourceUrl;}
   }catch(error){found.details=null;found.retailUrl=null;missed(error);}
   return found;
  });
 }
 // For a magazine that was added before its sources replied: their answer, composed the way the form would have shown it.
 async finish(plan,{force=false}={}){
  const earlier=force?null:await this.lookups.get(plan.draftId);
  const found=earlier&&!earlier.failure?earlier:await this.lookup({...plan.lookup,facts:earlier?.facts||plan.lookup.facts,force:force||!!earlier});
  if(found.failure)return {failure:found.failure,facts:found.facts};
  return {final:this.compose({candidate:plan.lookup.candidate,facts:found.facts,details:found.details,retailUrl:found.retailUrl,state:'done',frequency:plan.lookup.frequency}),facts:found.facts,note:found.note};
 }
 coverUrl(draftId){const draft=this.drafts.get(draftId);if(!draft||draft.expiresAt<=this.clock())throw fail('add_draft_expired',409);return draft.sourceCoverUrl||null;}
 complete(draftId,result){if(!this.drafts.has(draftId))throw fail('add_draft_expired',409);this.completed.set(draftId,structuredClone(result));this.drafts.delete(draftId);if(this.completed.size>100)this.completed.delete(this.completed.keys().next().value);}
 options({rootFolderId,profileId,monitorMode,protocol,searchOnAdd,enableMetadataRefresh,tagIds},tagChoices){
  if(typeof searchOnAdd!=='boolean'||typeof enableMetadataRefresh!=='boolean'||!modes.includes(monitorMode)||!['auto','torrent','usenet'].includes(protocol)||!(this.rootFolders?this.rootFolders.list().some(r=>r.id===rootFolderId):rootFolderId==='configured-library')||!this.profiles.list().some(p=>p.document.id===profileId))throw fail('invalid_add_options');
  if(!Array.isArray(tagIds)||tagIds.length>200||new Set(tagIds).size!==tagIds.length||tagIds.some(id=>typeof id!=='string'||!tagChoices.some(t=>t.id===id)||!this.tags?.get().items.some(t=>t.id===id)))throw fail('invalid_add_tags');
 }
 plan(draft,{editionOptionId,rootFolderId='configured-library',profileId,monitorMode='latest',protocol='auto',searchOnAdd=false,enableMetadataRefresh=false,tagIds=[],frequency}){
  this.options({rootFolderId,profileId,monitorMode,protocol,searchOnAdd,enableMetadataRefresh,tagIds},draft.choices.tags);
  if(frequency!==undefined&&frequency!=='unknown'&&(typeof frequency!=='string'||!frequency||frequencyWord(frequency)!==frequency))throw fail('invalid_add_options');
  // A frequency other than the one offered is the user's own choice: the magazine keeps it, and where no source
  // lists issues they are forecast from it. Unknown forecasts none.
  const offered=draft.defaults?.frequency||'unknown',chosen=frequency===undefined||frequency===offered?undefined:frequency==='unknown'?'':frequency,word=chosen===undefined?(offered==='unknown'?'':offered):chosen;
  const forecastOnly=chosen!==undefined&&!!draft.lookup?.candidate&&!draft.binding&&['forecast','none','pending'].includes(draft.issueSource?.kind);
  const issueCandidates=forecastOnly?this.forecastIssues(this.frequencyFacts({candidate:draft.lookup.candidate,facts:draft.lookup.facts,frequency:chosen})):structuredClone(draft.issueCandidates);
  // "Edition unspecified" stays a valid answer when the identity source listed ISSNs after the form was drawn.
  const edition=draft.editionOptions.find(e=>e.id===editionOptionId)||(editionOptionId==='source-edition'&&draft.baseEdition||null);if(!edition)throw fail('invalid_add_edition');
  if(this.existing(draft.title,{aliases:false}))throw fail('publication_already_added',409);
  // A draft kept by an import list preview may predate these fields.
  const settled=draft.enrichment?.state==='done'||!draft.lookup,issueProvenance=draft.issueProvenance||(draft.binding?{provider:draft.binding.provider,record:draft.binding.sourceUrl,retrievedAt:draft.source.retrievedAt}:draft.source);
  return {draftId:draft.draftId,tagIds:[...tagIds].sort(),publication:{title:draft.title,publisher:draft.publisher,aliases:draft.aliases,frequency:word||null,label:edition.label,language:edition.language,market:edition.market,source:draft.source.record},sourceCoverUrl:draft.sourceCoverUrl||null,editionIdentifiers:{issn:edition.issn||null,issnL:edition.issnL||null},source:structuredClone(draft.source),issueProvenance:structuredClone(issueProvenance),issueCandidates,binding:structuredClone(draft.binding),monitor:{enabled:monitorMode!=='none',mode:monitorMode,query:draft.title.slice(0,100),profileId,protocol,intervalMinutes:360,indexerId:null,expectedRevision:0},searchOnAdd,
   enableMetadataRefresh:settled?enableMetadataRefresh&&!!draft.binding:enableMetadataRefresh,searchQuery:draft.title,rootFolderId,coverage:draft.coverage,
   // What is still to be asked of the sources once the magazine is in the library.
   lookup:settled?null:{...structuredClone(draft.lookup),editionChosen:edition.id,...(chosen===undefined?{}:{frequency:chosen})}};
 }
 resolve({draftId,confirmed=false,...input}={}){
  if(this.completed.has(draftId))return {alreadyCompleted:true,result:structuredClone(this.completed.get(draftId))};
  const draft=this.drafts.get(draftId);if(!draft||draft.expiresAt<=this.clock())throw fail('add_draft_expired',409);
  if(confirmed!==true)throw fail('invalid_add_options');
  return this.plan(draft,input);
 }
 // A plan straight from a search result, for a list of titles added in one go. No draft is kept.
 direct({query='',candidateId,candidate,draftId,options={}}={}){
  if(typeof candidateId!=='string'||!candidateId||candidateId.length>150)throw fail('invalid_add_candidate');
  const recalled=this.discovery?.recall?.({query,candidateId})?.items?.[0],listed=candidateSnapshot(recalled||candidate);
  if(!listed||listed.id!==candidateId)throw fail('invalid_add_candidate');
  const existing=this.existing(listed.title);if(existing)return {skipped:'already_in_library',title:existing.document.title,publicationId:existing.id};
  const draft=this.build({candidate:listed,facts:factsOf(recalled||candidate),query,draftId});
  return {plan:this.plan(draft,{...draft.defaults,...options,editionOptionId:options.editionOptionId||draft.defaults.editionOptionId||'source-edition'}),title:draft.title};
 }
}
