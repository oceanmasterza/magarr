import {readBoundedResponse} from './bounded-response.mjs';
export const FUJISAN_ECONOMIST_URL='https://www.fujisan.co.jp/product/1281679816/b/list/';
const fail=(code,status=502)=>Object.assign(Error(code),{code,status});
const pageUrl=page=>FUJISAN_ECONOMIST_URL+(page===1?'':'?page='+page);
const validIsoDate=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;
const text=value=>value.replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim();
function japaneseDate(label){
 // Older retailer cards prepend an issue label and put the explicit release
 // date in parentheses. Parse only the labelled release field, not that prefix.
 const m=/^(\d{4})年(\d{2})月(\d{2})日発売号$/.exec(label)||/^[^<>\u0000-\u001f]{1,150} \(発売日(\d{4})年(\d{2})月(\d{2})日\)$/.exec(label);
 if(!m)return null;const value=`${m[1]}-${m[2]}-${m[3]}`;return validIsoDate(value)?value:null;
}
export function parseFujisanEconomistArchive(html,{page=1,expectedTotal=null,lastReleaseDate=null}={}){
 if(typeof html!=='string'||html.length>2*1024*1024||!Number.isInteger(page)||page<1||page>250)throw fail('fujisan_archive_invalid');
 html=html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'').replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi,'');
 const heading=html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1];if(!heading||!text(heading).includes('英国The Economist'))throw fail('fujisan_publication_mismatch');
 const range=html.match(/全\s*(\d+)件中\s*(?:<[^>]*>\s*)*(\d+)\s*[〜～]\s*(\d+)\s*件を表示/);
 if(!range)throw fail('fujisan_archive_range_missing');const total=Number(range[1]),start=Number(range[2]),end=Number(range[3]),totalPages=Math.ceil(total/15);
 if(!total||totalPages>250||start!==(page-1)*15+1||end!==Math.min(page*15,total)||end<start)throw fail('fujisan_archive_range_invalid');
 if(expectedTotal!==null&&expectedTotal!==total)throw fail('archive_changed_restart_required',409);
 const cards=html.split(/<div\b[^>]*class=["']card-book backnumber["'][^>]*>/i).slice(1),issues=[],ids=new Set(),dates=new Set();
 if(cards.length!==end-start+1)throw fail('fujisan_archive_count_mismatch');
 for(const card of cards){
  const name=card.match(/<div\b[^>]*class=["']card-book-name["'][^>]*>\s*<a\b[^>]*href=["'](\/product\/1281679816\/(?:b\/(\d{1,12})|new)\/)["'][^>]*>([^<]+)<\/a>/i);
  if(!name)throw fail('fujisan_issue_identity_invalid');const label=text(name[3]),onSaleDate=japaneseDate(label),sourceRecordId=name[2]||card.match(/https:\/\/img\.fujisan\.co\.jp\/images\/products\/backnumbers\/(\d{1,12})_n\.jpg/)?.[1];
  if(!onSaleDate||!sourceRecordId||ids.has(sourceRecordId)||dates.has(onSaleDate)||(issues.length&&onSaleDate>=issues.at(-1).onSaleDate)||lastReleaseDate&&onSaleDate>=lastReleaseDate)throw fail('fujisan_issue_identity_invalid');
  ids.add(sourceRecordId);dates.add(onSaleDate);
  issues.push({sourceIssueId:onSaleDate,sourceRecordId,sourceUrl:'https://www.fujisan.co.jp'+name[1],coverLabel:label,sourceDateLabel:label,sourceDateMeaning:'retailer-release-label',number:null,coverDate:null,datePrecision:'unknown',onSaleDate,kind:'regular'});
 }
 const nextLinks=[...html.matchAll(/<link\b[^>]*>/gi)].filter(m=>/\brel=["']next["']/i.test(m[0]));
 const next=nextLinks[0]?.[0].match(/\bhref=["']([^"']+)["']/i)?.[1];
 if(nextLinks.length>1||page<totalPages&&next!==pageUrl(page+1)||page===totalPages&&next)throw fail('fujisan_archive_next_invalid');
 return {issues,total,totalPages,page,pageSize:15,nextPage:next?page+1:null};
}
export class EconomistFujisanArchive{
 constructor({fetcher=fetch,clock=Date.now}={}){Object.assign(this,{fetcher,clock});this.lastRequest=null;this.busy=false;}
 async archivePage({sourceUrl=FUJISAN_ECONOMIST_URL,kind='regular',cursor=null}={}){
  if(sourceUrl!==FUJISAN_ECONOMIST_URL||kind!=='regular')throw fail('invalid_publisher_archive',400);
  if(cursor!==null&&(!cursor||typeof cursor!=='object'||Array.isArray(cursor)||cursor.sourceUrl!==sourceUrl||cursor.pageSize!==15||!Number.isInteger(cursor.page)||cursor.page<2||cursor.page>250||!Number.isInteger(cursor.total)||cursor.total<1||cursor.total>3750||cursor.page>Math.ceil(cursor.total/15)||!validIsoDate(cursor.lastReleaseDate)))throw fail('invalid_publisher_cursor',400);
  if(this.busy)throw fail('archive_busy',409);if(this.lastRequest!==null&&this.clock()-this.lastRequest<2100)throw Object.assign(fail('metadata_source_rate_limited',429),{quota:false});this.busy=true;this.lastRequest=this.clock();
  try{const page=cursor?.page||1,url=pageUrl(page),response=await this.fetcher(url,{redirect:'error',signal:AbortSignal.timeout(12000),headers:{Accept:'text/html'}});
   if(!response.ok){await response.body?.cancel();throw fail('archive_provider_unavailable',response.status===429?429:502);}
   const result=parseFujisanEconomistArchive((await readBoundedResponse(response,2*1024*1024)).toString('utf8'),{page,expectedTotal:cursor?.total??null,lastReleaseDate:cursor?.lastReleaseDate??null});
   const nextCursor=result.nextPage?{sourceUrl,page:result.nextPage,total:result.total,pageSize:15,lastReleaseDate:result.issues.at(-1).onSaleDate}:null;
   return {...result,source:{provider:'economist-fujisan',record:url,retrievedAt:new Date(this.clock()).toISOString()},verification:'retailer-supplied-unverified',nextCursor,pageExhausted:!nextCursor,sourceTraversalComplete:!nextCursor,complete:false,coverage:'Fujisan retailer inventory for its UK-labelled Economist product, not certified complete publication history or verified edition. Japanese dates explicitly mean retailer release labels, not proven cover dates; cover dates and issue numbers remain unknown. Review required. Only source-advertised sequential pages are followed.'};
  }finally{this.busy=false;}
 }
}
