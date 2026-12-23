import {childRecords} from './metadata-store.mjs';
const normalized=value=>String(value||'').normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
export const ownedIssueIds=jobs=>new Set((jobs?.all?.()||[]).filter(j=>j.state==='imported'&&j.import?.sha256).map(j=>j.issueId));
// Pass `owned` when checking several editions, so the jobs are read once.
export function editionCompletion(metadata,jobs,editionId,owned=ownedIssueIds(jobs)){
 const issues=childRecords(metadata,'issue',[editionId]);
 const missing=issues.filter(i=>!owned.has(i.id));
 return {knownIssues:issues.length,ownedIssues:issues.length-missing.length,missingIssues:missing.length,complete:issues.length>0&&missing.length===0};
}
export function completedTitle(metadata,jobs,query,mappings=[]){
 if(!metadata||!jobs)return null;
 const key=normalized(query),publication=metadata.list('publication').find(p=>[p.document.title,...(p.document.aliases||[])].some(t=>normalized(t)===key));
 if(!publication)return null;
 const editions=childRecords(metadata,'edition',[publication.id]),owned=ownedIssueIds(jobs);
 if(!editions.length||!editions.every(e=>{const bindings=mappings.filter(m=>m.editionId===e.id);if(bindings.some(m=>m.completed))return true;if(bindings.some(m=>m.followNewIssues))return false;return editionCompletion(metadata,jobs,e.id,owned).complete;}))return null;
 return {publication,editions,issues:childRecords(metadata,'issue',editions.map(e=>e.id))};
}
