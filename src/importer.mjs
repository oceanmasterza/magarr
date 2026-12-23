import { createReadStream, constants } from 'node:fs';
import { mkdir, realpath, stat, lstat, statfs, copyFile, link, unlink, open, readdir, rename as renameFile } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
const exec = promisify(execFile);
const reservations=new Map();
export async function reserveCopySpace(directory,bytes,minimumFreeSpaceMiB=1024,getSpace=statfs){
  if(!Number.isSafeInteger(bytes)||bytes<0||!Number.isSafeInteger(minimumFreeSpaceMiB)||minimumFreeSpaceMiB<0||minimumFreeSpaceMiB>1048576)throw Error('Invalid import space policy');
  const volume=(await stat(directory)).dev,space=await getSpace(directory),available=space.bavail*space.bsize,held=reservations.get(volume)||0;
  if(!Number.isSafeInteger(available)||available<bytes+held+minimumFreeSpaceMiB*1048576)throw Error('insufficient-library-space');
  reservations.set(volume,held+bytes);let released=false;return ()=>{if(released)return;released=true;const remaining=(reservations.get(volume)||0)-bytes;if(remaining>0)reservations.set(volume,remaining);else reservations.delete(volume);};
}

export const isWithin = (root,target) => { const rel=path.relative(root,target); return rel!=='' && rel!=='..' && !rel.startsWith('..'+path.sep) && !path.isAbsolute(rel); };
export async function sha256(filename) { const hash=createHash('sha256');for await(const part of createReadStream(filename))hash.update(part);return hash.digest('hex'); }

// Path equality is not file identity: an existing hard link would let library edits
// change the seeding original. BigInt preserves full Windows file IDs.
export async function assertSeparateCopy(source,destination){
  const [original,copy]=await Promise.all([stat(source,{bigint:true}),lstat(destination,{bigint:true})]);
  if(!copy.isFile()||original.dev===copy.dev&&original.ino===copy.ino)throw Error('Unsafe existing destination: not a separate regular file');
}

export async function sourceFile(root,relative) {
  if(path.isAbsolute(relative) || relative.split(/[\\/]/).some(p=>p==='..' || p==='.' || p===''))throw new Error('Unsafe source file path');
  const base=await realpath(root), resolved=await realpath(path.resolve(base,relative));
  if(!isWithin(base,resolved))throw new Error('Source escapes download root');
  const info=await stat(resolved);if(!info.isFile())throw new Error('Source is not a regular file');
  return resolved;
}

export async function inspectPdf(filename,pdfinfo) {
  const handle=await open(filename,'r');let header=Buffer.alloc(8);
  try {await handle.read(header,0,8,0);}finally{await handle.close();}
  if(!header.toString('ascii').startsWith('%PDF-'))throw new Error('File is not a PDF');
  if(!pdfinfo)throw Object.assign(new Error('PDF inspection executable is not configured'),{status:409,code:'pdf_inspector_missing'});
  const {stdout}=await exec(pdfinfo,[filename],{windowsHide:true,timeout:30000,maxBuffer:1024*1024});
  const pages=Number(stdout.match(/^Pages:\s+(\d+)/m)?.[1]);
  if(!pages || !Number.isInteger(pages))throw new Error('PDF page count could not be verified');
  if(/^Encrypted:\s+yes/m.test(stdout))throw new Error('Encrypted PDF requires review');
  return {pages,pdfVersion:stdout.match(/^PDF version:\s+(\S+)/m)?.[1] || null};
}

// Staging files are the importer's own: only this exact name pattern is ever cleaned up, and never one
// that a copy in this process is still writing.
const stagingName=/^\.magarr-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.partial$/,activeStaging=new Set();
async function removeLeftoverStaging(directory){
  let names;try{names=await readdir(directory);}catch{return;}
  for(const name of names){const file=path.join(directory,name);if(!stagingName.test(name)||activeStaging.has(file))continue;try{const info=await lstat(file);if(info.isFile()&&!info.isSymbolicLink())await unlink(file);}catch{}}
}
export async function verifiedCopy({source, destination, libraryRoot, inspect,expectedSha256,minimumFreeSpaceMiB=1024,getSpace=statfs,publish=link,rename=renameFile}) {
  await mkdir(libraryRoot,{recursive:true});
  const root=await realpath(libraryRoot), target=path.resolve(destination);
  if(!isWithin(root,target))throw new Error('Destination escapes library root');
  const sourceReal=await realpath(source);if(sourceReal===target)throw new Error('Source and destination must differ');
  const before=await stat(sourceReal);
  if(!before.isFile())throw new Error('Source is not a regular file');
  const inspection=await inspect(sourceReal);const sourceHash=await sha256(sourceReal);
  if(expectedSha256!==undefined&&sourceHash!==expectedSha256)throw new Error('Reviewed source changed; inspect again');
  await mkdir(path.dirname(target),{recursive:true});
  const parent=await realpath(path.dirname(target));
  if(parent!==root&&!isWithin(root,parent))throw new Error('Destination parent escapes library root');
  let exists=false;try{await lstat(target);exists=true;}catch(error){if(error.code!=='ENOENT')throw error;}
  if(exists) {
    await assertSeparateCopy(sourceReal,target);
    const targetReal=await realpath(target);if(!isWithin(root,targetReal)||targetReal===sourceReal)throw new Error('Unsafe existing destination');
    if(await sha256(targetReal)!==sourceHash)throw new Error('Destination collision: existing library file differs');
    const after=await stat(sourceReal);
    if(before.size!==after.size||before.mtimeMs!==after.mtimeMs||before.ino!==after.ino||await sha256(sourceReal)!==sourceHash)throw Error('Source changed during copy verification');
    await assertSeparateCopy(sourceReal,target);
    return {source:sourceReal,destination:targetReal,sha256:sourceHash,size:before.size,...inspection,alreadyImported:true};
  }
  // Copy into a new staging file. The source is only ever opened for reading.
  await removeLeftoverStaging(parent);
  const staging=path.join(parent,`.magarr-${randomUUID()}.partial`);activeStaging.add(staging);
  const release=await reserveCopySpace(parent,before.size,minimumFreeSpaceMiB,getSpace);
  try{
  await copyFile(sourceReal,staging,constants.COPYFILE_EXCL);
  const copyHash=await sha256(staging), after=await stat(sourceReal);
  if(copyHash!==sourceHash||before.size!==after.size||before.mtimeMs!==after.mtimeMs||await sha256(sourceReal)!==sourceHash)throw new Error('Source changed or copy checksum mismatch; retained staging for diagnosis');
  // The hardlink is staging -> final COPY, never source -> destination. link fails if final exists.
  try{await publish(staging,target);}
  catch(error){
    if(error?.code==='EEXIST'){await unlink(staging);throw error;}
    // No hard links on this volume (exFAT, some NAS shares): publish the verified staging file with an
    // exclusive copy instead. Only a file this call created is ever removed.
    let taken=true;try{await lstat(target);}catch(missing){if(missing.code!=='ENOENT'){await unlink(staging);throw missing;}taken=false;}
    if(taken){await unlink(staging);throw Object.assign(new Error('Destination collision: existing library file differs'),{code:'EEXIST'});}
    // Move the verified staging file (Magarr's own copy, never the download) into place. A crash leaves the
    // staging name or the complete file, never a partial file under the final name.
    await rename(staging,target);
    return {source:sourceReal,destination:target,sha256:sourceHash,size:before.size,...inspection,alreadyImported:false};
  }
  if(!isWithin(root,staging))throw new Error('Unsafe staging cleanup path');
  await unlink(staging);
  return {source:sourceReal,destination:target,sha256:sourceHash,size:before.size,...inspection,alreadyImported:false};
  }finally{activeStaging.delete(staging);release();}
}
