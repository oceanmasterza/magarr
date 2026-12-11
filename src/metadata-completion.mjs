const normalized=value=>String(value||'').normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
export function editionCompletion(metadata,jobs,editionId){
 const issues=metadata.list('issue').filter(i=>i.document.editionId===editionId);
 const owned=new Set((jobs?.all?.()||[]).filter(j=>j.state==='imported'&&j.import?.sha256).map(j=>j.issueId));
 const missing=issues.filter(i=>!owned.has(i.id));
 return {knownIssues:issues.length,ownedIssues:issues.length-missing.length,missingIssues:missing.length,complete:issues.length>0&&missing.length===0};
}
export function completedTitle(metadata,jobs,query,mappings=[]){
 if(!metadata||!jobs)return null;
 const key=normalized(query),publication=metadata.list('publication').find(p=>[p.document.title,...(p.document.aliases||[])].some(t=>normalized(t)===key));
 if(!publication)return null;
 const editions=metadata.list('edition').filter(e=>e.document.publicationId===publication.id);
 if(!editions.length||!editions.every(e=>{const bindings=mappings.filter(m=>m.editionId===e.id);if(bindings.some(m=>m.completed))return true;if(bindings.some(m=>m.followNewIssues))return false;return editionCompletion(metadata,jobs,e.id).complete;}))return null;
 return {publication,editions,issues:metadata.list('issue').filter(i=>editions.some(e=>e.id===i.document.editionId))};
}
