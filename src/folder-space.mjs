import path from 'node:path';
import {statfs} from 'node:fs/promises';
// An offline network share answers only after the system gives up, often 20 seconds later, and each question
// holds one of the few threads that every other file operation needs. So each folder is asked once at a time,
// nobody waits long for the answer, and a recent answer stands in while the next one is late.
const folders=new Map(),remembered=120000;
export async function folderSpace(directory,{timeoutMs=1000,probe=statfs,clock=Date.now}={}){
 let folder=folders.get(directory);if(!folder)folders.set(directory,folder={pending:null,late:false,last:null});
 if(!folder.pending)folder.pending=Promise.resolve().then(()=>probe(directory)).then(info=>({at:clock(),free:info.bavail*info.bsize,total:info.blocks*info.bsize}),()=>null).then(result=>{folder.last=result;folder.pending=null;folder.late=false;return result;});
 if(!folder.late){
  let timer;const late=Symbol(),deadline=new Promise(resolve=>{timer=setTimeout(resolve,timeoutMs,late);});
  const result=await Promise.race([folder.pending,deadline]);clearTimeout(timer);
  if(result!==late)return result&&{free:result.free,total:result.total};folder.late=true;
 }
 return folder.last&&clock()-folder.last.at<remembered?{free:folder.last.free,total:folder.last.total}:null;
}
// The disk every save goes to.
export const dataFolderSpace=root=>folderSpace(path.join(root,'runtime'));
