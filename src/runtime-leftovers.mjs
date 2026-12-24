import {lstat,readdir,unlink} from 'node:fs/promises';
import path from 'node:path';

// Every start as a service or in the background opens new output files in runtime/, and every background stop
// leaves a record. Nothing else removes them. The newest of each kind stay: Sonarr keeps 50 log files.
const runFiles=[/^service-\d{8}-\d{6}-[a-f0-9]{32}\.log$/,/^background-[a-f0-9]{32}\.stdout\.log$/,/^background-[a-f0-9]{32}\.stderr\.log$/,/^background-stopped-[a-f0-9]{32}\.json$/];
// A save writes <name>.<uuid>.tmp and renames it (private-json.mjs). One that is an hour old belongs to a run that was cut off.
const temporary=/\.[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}\.tmp$/;

export async function pruneRunFiles(root,{keep=50,clock=Date.now}={}){
 const runtime=path.join(root,'runtime');let removed=0;
 const list=async directory=>{
  const files=[];let names;try{names=await readdir(directory);}catch(error){if(error.code==='ENOENT')return files;throw error;}
  for(const name of names){if(!temporary.test(name)&&!runFiles.some(kind=>kind.test(name)))continue;try{const info=await lstat(path.join(directory,name));if(info.isFile()&&!info.isSymbolicLink())files.push({name,file:path.join(directory,name),modified:info.mtimeMs});}catch{/* gone meanwhile */}}
  return files;
 };
 // A file that is still open (the output of this run, or of another copy) cannot be removed on Windows and stays.
 const remove=async entry=>{try{await unlink(entry.file);removed++;}catch{/* in use */}};
 const top=await list(runtime);
 for(const kind of runFiles)for(const entry of top.filter(entry=>kind.test(entry.name)).sort((a,b)=>b.modified-a.modified).slice(keep))await remove(entry);
 for(const entry of [...top,...await list(path.join(runtime,'connection-secrets'))])if(temporary.test(entry.name)&&entry.modified<clock()-3600000)await remove(entry);
 return removed;
}
