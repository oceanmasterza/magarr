// The recycling bin, after Sonarr's RecycleBinProvider: a library file that is deleted or replaced
// is moved to a folder the user chose, and removed from there after a number of days.
// Only library copies come here. Downloads and seeding files are never moved or deleted.

import path from 'node:path';
import {constants} from 'node:fs';
import {lstat,mkdir,rename,unlink,chmod,copyFile,utimes,rmdir} from 'node:fs/promises';
import {isWithin,sha256} from './importer.mjs';

const refuse=(status,code,message,cause)=>Object.assign(new Error(message),{status,code,cause});

// Windows refuses to delete a read-only file; a library copy made from a read-only download is one.
export async function unlinkFile(file){
  try{await unlink(file);}
  catch(error){
    if(error.code!=='EPERM'&&error.code!=='EACCES')throw error;
    await chmod(file,0o666);
    await unlink(file);
  }
}

// "name.pdf", then "name_1.pdf", "name_2.pdf": a file already in the bin is never overwritten.
async function freeName(folder,name){
  const extension=path.extname(name),stem=name.slice(0,name.length-extension.length);
  for(let count=0;count<1000;count++){
    const candidate=path.join(folder,count?stem+'_'+count+extension:name);
    try{await lstat(candidate);}catch(error){if(error.code==='ENOENT')return candidate;throw error;}
  }
  throw refuse(503,'recycle_bin_unavailable','Recycling bin holds too many files with this name');
}

// The bin and the magazine's folder inside it must be real folders, so a link placed in the bin cannot send a file elsewhere.
async function plainFolder(folder,recycleBin){
  for(const current of new Set([path.resolve(recycleBin),path.resolve(folder)])){
    const info=await lstat(current);
    if(info.isSymbolicLink()||!info.isDirectory())throw refuse(503,'recycle_bin_unavailable','Recycling bin is not a plain folder');
  }
}

// Moves one file into the bin and returns where it went. On another drive the file is copied and
// compared before the library file is removed.
export async function moveToRecycleBin({file,recycleBin,folder='',clock=Date.now,move=rename,hash=sha256}){
  let destination;
  try{
    const directory=folder?path.join(recycleBin,folder):recycleBin;
    if(directory!==recycleBin&&!isWithin(recycleBin,directory))throw refuse(503,'recycle_bin_unavailable','Recycling bin folder name is not allowed');
    await mkdir(directory,{recursive:true});
    await plainFolder(directory,recycleBin);
    destination=await freeName(directory,path.basename(file));
    try{await move(file,destination);}
    catch(error){
      if(error.code!=='EXDEV')throw error;
      await copyFile(file,destination,constants.COPYFILE_EXCL);
      if(await hash(file)!==await hash(destination)){await unlink(destination).catch(()=>{});throw refuse(503,'recycle_bin_unavailable','Recycling bin copy did not match the library file');}
      await unlinkFile(file);
    }
  }catch(error){
    if(error.status)throw error;
    throw refuse(503,'recycle_bin_unavailable','Recycling bin is not available',error);
  }
  // Cleanup counts the days from the move, not from the date the magazine was published.
  const now=new Date(clock());
  await utimes(destination,now,now).catch(()=>{});
  return destination;
}

// Removes one file Magarr put in the bin. A file that is no longer the one recorded is left alone.
export async function removeFromRecycleBin({file,size,recycleBin=null}){
  let info;
  try{info=await lstat(file);}catch(error){if(error.code==='ENOENT')return 'gone';throw error;}
  if(!info.isFile()||info.isSymbolicLink()||Number.isFinite(size)&&info.size!==size)return 'changed';
  await unlinkFile(file);
  // The magazine's folder in the bin goes too once it is empty. rmdir refuses a folder that still holds anything.
  const folder=path.dirname(file);
  if(recycleBin&&isWithin(recycleBin,folder))await rmdir(folder).catch(()=>{});
  return 'removed';
}
