export const monitorModes=['all','future','missing','existing','latest','first','none'];
// A forecast issue is an estimated cover period nobody has verified. It can be wanted and searched for,
// and is never reported as verified.
export const monitorableIssueStatuses=['publisher-verified','user-verified','forecast'];
export const monitorIssueKinds=['regular','special','supplement','combined'];
export function normalizeMonitorIssueKinds(value=['regular']){if(!Array.isArray(value)||!value.length||value.length>4||new Set(value).size!==value.length||value.some(kind=>!monitorIssueKinds.includes(kind)))throw Error('Invalid monitor issue kinds');return monitorIssueKinds.filter(kind=>value.includes(kind));}
export function selectMonitoredIssues(parent,issues,jobs=[]){
 const kinds=normalizeMonitorIssueKinds(parent.issueKinds),eligible=issues.filter(i=>i.document.editionId===parent.editionId&&monitorableIssueStatuses.includes(i.document.status)&&kinds.includes(i.document.kind));
 const owned=new Set(jobs.filter(j=>j.state==='imported').map(j=>j.issueId));
 if(parent.mode==='none')return [];
 if(parent.mode==='future'){const baseline=new Set(parent.baselineIds);return eligible.filter(i=>!baseline.has(i.id)).map(i=>i.id);}
 if(parent.mode==='missing')return eligible.filter(i=>!owned.has(i.id)).map(i=>i.id);
 if(parent.mode==='existing')return eligible.filter(i=>owned.has(i.id)).map(i=>i.id);
 if(['latest','first'].includes(parent.mode)){
  // Cover dates are not release dates. Never invent ordering from a free-text label.
  const dated=eligible.filter(i=>/^\d{4}(?:-\d{2}){1,2}$/.test(i.document.coverDate||''));
  const numbered=eligible.filter(i=>/^\d+$/.test(i.document.number||''));
  if(!eligible.length)return [];
  // These modes mean first/latest among known cover periods, never an assertion
  // about the whole publication. Undated records remain visible but excluded.
  if(dated.length){
   const periods=dated.map(issue=>{const date=issue.document.coverDate,[year,month]=date.split('-').map(Number);return {issue,start:date.length===7?date+'-01':date,end:date.length===7?date+'-'+String(new Date(Date.UTC(year,month,0)).getUTCDate()).padStart(2,'0'):date};});
   // Month-only and day dates can be compared only when their intervals do not
   // overlap. Ties never choose an arbitrary metadata ID.
   const selected=periods.filter(candidate=>periods.every(other=>other===candidate||(parent.mode==='first'?candidate.end<other.start:candidate.start>other.end)));
   return selected.length===1?[selected[0].issue.id]:[];
  }
  // Number fallback is valid only when no dates exist and volume numbering agrees.
  const byNumber=!dated.length&&numbered.length===eligible.length&&new Set(numbered.map(i=>i.document.volume||'')).size===1&&numbered.every(i=>Number.isSafeInteger(Number(i.document.number)));
  if(!byNumber)return [];
  const value=i=>Number(i.document.number),ordered=[...eligible].sort((a,b)=>value(a)<value(b)?-1:value(a)>value(b)?1:0),selected=ordered[parent.mode==='first'?0:ordered.length-1];
  return eligible.filter(i=>value(i)===value(selected)).length===1?[selected.id]:[];
 }
 return eligible.map(i=>i.id);
}
export function monitorSelectionDiagnostics(parent,issues,selectedIssueIds){
 if(!['first','latest'].includes(parent.mode))return null;
 const kinds=normalizeMonitorIssueKinds(parent.issueKinds),eligible=issues.filter(i=>i.document.editionId===parent.editionId&&monitorableIssueStatuses.includes(i.document.status)&&kinds.includes(i.document.kind)),dated=eligible.filter(i=>/^\d{4}(?:-\d{2}){1,2}$/.test(i.document.coverDate||''));
 return {scope:dated.length?'known-cover-periods':'consistent-issue-numbers',excludedUndated:dated.length?eligible.length-dated.length:0,selectionUncertain:eligible.length>0&&!selectedIssueIds.length,notice:dated.length?'Selects among known cover periods only; undated issues are excluded. Overlapping periods do not establish first/latest order.':'Without dates, selection requires complete consistent numbering within one volume; ties are not resolved arbitrarily.'};
}
