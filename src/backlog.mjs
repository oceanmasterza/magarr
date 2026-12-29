import {issueReleased,localDate} from '../web/issue-order.mjs';
// An issue whose date is still to come is marked released:false, so Wanted lists only what is out.
export function buildBacklog({issues,editions,publications,jobs,monitors,publicationMonitors=[],today=localDate()}){
  const byEdition=new Map(editions.map(item=>[item.id,item]));
  const byPublication=new Map(publications.map(item=>[item.id,item]));
  const byIssue=new Map(monitors.map(item=>[item.issueId,item]));
  const parents=new Map(publicationMonitors.map(parent=>[parent.editionId,{
    ...parent,
    selected:Array.isArray(parent.selectedIssueIds)?new Set(parent.selectedIssueIds):null,
    baseline:Array.isArray(parent.baselineIds)?new Set(parent.baselineIds):null
  }]));
  const jobsByIssue=Map.groupBy(jobs,job=>job.issueId);
  return issues.map(issue=>{
    const edition=byEdition.get(issue.document.editionId),publication=byPublication.get(edition?.document.publicationId);
    const acquisitions=jobsByIssue.get(issue.id)||[],monitor=byIssue.get(issue.id);
    const parent=parents.get(monitor?.parentEditionId);
    const inheritedEnabled=!!parent?.enabled&&parent.revision===monitor?.parentRevision&&
      (parent.selected?parent.selected.has(issue.id):parent.mode==='all'||parent.mode==='future'&&!!parent.baseline&&!parent.baseline.has(issue.id));
    const monitored=monitor?.enabled===true&&(!monitor.parentEditionId||inheritedEnabled);
    const imported=acquisitions.filter(j=>j.state==='imported'&&j.import?.sha256);
    const pending=acquisitions.some(j=>['prepared','submitting','downloading','importing'].includes(j.state));
    // A download the user removed from its list no longer asks for attention.
    const attention=acquisitions.some(j=>!j.removedFromList&&['attention','failed','awaiting-review'].includes(j.state));
    const verified=['publisher-verified','user-verified'].includes(issue.document.status);
    // A forecast issue is wanted like a verified one; metadataStatus still says it is a forecast.
    const status=imported.length?'available':pending?'in-progress':attention?'attention':verified||issue.document.status==='forecast'?'missing':'metadata-review';
    return {issueId:issue.id,publicationId:publication?.id||null,editionId:edition?.id||null,publication:publication?.document.title||'Unknown publication',edition:edition?.document.label||'Unresolved edition',coverLabel:issue.document.coverLabel,number:issue.document.number||null,coverDate:issue.document.coverDate||null,released:issueReleased(issue,today),status,monitored,metadataStatus:issue.document.status,verifiedCopies:imported.length,distinctContents:new Set(imported.map(j=>j.import.sha256)).size,jobIds:acquisitions.map(j=>j.id)};
  });
}
