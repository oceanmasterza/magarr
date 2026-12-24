// The link or request of a queued direct or IRC download is kept so the download can be resumed or retried.
// Records of downloads that are finished, or that no longer exist, are dropped so the file stays small.
export const sourceRecordLimit=500;
const finished=new Set(['completed','awaiting-review','importing','imported']),stopped=new Set(['failed','cancelled']);
export function pruneSources(sources,jobs,{keep=null,limit=sourceRecordLimit}={}){
 const kept=[];
 for(const [id,value] of Object.entries(sources||{})){const job=id===keep?{state:'queued'}:jobs.get(id);if(job&&!finished.has(job.state))kept.push([id,value,stopped.has(job.state)]);}
 // Over the limit, the oldest failed or cancelled downloads lose their record first. One that is waiting or running never does.
 let extra=kept.length-limit;
 return Object.fromEntries(kept.filter(([,,idle])=>!(idle&&extra-->0)).map(([id,value])=>[id,value]));
}
