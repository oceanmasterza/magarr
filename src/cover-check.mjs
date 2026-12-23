// After an import, reads the cover and says whether it is the magazine and issue that was wanted.
// The result goes into the job and its history. Nothing is moved, renamed or removed because of it.
import path from 'node:path';

const words=value=>String(value||'').normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/&/g,' and ').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const titleKey=value=>words(value).replace(/^the /,'').replace(/ magazine$/,'');
const seasons={spring:'spring',summer:'summer',autumn:'autumn',fall:'autumn',winter:'winter'};
function season(value){
 const text=words(value),name=/\b(spring|summer|autumn|fall|winter)\b/.exec(text)?.[1],year=/\b((?:19|20)\d{2})\b/.exec(text)?.[1]||(/\b(\d{2})\b/.exec(text)?.[1]?'20'+/\b(\d{2})\b/.exec(text)[1]:'');
 return name&&year?seasons[name]+' '+year:'';
}
// 'same', 'different' or 'unknown'. Dates are compared at the coarser precision of the two.
function compareIssue(result,issue){
 const seen=result.coverDate||'',wanted=issue.coverDate||'';
 if(seen&&wanted){const length=Math.min(seen.length,wanted.length);if(length>=7)return seen.slice(0,length)===wanted.slice(0,length)?'same':'different';if(seen.slice(0,4)!==wanted.slice(0,4))return 'different';}
 const a=season(result.issueLabel),b=season(issue.coverLabel);
 if(a&&b)return a===b?'same':'different';
 const number=String(issue.number||'').replace(/^0+/,''),printed=String(result.issueNumber||'').replace(/^0+/,'');
 if(/^\d+$/.test(number)&&/^\d+$/.test(printed))return number===printed?'same':'different';
 return 'unknown';
}
export function compareCover(result,{titles,issue}){
 const seen=titleKey(result.publicationTitle),known=titles.map(titleKey).filter(Boolean);
 // One title inside the other ("Amateur Gardening" / "Amateur Gardening Weekly") may be an edition, so it is not called different.
 const title=!seen?'unknown':known.includes(seen)?'same':known.some(name=>name.includes(seen)||seen.includes(name))?'unknown':result.confidence>=0.5?'different':'unknown';
 const which=compareIssue(result,issue);
 return {verdict:title==='different'||title==='same'&&which==='different'?'different':title==='same'&&which==='same'?'confirmed':'unclear',title,issue:which};
}
const describe=result=>[result.publicationTitle,result.issueLabel||result.coverDate||(result.issueNumber&&'issue '+result.issueNumber)].filter(Boolean).join(', ')||'nothing readable';

export class CoverCheck{
 constructor({jobs,metadata,coverRecognition,clock=Date.now,intervalMs=60000,maximumAgeMs=7*86400000}){Object.assign(this,{jobs,metadata,coverRecognition,clock,intervalMs,maximumAgeMs});}
 // Imports from the last week that have not been checked. Three failed attempts, an hour apart, then it stops asking.
 waiting(){
  return this.jobs.all().filter(job=>job.state==='imported'&&job.issueId&&typeof job.import?.destination==='string'&&path.extname(job.import.destination).toLowerCase()==='.pdf'
   &&(!job.coverCheck||job.coverCheck.verdict==='failed'&&job.coverCheck.attempts<3&&this.clock()-Date.parse(job.coverCheck.checkedAt)>3600000)
   &&this.clock()-this.importedAt(job)<this.maximumAgeMs);
 }
 importedAt(job){return Date.parse(this.jobs.db.prepare('SELECT updated_at FROM jobs WHERE id=?').get(job.id)?.updated_at||'')||0;}
 async tick(){
  if(this.busy||!this.coverRecognition.checksImports())return {checked:0};
  this.busy=true;let checked=0;
  try{
   for(const {id} of this.waiting().slice(0,5)){if(this.stopped)break;await this.check(id);checked++;}
  }finally{this.busy=false;}
  return {checked};
 }
 async check(id){
  const job=this.jobs.get(id),issue=this.metadata.get('issue',job.issueId),edition=issue&&this.metadata.get('edition',issue.document.editionId),publication=edition&&this.metadata.get('publication',edition.document.publicationId);
  if(!publication)return;
  let check,event;
  try{
   const result=await this.coverRecognition.readImported(job.import.destination);
   const compared=compareCover(result,{titles:[publication.document.title,...(publication.document.aliases||[])],issue:issue.document});
   check={...compared,seen:describe(result)};
   const wanted=publication.document.title+', '+issue.document.coverLabel;
   event=check.verdict==='confirmed'?'Cover check: confirmed as '+wanted:check.verdict==='different'?'Cover check: the cover looks like '+check.seen+', not '+wanted+'. Open the file to review it.':'Cover check: could not tell. The cover reads '+check.seen+'.';
  }catch{check={verdict:'failed',attempts:(job.coverCheck?.attempts||0)+1};event=check.attempts===1?'Cover check: not done, the cover service did not answer. It will be tried again.':'';}
  // Read again: the job may have changed while the cover was being read.
  const current=this.jobs.get(id);if(current?.state!=='imported'||current.import?.sha256!==job.import.sha256)return;
  current.coverCheck={...check,checkedAt:new Date(this.clock()).toISOString()};this.jobs.save(current,event);
 }
 start(){this.stopped=false;if(this.timer)return;this.timer=setInterval(()=>{this.tick().catch(()=>{});},this.intervalMs);this.timer.unref();}
 stop(){this.stopped=true;clearInterval(this.timer);this.timer=null;}
}
