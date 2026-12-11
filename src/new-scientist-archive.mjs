import {readBoundedResponse} from './bounded-response.mjs';
const fail=(code,status=502)=>Object.assign(Error(code),{code,status});
export function archiveYears(html){
 const select=html.match(/<select\b[^>]*\bid=["']year-dropdown["'][^>]*>([\s\S]*?)<\/select>/i);
 if(!select)throw fail('archive_year_selector_missing');const years=[...select[1].matchAll(/<option\b[^>]*value=["'](\d{4})["'][^>]*>\s*(\d{4})\s*<\/option>/g)].map(m=>{if(m[1]!==m[2])throw fail('archive_year_selector_invalid');return Number(m[1]);});
 if(!years.length||years.length>150||new Set(years).size!==years.length||years.some(y=>y<1900||y>2100)||years.some((y,i)=>i&&y!==years[i-1]-1))throw fail('archive_year_selector_invalid');return years;
}
export class NewScientistArchive{
 constructor({fetcher=fetch,clock=Date.now,parseIssues,wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))}={}){Object.assign(this,{fetcher,clock,parseIssues,wait});this.busy=false;this.lastRequest=null;this.lastNetwork=null;}
 async request(url){if(this.lastNetwork!==null){const remaining=2100-(this.clock()-this.lastNetwork);if(remaining>0)await this.wait(remaining);}this.lastNetwork=this.clock();const response=await this.fetcher(url,{redirect:'error',signal:AbortSignal.timeout(12000),headers:{Accept:'text/html'}});if(!response.ok){await response.body?.cancel();throw fail('archive_provider_unavailable',response.status===429?429:502);}return (await readBoundedResponse(response,2*1024*1024)).toString('utf8');}
 async archivePage({sourceUrl='https://www.newscientist.com/issue/',kind='regular',cursor=null}={}){
  if(sourceUrl!=='https://www.newscientist.com/issue/'||kind!=='regular')throw fail('archive_source_unsupported',400);
  if(cursor&&(!Array.isArray(cursor.years)||!cursor.years.length||cursor.years.length>150||cursor.years.some(y=>!Number.isInteger(y)||y<1900||y>2100)||cursor.years.some((y,i)=>i&&y!==cursor.years[i-1]-1)||!Number.isInteger(cursor.index)||cursor.index<1||cursor.index>=cursor.years.length||cursor.sourceUrl!==sourceUrl))throw fail('invalid_archive_cursor',400);
  if(this.busy)throw fail('archive_busy',409);if(this.lastRequest!==null&&this.clock()-this.lastRequest<2100)throw fail('metadata_source_rate_limited',429);this.busy=true;this.lastRequest=this.clock();
  try{const years=cursor?.years||archiveYears(await this.request(sourceUrl)),index=cursor?.index||0,year=years[index],url='https://www.newscientist.com/issues/'+year+'/',html=await this.request(url),actual=archiveYears(html);
   if(actual.length!==years.length||actual.some((y,i)=>y!==years[i]))throw fail('archive_changed_restart_required',409);
   const heading=html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1].replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim();if(heading!=='Browse New Scientist magazines from '+year)throw fail('archive_year_identity_mismatch');
   const issues=this.parseIssues('new-scientist',html);if(!issues.length||issues.length>60||issues.some(i=>!i.coverDate?.startsWith(year+'-')))throw fail('archive_year_issues_invalid');
   const nextCursor=index+1<years.length?{sourceUrl,years:[...years],index:index+1}:null;
   return {source:{provider:'new-scientist',record:url,retrievedAt:new Date(this.clock()).toISOString()},verification:'publisher-sourced',issues,nextCursor,page:index+1,pageSize:null,total:null,totalPages:years.length,year,pageExhausted:!nextCursor,complete:false,coverage:'One publisher-listed archive year. Traversal covers only advertised years; no authoritative issue total exists and full publication history is not certified.'};
  }finally{this.busy=false;}
 }
}
