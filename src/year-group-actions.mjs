// Year keys follow publication details: coverDate.slice(0, 4), or Undated when the date is empty.
// A month-only value such as 2024-06 stays in 2024. It is never rewritten to 2024-06-01, and Undated is not a number.
// Search selection matches Wanted (missing and monitored, with verified metadata when that status is known).
// Unknown-quality and review-required decisions stay on the monitors/search route and the monitor worker.

function coverDateOf(issue){
 if(issue?.document&&typeof issue.document==='object'&&Object.hasOwn(issue.document,'coverDate'))return issue.document.coverDate;
 return issue?.coverDate;
}
export function coverYearKey(issue){
 const date=coverDateOf(issue);
 if(typeof date!=='string'||date.length===0)return 'Undated';
 return date.slice(0,4);
}
function issueId(issue){return issue?.id||issue?.issueId||null;}
function eachIssue(issues){return Array.isArray(issues)?issues:[];}
export function issueIdsForYear(issues,year){
 const key=String(year),ids=[];
 for(const issue of eachIssue(issues)){
  if(coverYearKey(issue)!==key)continue;
  const id=issueId(issue);
  if(id&&!ids.includes(id))ids.push(id);
 }
 return ids;
}
const verifiedMetadata=new Set(['publisher-verified','user-verified']);
const libraryStatuses=new Set(['missing','available','in-progress','attention','metadata-review']);
function metadataStatus(issue){
 if(typeof issue?.metadataStatus==='string'&&issue.metadataStatus)return issue.metadataStatus;
 const value=issue?.document?.status;
 if(typeof value==='string'&&value&&!libraryStatuses.has(value))return value;
 return null;
}
function searchEligible(issue){
 if((issue?.status??issue?.libraryStatus)!=='missing'||issue?.monitored!==true)return false;
 const metadata=metadataStatus(issue);
 return metadata===null||verifiedMetadata.has(metadata);
}
export function searchEligibleIssueIds(issues,year){
 const key=String(year),ids=[];
 for(const issue of eachIssue(issues)){
  if(coverYearKey(issue)!==key||!searchEligible(issue))continue;
  const id=issueId(issue);
  if(id&&!ids.includes(id))ids.push(id);
 }
 return ids;
}
function explicitlyEnabled(issue){
 const monitor=issue?.monitor;
 return monitor?.enabled===true&&!monitor.parentEditionId;
}
export function monitorCandidateIds(issues,year){
 const key=String(year),ids=[];
 for(const issue of eachIssue(issues)){
  if(coverYearKey(issue)!==key||explicitlyEnabled(issue)||issue?.monitored===true)continue;
  const id=issueId(issue);
  if(id&&!ids.includes(id))ids.push(id);
 }
 return ids;
}
export function yearGroupSelection(issues,year){
 const key=String(year);
 return {year:key,issueIds:issueIdsForYear(issues,key),searchIssueIds:searchEligibleIssueIds(issues,key),enableIssueIds:monitorCandidateIds(issues,key),retainsExistingFiles:true,keepsOutsideYearOptOuts:true};
}
export function yearMonitorPlan(issues,year){return yearGroupSelection(issues,year);}
