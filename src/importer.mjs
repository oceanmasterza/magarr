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
export async function sha256(filename) { const hash=createHash('sha256');for await(const part of createReadStream(filename,{highWaterMark:1048576}))hash.update(part);return hash.digest('hex'); }

// Path equality is not file identity: an existing hard link would let library edits
// change the seeding original. BigInt preserves full Windows file IDs.
export async function assertSeparateCopy(source,destination){
  const [original,copy]=await Promise.all([stat(source,{bigint:true}),lstat(destination,{bigint:true})]);
  if(!copy.isFile()||original.dev===copy.dev&&original.ino===copy.ino)throw refusal('destination_not_separate','Unsafe existing destination: not a separate regular file',409);
}

export async function sourceFile(root,relative) {
  if(path.isAbsolute(relative) || relative.split(/[\\/]/).some(p=>p==='..' || p==='.' || p===''))throw new Error('Unsafe source file path');
  const base=await realpath(root), resolved=await realpath(path.resolve(base,relative));
  if(!isWithin(base,resolved))throw new Error('Source escapes download root');
  const info=await stat(resolved);if(!info.isFile())throw new Error('Source is not a regular file');
  return resolved;
}

// A refused file carries a status and a code, so every import path can say why it was refused.
export const refusal=(code,message,status=422)=>Object.assign(new Error(message),{status,code});
// Windows programs without long-path support open a path of 260 characters or more only in this form.
export function programPath(filename){
  if(process.platform!=='win32'||filename.length<248||filename.startsWith('\\\\?\\'))return filename;
  return filename.startsWith('\\\\')?'\\\\?\\UNC\\'+filename.slice(2):'\\\\?\\'+filename;
}
export async function inspectPdf(filename,pdfinfo,{run=exec}={}) {
  const handle=await open(filename,'r');let header=Buffer.alloc(8),read=0;
  try {read=(await handle.read(header,0,8,0)).bytesRead;}finally{await handle.close();}
  if(!read)throw refusal('file_empty','File is not a PDF: it is empty');
  if(!header.toString('ascii').startsWith('%PDF-'))throw refusal('not_a_pdf','File is not a PDF');
  if(!pdfinfo)throw Object.assign(new Error('PDF inspection executable is not configured'),{status:409,code:'pdf_inspector_missing'});
  let stdout,stderr;
  try{({stdout,stderr}=await run(pdfinfo,[programPath(filename)],{windowsHide:true,timeout:30000,maxBuffer:1024*1024}));}
  catch(error){
    if(error?.code==='ENOENT')throw Object.assign(new Error('PDF inspection executable is not configured'),{status:409,code:'pdf_inspector_missing'});
    if(/Incorrect password/i.test(String(error?.stderr||'')))throw refusal('pdf_password_protected','Encrypted PDF requires a password');
    throw refusal('pdf_unreadable','PDF page count could not be verified');
  }
  const pages=Number(stdout.match(/^Pages:\s+(\d+)/m)?.[1]);
  if(!pages&&/Incorrect password/i.test(String(stderr||'')))throw refusal('pdf_password_protected','Encrypted PDF requires a password');
  if(!pages || !Number.isInteger(pages))throw refusal('pdf_unreadable','PDF page count could not be verified');
  // A PDF that opens without a password is a complete magazine; its print or copy restrictions do not matter to a copy.
  return {pages,pdfVersion:stdout.match(/^PDF version:\s+(\S+)/m)?.[1] || null,...(/^Encrypted:\s+yes/m.test(stdout)?{encrypted:true}:{})};
}

// Staging files are the importer's own: only this exact name pattern is ever cleaned up, and never one
// that a copy in this process is still writing.
const stagingName=/^\.magarr-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.partial$/,activeStaging=new Set();
export async function removeLeftoverStaging(directory){
  let names;try{names=await readdir(directory);}catch{return;}
  for(const name of names){const file=path.join(directory,name);if(!stagingName.test(name)||activeStaging.has(file))continue;try{const info=await lstat(file);if(info.isFile()&&!info.isSymbolicLink())await unlink(file);}catch{}}
}
const isFileError=error=>!error?.status&&typeof error?.code==='string'&&/^(?:E[A-Z]+|UNKNOWN)$/.test(error.code);
// What a failed file operation means to the user, by the side it happened on. The file system's own code is
// kept as the cause; the message never carries a path.
export function storageRefusal(error,side){
  if(!isFileError(error))return error;
  const code=error.code,denied=['EACCES','EPERM','EROFS'].includes(code);
  const made=side==='source'
    ?(['ENOENT','ENOTDIR'].includes(code)?refusal('file_not_found','Source file is missing',404):code==='EBUSY'||denied?refusal('source_locked','Source file is in use or not readable',423):refusal('file_unreadable','Source file could not be read',400))
    :(['ENOSPC','EDQUOT','EFBIG'].includes(code)?refusal('library_disk_full','Library drive is full',507):denied?refusal('library_not_writable','Library folder is not writable',403):code==='ENAMETOOLONG'?refusal('library_path_too_long','Library path is too long',400):code==='EEXIST'?Object.assign(refusal('destination_conflict','Destination collision: existing library file differs',409),{exists:true}):refusal('library_unavailable','Library folder is not available',503));
  return Object.assign(made,{cause:error});
}
const onSource=work=>work().catch(error=>{throw storageRefusal(error,'source');});
const onLibrary=work=>work().catch(error=>{throw storageRefusal(error,'library');});
const discard=async staging=>{try{await unlink(staging);}catch{}};
export async function verifiedCopy({source, destination, libraryRoot, inspect,expectedSha256,minimumFreeSpaceMiB=1024,getSpace=statfs,publish=link,rename=renameFile,copy=copyFile,onPhase=()=>{}}) {
  const root=await onLibrary(async()=>{await mkdir(libraryRoot,{recursive:true});return realpath(libraryRoot);}), target=path.resolve(destination);
  if(!isWithin(root,target))throw refusal('invalid_library_destination','Destination escapes library root',400);
  const sourceReal=await onSource(()=>realpath(source));if(sourceReal===target)throw refusal('source_is_library_copy','Source and destination must differ',409);
  const before=await onSource(()=>stat(sourceReal));
  if(!before.isFile())throw refusal('source_not_a_file','Source is not a regular file',400);
  // Tells a waiting screen what is happening: checking the file, copying it, verifying the copy.
  onPhase({phase:'checking',size:before.size});
  const inspection=await onSource(()=>inspect(sourceReal));const sourceHash=await onSource(()=>sha256(sourceReal));
  if(expectedSha256!==undefined&&sourceHash!==expectedSha256)throw refusal('preview_changed','Reviewed source changed; inspect again',409);
  const parent=await onLibrary(async()=>{await mkdir(path.dirname(target),{recursive:true});return realpath(path.dirname(target));});
  if(parent!==root&&!isWithin(root,parent))throw refusal('invalid_library_destination','Destination parent escapes library root',400);
  let exists=false;try{await lstat(target);exists=true;}catch(error){if(error.code!=='ENOENT')throw storageRefusal(error,'library');}
  if(exists) {
    await assertSeparateCopy(sourceReal,target);
    const targetReal=await onLibrary(()=>realpath(target));if(!isWithin(root,targetReal)||targetReal===sourceReal)throw refusal('destination_not_separate','Unsafe existing destination',409);
    if(await onLibrary(()=>sha256(targetReal))!==sourceHash)throw refusal('destination_conflict','Destination collision: existing library file differs',409);
    const after=await onSource(()=>stat(sourceReal));
    if(before.size!==after.size||before.mtimeMs!==after.mtimeMs||before.ino!==after.ino||await onSource(()=>sha256(sourceReal))!==sourceHash)throw refusal('source_changed_during_copy','Source changed during copy verification',409);
    await assertSeparateCopy(sourceReal,target);
    return {source:sourceReal,destination:targetReal,sha256:sourceHash,size:before.size,...inspection,alreadyImported:true};
  }
  // Copy into a new staging file. The source is only ever opened for reading.
  await removeLeftoverStaging(parent);
  const staging=path.join(parent,`.magarr-${randomUUID()}.partial`);activeStaging.add(staging);
  let release=()=>{};
  try{
  release=await reserveCopySpace(parent,before.size,minimumFreeSpaceMiB,getSpace).catch(error=>{throw storageRefusal(error,'library');});
  // A copy that stops part-way (full disk, share gone) leaves nothing behind: the staging file is this call's own.
  onPhase({phase:'copying',size:before.size});
  try{await copy(sourceReal,staging,constants.COPYFILE_EXCL);}
  catch(error){await discard(staging);const sourceGone=await stat(sourceReal).then(()=>false,()=>true);throw storageRefusal(error,sourceGone?'source':'library');}
  onPhase({phase:'verifying',size:before.size});
  const copyHash=await onLibrary(()=>sha256(staging)), after=await onSource(()=>stat(sourceReal));
  if(copyHash!==sourceHash||before.size!==after.size||before.mtimeMs!==after.mtimeMs||await onSource(()=>sha256(sourceReal))!==sourceHash)throw refusal('source_changed_during_copy','Source changed or copy checksum mismatch; retained staging for diagnosis',409);
  // The hardlink is staging -> final COPY, never source -> destination. link fails if final exists.
  try{await publish(staging,target);}
  catch(error){
    if(error?.code==='EEXIST'){await unlink(staging);throw storageRefusal(error,'library');}
    // No hard links on this volume (exFAT, some NAS shares): publish the verified staging file with an
    // exclusive copy instead. Only a file this call created is ever removed.
    let taken=true;try{await lstat(target);}catch(missing){if(missing.code!=='ENOENT'){await unlink(staging);throw storageRefusal(missing,'library');}taken=false;}
    if(taken){await unlink(staging);throw Object.assign(refusal('destination_conflict','Destination collision: existing library file differs',409),{exists:true});}
    // Move the verified staging file (Magarr's own copy, never the download) into place. A crash leaves the
    // staging name or the complete file, never a partial file under the final name.
    await onLibrary(()=>rename(staging,target));
    return {source:sourceReal,destination:target,sha256:sourceHash,size:before.size,...inspection,alreadyImported:false};
  }
  if(!isWithin(root,staging))throw new Error('Unsafe staging cleanup path');
  await unlink(staging);
  return {source:sourceReal,destination:target,sha256:sourceHash,size:before.size,...inspection,alreadyImported:false};
  }finally{activeStaging.delete(staging);release();}
}
