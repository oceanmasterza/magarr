import {NationalGeographicArchive,nationalGeographicArchiveUrl} from './national-geographic-archive.mjs';
import {EconomistFujisanArchive,FUJISAN_ECONOMIST_URL} from './economist-fujisan-archive.mjs';
import {readBoundedResponse} from './bounded-response.mjs';
import {PublicationIssues,pocketmagsTitleUrl} from './publication-issues.mjs';
import {historyExtraUrl,economistNewsstandUrl,historyExtraIssues,economistNewsstandIssues} from './history-economist-issues.mjs';
import {HistoryExtraArchive} from './history-extra-archive.mjs';
import {NewScientistArchive} from './new-scientist-archive.mjs';
import {EconomistNewsstandArchive} from './economist-newsstand-archive.mjs';
const fail=(code,status=502)=>Object.assign(Error(code),{code,status});
const months='January February March April May June July August September October November December'.split(' ');
export const magazineProviders=[{id:'national-geographic-overdrive',label:'National Geographic — OverDrive library listing (review only)',url:nationalGeographicArchiveUrl,available:true,archiveKinds:['regular']},{id:'economist-fujisan',label:'The Economist — Fujisan retailer (review only)',url:FUJISAN_ECONOMIST_URL,available:true,archiveKinds:['regular']},{id:'pocketmags',label:'Pocketmags',url:'',available:true,archiveKinds:['regular','special']},{id:'new-scientist',label:'New Scientist',url:'https://www.newscientist.com/issue/',available:true,archiveKinds:['regular']},{id:'national-geographic',label:'National Geographic',url:'https://www.nationalgeographic.com/magazine',available:true},{id:'history-extra',label:'HistoryExtra (formerly BBC History)',url:historyExtraUrl,available:true,archiveKinds:['regular']},{id:'economist-newsstand',label:'The Economist — Newsstand retailer (review only)',url:economistNewsstandUrl,available:true,archiveKinds:['regular']}];
const plain=s=>s.replace(/<[^>]*>/g,' ').replace(/&nbsp;|&#160;/g,' ').replace(/\s+/g,' ').trim();
// A cover label as a date: "March 2026", "14 March 2026", "Mar 2026", "Sept. 2026" and a retailer's "Feb-26".
// A two-digit year is this century unless that is more than two years ahead.
export function coverDate(label,now=Date.now()){
 const none={coverDate:null,datePrecision:'unknown'},text=typeof label==='string'?label.trim():'';
 const m=/^(?:(\d{1,2}) )?([A-Za-z]{3,9})\.?(?: (\d{4})|[ -](\d{2}))$/.exec(text);if(!m||(m[1]&&!m[3]))return none;
 const word=m[2].toLowerCase(),month=months.findIndex(v=>v.toLowerCase()===word||(word.length<v.length&&(word===v.slice(0,3).toLowerCase()||(word==='sept'&&v==='September'))));
 if(month<0)return none;
 let year=m[3];if(!year){const limit=new Date(now).getUTCFullYear()+2,short=2000+Number(m[4]);year=String(short>limit?short-100:short);}
 const date=year+'-'+String(month+1).padStart(2,'0')+(m[1]?'-'+m[1].padStart(2,'0'):'');
 if(m[1]&&(!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date))return none;
 return {coverDate:date,datePrecision:m[1]?'day':'month'};
}
export function validatePublisherUrl(provider,value){
 const entry=magazineProviders.find(v=>v.id===provider);if(!entry)throw fail('invalid_metadata_provider',400);
 if(provider==='pocketmags')return pocketmagsTitleUrl(value).href;
 if(provider==='history-extra'&&value==='https://www.historyextra.com/magazine/next-issue-bbc-history-magazine/')return historyExtraUrl;
 if(value!==entry.url)throw fail('invalid_publication_source_url',400);return entry.url;
}
export function parsePublisherIssues(provider,html){
 if(typeof html!=='string'||html.length>2*1024*1024)throw fail('publisher_response_invalid');
 html=html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'').replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi,'');const issues=[];
 if(provider==='new-scientist'){
  for(const m of html.matchAll(/<a\b[^>]*href=["'](https:\/\/www\.newscientist\.com\/issue\/(\d{1,8})\/)["'][^>]*>([\s\S]*?)<\/a>/gi)){
   const date=m[3].match(/class=["'][^"']*\bissue-card__date\b[^"']*["'][^>]*>([\s\S]*?)<\//i),num=m[3].match(/class=["'][^"']*\bissue-card__number\b[^"']*["'][^>]*>\s*Issue\s+(\d+)\s*<\//i);
   if(!date||!num||num[1]!==m[2])continue;const label=plain(date[1]),parsed=coverDate(label);if(parsed.datePrecision!=='day')continue;
   issues.push({sourceIssueId:m[2],sourceUrl:m[1],coverLabel:label,number:m[2],...parsed,kind:'regular',onSaleDate:null});if(issues.length===100)break;
  }
 }else if(provider==='national-geographic'){
  const heading=html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i),label=heading&&plain(heading[1]).replace(/ Issue$/,'');
  if(label){const parsed=coverDate(label),slug=label.toLowerCase().replace(/ /g,'-'),sourceUrl='https://www.nationalgeographic.com/magazine/issue/'+slug;
   if(parsed.datePrecision==='month'&&html.includes('href="'+sourceUrl+'"'))issues.push({sourceIssueId:slug,sourceUrl,coverLabel:label,number:null,...parsed,kind:'regular',onSaleDate:null});}
 }else if(provider==='history-extra')issues.push(...historyExtraIssues(html,coverDate));
 else if(provider==='economist-newsstand')issues.push(...economistNewsstandIssues(html));
 else throw fail('publisher_source_unavailable',503);
 const unique=[...new Map(issues.map(v=>[v.sourceIssueId,v])).values()];if(!unique.length)throw fail('publisher_layout_changed');return unique;
}
export class PublisherIssues{
 constructor({fetcher=fetch,clock=Date.now}={}){this.fetcher=fetcher;this.clock=clock;this.pocket=new PublicationIssues({fetcher,clock});this.historyExtra=new HistoryExtraArchive({fetcher,clock,parseDate:coverDate});this.scientistArchive=new NewScientistArchive({fetcher,clock,parseIssues:parsePublisherIssues});this.economistArchive=new EconomistNewsstandArchive({fetcher,clock});this.natgeoArchive=new NationalGeographicArchive({fetcher,clock});this.fujisanArchive=new EconomistFujisanArchive({fetcher,clock});this.lastRequest=null;}
 async history(mapping,options={}){
  if(!['pocketmags','history-extra','new-scientist','economist-newsstand','national-geographic-overdrive','economist-fujisan'].includes(mapping.provider))throw fail('publisher_history_unavailable',503);
  if(this.lastRequest!==null&&this.clock()-this.lastRequest<2100)throw Object.assign(fail('metadata_source_rate_limited',429),{quota:false});this.lastRequest=this.clock();
  if(mapping.provider==='national-geographic-overdrive'||mapping.provider==='economist-fujisan')return (mapping.provider==='national-geographic-overdrive'?this.natgeoArchive:this.fujisanArchive).archivePage({sourceUrl:validatePublisherUrl(mapping.provider,mapping.sourceUrl),kind:options.kind||'regular',cursor:options.cursor??null});
  if(mapping.provider==='history-extra')return this.historyExtra.archivePage({sourceUrl:validatePublisherUrl(mapping.provider,mapping.sourceUrl),kind:options.kind||'regular',cursor:options.cursor??null});
  if(mapping.provider==='new-scientist')return this.scientistArchive.archivePage({sourceUrl:validatePublisherUrl(mapping.provider,mapping.sourceUrl),kind:options.kind||'regular',cursor:options.cursor??null});
  if(mapping.provider==='economist-newsstand')return this.economistArchive.archivePage({sourceUrl:validatePublisherUrl(mapping.provider,mapping.sourceUrl),kind:options.kind||'regular',cursor:options.cursor??null});
  const result=await this.pocket.archivePage({sourceUrl:validatePublisherUrl(mapping.provider,mapping.sourceUrl),kind:options.kind||'regular',cursor:options.cursor??null});
  return {...result,issues:result.issues.map(issue=>({...issue,...coverDate(issue.coverLabel)}))};
 }
 async preview({provider,sourceUrl}){
  const url=validatePublisherUrl(provider,sourceUrl),definition=magazineProviders.find(v=>v.id===provider);if(!definition.available)throw fail('publisher_source_unavailable',503);
  if(this.lastRequest!==null&&this.clock()-this.lastRequest<2100)throw Object.assign(fail('metadata_source_rate_limited',429),{quota:false});this.lastRequest=this.clock();
  const retrievedAt=new Date(this.clock()).toISOString();
  if(provider==='national-geographic-overdrive'||provider==='economist-fujisan')return (provider==='national-geographic-overdrive'?this.natgeoArchive:this.fujisanArchive).archivePage({sourceUrl:url});
  if(provider==='pocketmags'){
   const r=await this.pocket.preview({sourceUrl:url});const rows=[r.latestIssue,...r.backIssues.items,...r.specialIssues.items.map(v=>({...v,isSpecial:true}))];
   return {source:{provider,record:url,retrievedAt},verification:r.verification,coverage:r.coverage,issues:[...new Map(rows.map(row=>[String(row.sourceIssueId),{sourceIssueId:String(row.sourceIssueId),sourceUrl:row.sourceUrl,coverLabel:row.coverLabel,number:null,...coverDate(row.coverLabel),kind:row.isSpecial?'special':'regular',onSaleDate:row.onSaleDate}])).values()]};
  }
  const response=await this.fetcher(url,{redirect:'error',signal:AbortSignal.timeout(12000),headers:{Accept:'text/html'}});
  if(!response.ok){await response.body?.cancel();throw fail('publisher_source_unavailable',response.status===429?429:502);}
  const html=(await readBoundedResponse(response,2*1024*1024)).toString('utf8');const coverage={'new-scientist':'Visible archive page only; not a complete historical catalogue. Cover dates are not release dates.','national-geographic':'Current cover month only; no full archive or regional edition verification.','history-extra':'Visible recent publisher issues only; incomplete history. BBC History is a former title, not History Revealed. Cover month does not establish release day.','economist-newsstand':'Retailer current issue only; unverified edition and no complete archive. Retailer on-sale date is distinct from cover date. Next issue predictions are not imported.'};return {source:{provider,record:url,retrievedAt},verification:provider==='economist-newsstand'?'retailer-supplied-unverified':'publisher-sourced',coverage:coverage[provider],issues:parsePublisherIssues(provider,html)};
 }
}
