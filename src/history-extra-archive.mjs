import {setTimeout as delay} from 'node:timers/promises';
import {readBoundedResponse} from './bounded-response.mjs';
import {historyExtraUrl,historyExtraIssues} from './history-economist-issues.mjs';
const fail=code=>Object.assign(Error(code),{status:502,code});
export class HistoryExtraArchive{
 constructor({fetcher=fetch,clock=Date.now,parseDate}={}){Object.assign(this,{fetcher,clock,parseDate});this.lastRequest=null;}
 async read(url){if(this.lastRequest!==null)await delay(Math.max(0,2100-(this.clock()-this.lastRequest)));this.lastRequest=this.clock();const r=await this.fetcher(url,{redirect:'error',signal:AbortSignal.timeout(12000),headers:{Accept:'text/html'}});if(!r.ok){await r.body?.cancel();throw fail('publisher_source_unavailable');}return (await readBoundedResponse(r,2*1024*1024)).toString('utf8');}
 async archivePage({sourceUrl,cursor=null,kind='regular'}={}){
  if(sourceUrl!==historyExtraUrl||kind!=='regular')throw fail('invalid_publisher_archive');
  // The service persists this source-observed manifest. Only strict fixed-host
  // year paths are accepted; later pages do not repeat the discovery request.
  const validUrl=url=>typeof url==='string'&&/^https:\/\/www\.historyextra\.com\/bbc-history-magazine\/(?:19|20)\d{2}-issues(?:-\d)?\/$/.test(url);
  let index=-1,links,landing;
  if(cursor!==null){if(!cursor||typeof cursor!=='object'||Array.isArray(cursor)||cursor.sourceUrl!==historyExtraUrl||!Array.isArray(cursor.urls)||!cursor.urls.length||cursor.urls.length>30||cursor.urls.some(url=>!validUrl(url))||new Set(cursor.urls).size!==cursor.urls.length||!Number.isInteger(cursor.index)||cursor.index<0||cursor.index>=cursor.urls.length)throw fail('invalid_publisher_cursor');links=[...cursor.urls];index=cursor.index;}
  else {landing=await this.read(historyExtraUrl);links=[...new Set([...landing.matchAll(/href=["'](https:\/\/www\.historyextra\.com\/bbc-history-magazine\/((?:19|20)\d{2})-issues(?:-\d)?\/)["']/g)].map(v=>v[1]))].slice(0,30);}
  const url=index<0?historyExtraUrl:links[index],html=index<0?landing:await this.read(url),issues=historyExtraIssues(html,this.parseDate);
  if(index>=0){const year=url.match(/\/(\d{4})-issues/)?.[1];if(!year||issues.some(v=>!v.coverLabel.endsWith(' '+year)))throw fail('publisher_archive_identity_mismatch');}
  const next=links[index+1],nextCursor=next?{sourceUrl:historyExtraUrl,urls:[...links],index:index+1}:null;
  return {source:{provider:'history-extra',record:url,retrievedAt:new Date(this.clock()).toISOString()},verification:'publisher-sourced',issues,nextCursor,page:index+2,total:null,totalPages:links.length+1,pageSize:null,pageExhausted:!next,complete:false,coverage:'Publisher-linked current and yearly archive pages only; no guarantee of complete publication history. Seasonal cover labels remain undated. Historical title BBC History and HistoryExtra continuity requires the reviewed edition mapping.'};
 }
}
