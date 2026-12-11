// Include disabled and suspended configuration: it can be resumed later.
export function profileReferences(profileId,{monitors,importLists,jobs,magazineAddWorkflow}={}){
 const references=[];
 for(const [type,items] of [['issue-monitor',monitors?.list?.()||[]],['publication-monitor',monitors?.publications?.()||[]],['import-list',importLists?.status?.().items||[]]])for(const item of items)if(item.profileId===profileId)references.push({type,id:item.id||item.issueId||item.editionId});
 for(const job of jobs?.all?.()||[])if(!['imported','cancelled','canceled','rejected'].includes(job.state)&&(job.profileId===profileId||job.qualityProfile?.id===profileId))references.push({type:'acquisition',id:job.id});
 for(const [id,operation]of magazineAddWorkflow?.operations||[])if(!operation.done&&(operation.plan?.monitor?.profileId===profileId||operation.input?.profileId===profileId))references.push({type:'pending-add',id});
 return references;
}
