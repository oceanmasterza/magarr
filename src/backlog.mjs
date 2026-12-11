export function buildBacklog({issues,editions,publications,jobs,monitors,publicationMonitors=[]}){
  return issues.map(issue=>{
    const edition=editions.find(e=>e.id===issue.document.editionId),publication=publications.find(p=>p.id===edition?.document.publicationId);
    const acquisitions=jobs.filter(j=>j.issueId===issue.id),monitor=monitors.find(m=>m.issueId===issue.id);
    const parent=monitor?.parentEditionId?publicationMonitors.find(p=>p.editionId===monitor.parentEditionId):null;
    const inheritedEnabled=!!parent?.enabled&&parent.revision===monitor?.parentRevision&&(Array.isArray(parent.selectedIssueIds)?parent.selectedIssueIds.includes(issue.id):parent.mode==='all'||parent.mode==='future'&&Array.isArray(parent.baselineIds)&&!parent.baselineIds.includes(issue.id));
    const monitored=monitor?.enabled===true&&(!monitor.parentEditionId||inheritedEnabled);
    const imported=acquisitions.filter(j=>j.state==='imported'&&j.import?.sha256);
    const pending=acquisitions.some(j=>['prepared','submitting','downloading','importing'].includes(j.state));
    const attention=acquisitions.some(j=>['attention','failed'].includes(j.state));
    const verified=['publisher-verified','user-verified'].includes(issue.document.status);
    const status=imported.length?'available':pending?'in-progress':attention?'attention':verified?'missing':'metadata-review';
    return {issueId:issue.id,publicationId:publication?.id||null,editionId:edition?.id||null,publication:publication?.document.title||'Unknown publication',edition:edition?.document.label||'Unresolved edition',coverLabel:issue.document.coverLabel,number:issue.document.number||null,status,monitored,metadataStatus:issue.document.status,verifiedCopies:imported.length,distinctContents:new Set(imported.map(j=>j.import.sha256)).size,jobIds:acquisitions.map(j=>j.id)};
  });
}
