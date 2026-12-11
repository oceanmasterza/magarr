import {readBoundedResponse} from './bounded-response.mjs';
import {economistNewsstandUrl,economistNewsstandIssues} from './history-economist-issues.mjs';
const fail=(code,status=502)=>Object.assign(Error(code),{code,status});
export function economistGalleryIssues(html){
 if(typeof html!=='string'||html.length>2*1024*1024)throw fail('publisher_response_invalid');
 html=html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'').replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi,'');
 const current=economistNewsstandIssues(html)[0];
 const galleries=[...html.matchAll(/<div\b[^>]*class=["']cover_viewer["'][^>]*>\s*<ul\b[^>]*class=["']bxslider2["'][^>]*>([\s\S]*?)<\/ul>/gi)];
 if(galleries.length!==1)throw fail('economist_gallery_layout_changed');
 const issues=[],imageIds=new Set(),dates=new Set();
 for(const anchor of galleries[0][1].matchAll(/<a\b[^>]*>/gi)){
  if(!/\b(?:href|title)\s*=/i.test(anchor[0]))continue;
  const href=anchor[0].match(/\bhref=["'](https:\/\/www\.newsstand\.co\.uk\/issueimages\/535x745\/(\d{1,12})\.jpg)["']/i),title=anchor[0].match(/\btitle=["']Economist Magazine Issue (\d{2})\/(\d{2})\/(\d{4})["']/i);
  if(!href||!title)throw fail('economist_gallery_identity_invalid');
  const date=`${title[3]}-${title[2]}-${title[1]}`;
  if(!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date||imageIds.has(href[2])||dates.has(date))throw fail('economist_gallery_identity_invalid');
  imageIds.add(href[2]);dates.add(date);
  // Exclude future predictions even if the retailer moves them into its gallery.
  if(date>current.coverDate)continue;
  issues.push({sourceIssueId:date,sourceUrl:economistNewsstandUrl,sourceImageId:href[2],coverEvidenceUrl:href[1],coverEvidenceContentType:'image/jpeg',coverLabel:`${title[1]}/${title[2]}/${title[3]}`,number:null,coverDate:date,datePrecision:'day',kind:'regular',onSaleDate:null});
  if(issues.length>200)throw fail('economist_gallery_limit');
 }
 if(!issues.length||!issues.some(v=>v.sourceIssueId===current.sourceIssueId))throw fail('economist_gallery_current_missing');return issues;
}
export class EconomistNewsstandArchive{
 constructor({fetcher=fetch,clock=Date.now}={}){Object.assign(this,{fetcher,clock});}
 async archivePage({sourceUrl,kind='regular',cursor=null}={}){
  if(sourceUrl!==economistNewsstandUrl||kind!=='regular'||cursor!==null)throw fail('invalid_publisher_archive',400);
  const response=await this.fetcher(economistNewsstandUrl,{redirect:'error',signal:AbortSignal.timeout(12000),headers:{Accept:'text/html'}});
  if(!response.ok){await response.body?.cancel();throw fail('publisher_source_unavailable',response.status===429?429:502);}
  const issues=economistGalleryIssues((await readBoundedResponse(response,2*1024*1024)).toString('utf8'));
  return {source:{provider:'economist-newsstand',record:economistNewsstandUrl,retrievedAt:new Date(this.clock()).toISOString()},verification:'retailer-supplied-unverified',issues,nextCursor:null,page:1,total:null,totalPages:1,pageSize:null,sourceTraversalComplete:true,pageExhausted:true,complete:false,coverage:'One retailer cover gallery; source traversal exhausted, not complete publication history. Dates are explicit cover labels, edition unverified, release dates unknown. Source image IDs are not issue numbers. Image URLs are evidence only and are not fetched.'};
 }
}
