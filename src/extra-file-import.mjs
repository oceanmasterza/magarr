import {readdir,readFile,writeFile,lstat,stat,link,unlink} from 'node:fs/promises';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {copyPlannedExtraFiles,planExtraFiles,validateExtraFilePolicy} from './extra-file-sidecars.mjs';

// Copies approved sibling sidecars after a library document copy. The source
// document and any existing different destination stay in place.
export async function importExtraFiles({policy,sourcePath,destinationPath}={}){
 const approved=validateExtraFilePolicy(policy??{enabled:false,extensions:[]});
 if(!approved.enabled||!approved.extensions.length)return {enabled:approved.enabled,results:[]};
 if(typeof sourcePath!=='string'||typeof destinationPath!=='string')return {enabled:true,results:[],error:'missing-path'};
 let directoryEntries;
 try{directoryEntries=(await readdir(path.dirname(sourcePath),{withFileTypes:true})).filter(entry=>entry.isFile()||entry.isSymbolicLink()).map(entry=>({name:entry.name}));}
 catch{return {enabled:true,results:[],error:'source-directory-unreadable'};}
 const {copies}=planExtraFiles({sourcePath,destinationPath,directoryEntries,policy:approved});
 const results=await copyPlannedExtraFiles({copies,readFile,lstat,stat,hash:async bytes=>createHash('sha256').update(bytes).digest('hex'),writeFileAtomic:async(file,bytes)=>{
  const temporary=path.join(path.dirname(file),'.magarr-extra-'+randomUUID()+'.partial');
  await writeFile(temporary,bytes,{flag:'wx'});
  try{await link(temporary,file);}finally{await unlink(temporary).catch(()=>{});}
 }});
 return {enabled:true,results};
}
