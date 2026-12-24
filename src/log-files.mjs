import path from 'node:path';
import {lstat,open,readdir,unlink} from 'node:fs/promises';

const fail=(status,code)=>Object.assign(Error(code),{status,code});
const named=/^[A-Za-z0-9][A-Za-z0-9._-]{0,119}\.log$/;
// The log files Magarr writes into its own runtime folder, for System > Log Files as in Sonarr: list, download, clear.
// Only plain files directly in that folder whose name ends in .log are ever listed, read or removed.
export class LogFiles{
 constructor({directory,inspect=lstat,remove=unlink}){Object.assign(this,{directory:path.resolve(directory),inspect,remove});}
 async list(){
  const names=await readdir(this.directory).catch(error=>{if(error.code==='ENOENT')return [];throw error;}),items=[];
  for(const name of names){
   if(!named.test(name))continue;
   const info=await this.inspect(path.join(this.directory,name)).catch(()=>null);
   if(!info||!info.isFile()||info.isSymbolicLink())continue;
   items.push({name,size:info.size,lastWriteTime:new Date(info.mtimeMs).toISOString()});
  }
  return {items:items.sort((a,b)=>a.lastWriteTime<b.lastWriteTime?1:a.lastWriteTime>b.lastWriteTime?-1:a.name.localeCompare(b.name))};
 }
 async file(name){
  if(typeof name!=='string'||!named.test(name))throw fail(400,'invalid_log_file');
  const item=(await this.list()).items.find(entry=>entry.name===name);
  if(!item)throw fail(404,'not_found');
  return {...item,path:path.join(this.directory,name)};
 }
 // The text of a log file. A very large file gives its last 16 MiB, where the newest lines are.
 async read(name,limit=16*1024*1024){
  const item=await this.file(name),handle=await open(item.path,'r');
  try{const size=(await handle.stat()).size,length=Math.min(size,limit),bytes=Buffer.alloc(length);await handle.read(bytes,0,length,size-length);return {...item,bytes};}finally{await handle.close();}
 }
 // A file that is being written to cannot be removed on Windows; it is kept and counted.
 async clear(){
  let deleted=0,kept=0;
  for(const item of (await this.list()).items){try{await this.remove(path.join(this.directory,item.name));deleted++;}catch(error){if(error?.code==='ENOENT')deleted++;else kept++;}}
  return {deleted,kept};
 }
}
