import {DatabaseSync} from 'node:sqlite';
import {closeSync,copyFileSync,openSync,readdirSync,readFileSync,readSync,renameSync,statSync,unlinkSync,writeFileSync} from 'node:fs';
import path from 'node:path';

// SQLITE_CORRUPT (11) and SQLITE_NOTADB (26): the file itself cannot be used. An overwritten header can also read
// as a file format no SQLite has ever written. A stored document that is not JSON is the same thing one level up.
export const damagedDatabase=error=>error instanceof SyntaxError||error?.code==='ERR_SQLITE_ERROR'&&([11,26].includes(error.errcode&0xff)||/unsupported file format/.test(String(error.message)));
const damage=()=>Object.assign(Error('database disk image is malformed'),{code:'ERR_SQLITE_ERROR',errcode:11});
const reasons={5:'in use by another program',6:'in use by another program',8:'read-only',3:'access denied',10:'disk error',13:'disk full',14:'in use by another program or access denied'};
function reason(error){
 if(/schema/i.test(String(error?.message))&&/Unsupported/.test(String(error?.message)))return 'written by a newer Magarr';
 if(error?.code==='ERR_SQLITE_ERROR')return reasons[error.errcode&0xff]||'database error';
 return {EBUSY:'in use by another program',EPERM:'access denied',EACCES:'access denied',ENOSPC:'disk full',EROFS:'read-only'}[error?.code]||'cannot be opened';
}

// What happened to data files at this start, for the health page. Kept for the life of the process.
const notices=[];
export function addRecoveryNotice(notice){notices.push({at:new Date().toISOString(),...notice});return notice;}
export function clearRecoveryNotices(){notices.length=0;}

// The header says how many pages the file holds. A file that is shorter was cut off.
function cutOff(filename,size){
 const header=Buffer.alloc(100),handle=openSync(filename,'r');
 try{if(readSync(handle,header,0,100,0)<100)return true;}finally{closeSync(handle);}
 if(header.toString('latin1',0,16)!=='SQLite format 3\0')return false;
 const pageSize=header.readUInt16BE(16)===1?65536:header.readUInt16BE(16),pages=header.readUInt32BE(28);
 // The page count is only kept up to date by SQLite versions that also write the field at 92.
 return header.readUInt32BE(24)===header.readUInt32BE(92)&&pages>0&&size<pages*pageSize;
}
// A database of a few megabytes is checked in a few milliseconds (about 6 ms for each megabyte); a truncated or
// overwritten one is found before a feature reads it. A larger file is only checked for its length.
export function checkDatabase(filename,{maxBytes=33554432}={}){
 let size;try{size=statSync(filename).size;}catch(error){if(error.code==='ENOENT')return;throw error;}
 if(!size)return;
 const db=new DatabaseSync(filename);
 try{
  db.exec('PRAGMA busy_timeout=5000');
  if(size<=maxBytes?db.prepare('PRAGMA quick_check(1)').get()?.quick_check!=='ok':cutOff(filename,size))throw damage();
  // A read-only file opens and reads; the first save would fail much later, in the middle of some other work.
  // The trial change is undone and never reaches the file.
  db.exec('BEGIN IMMEDIATE');try{db.exec('CREATE TABLE magarr_write_check(id)');}finally{db.exec('ROLLBACK');}
 }finally{db.close();}
}

// The databases Magarr cannot run without are opened as they are. One that is read-only still opens and reads,
// and every save to it fails, so that is found here and reported.
export function readOnlyStores(directory,names,{log=console.error}={}){
 return names.filter(name=>{
  try{checkDatabase(path.join(directory,name+'.sqlite'),{maxBytes:0});return false;}
  catch(error){if(error?.code!=='ERR_SQLITE_ERROR'||(error.errcode&0xff)!==8)return false;}
  log(name+'.sqlite is read-only, so changes cannot be saved.');addRecoveryNotice({kind:'read-only',file:name+'.sqlite'});return true;
 });
}

// Moves a database and its write-ahead files out of the way.
export function setAside(filename,{clock=Date.now}={}){
 const suffix='.damaged-'+clock();
 for(const part of ['','-wal','-shm','-journal'])try{renameSync(filename+part,filename+suffix+part);}catch(error){if(error.code!=='ENOENT')throw error;}
 return path.basename(filename)+suffix;
}
// Empties a database where it is, so the file keeps the permissions it was given. Nothing is kept: a copy
// would be a new file that anyone who may read the folder could read.
function emptyInPlace(filename){
 writeFileSync(filename,'');
 for(const part of ['-wal','-shm','-journal'])try{unlinkSync(filename+part);}catch(error){if(error.code!=='ENOENT')throw error;}
}

// Opens a database Magarr can run without. A damaged file is set aside and a new one started. A file that
// cannot be used for another reason (held by another program, read-only, written by a newer version) is left
// exactly as it is and the feature runs from memory until the next start. Either way the health page says so.
// With inPlace (the sign-in sessions, readable by the owner only) the damaged file is emptied and not kept.
export function openReplaceable(filename,open,{label=path.basename(filename),log=console.error,inPlace=false,clock=Date.now}={}){
 if(filename===':memory:')return open(filename);
 const file=path.basename(filename);
 const fromMemory=error=>{
  const why=reason(error);
  log(`${file} could not be opened (${why}). It was not changed. ${label} runs without its saved data until Magarr restarts.`);
  addRecoveryNotice({kind:'unavailable',file,label,reason:why});
  return open(':memory:');
 };
 try{checkDatabase(filename);return open(filename);}catch(error){
  if(!damagedDatabase(error))return fromMemory(error);
  let keptAs;try{if(inPlace)emptyInPlace(filename);else keptAs=setAside(filename,{clock});}catch(moveError){return fromMemory(moveError);}
  log(inPlace?`${file} was damaged and was emptied.`:`${file} was damaged. It was kept as ${keptAs} and a new one was started.`);
  addRecoveryNotice(inPlace?{kind:'cleared',file,label}:{kind:'replaced',file,label,keptAs});
  try{return open(filename);}catch(again){return fromMemory(again);}
 }
}

// A feature Magarr can start without must not stop the start when its settings file reads as JSON but holds
// settings the feature refuses. The file is kept and the feature starts with its default settings, as
// private-json.mjs does for a file that is not JSON.
export async function startOptional(root,file,load,{log=console.error,clock=Date.now}={}){
 try{return await load();}catch(error){
  const directory=path.join(root,'runtime','connection-secrets'),keptAs=file+'.damaged-'+clock();
  // No such file, or it cannot be moved: the failure has another cause and stays the failure.
  try{renameSync(path.join(directory,file),path.join(directory,keptAs));}catch{throw error;}
  // Still failing without the file: the file was not the cause, so it goes back.
  let loaded;try{loaded=await load();}catch{try{renameSync(path.join(directory,keptAs),path.join(directory,file));}catch{/* stays under the other name */}throw error;}
  log(`${file} holds settings Magarr cannot use. It was kept as ${keptAs} and this feature uses its default settings.`);
  addRecoveryNotice({kind:'replaced',file,keptAs});
  return loaded;
 }
}

// A scanner or a backup program can hold a file for a moment. Waits for it; after that the error names the file.
export async function waitForFile(filename,{ms=10000,pause=250,sleep=wait=>new Promise(resolve=>setTimeout(resolve,wait)),clock=Date.now,open=name=>closeSync(openSync(name,'r'))}={}){
 for(const end=clock()+ms;;){
  try{open(filename);return;}catch(error){
   if(error.code==='ENOENT')return;
   if(!['EBUSY','EPERM','EACCES'].includes(error.code)||clock()>=end)throw Object.assign(new Error(filename.replaceAll('\\','/')+' could not be read ('+reason(error)+'). It was not changed. Free it and start Magarr again.',{cause:error}),{code:error.code});
   await sleep(pause);
  }
 }
}

// settings.json and connections.json are copied at every start and every save. When the file itself cannot be read,
// the newest copy that can be read takes its place. Returns what was done, or null when the file is fine or no copy
// can be used. A file that reads but holds a setting Magarr refuses is not touched: an older copy could bring back
// an address or a port the user had moved away from.
export function restoreSavedCopy(root,kind,{log=console.error,clock=Date.now}={}){
 const directory=path.join(root,'runtime'),file=kind+'.json',filename=path.join(directory,file);
 const usable=(name,text=readFileSync(name,'utf8'))=>{try{const value=JSON.parse(text.replace(/^\uFEFF/,''));return !!value&&typeof value==='object'&&!Array.isArray(value);}catch{return false;}};
 // A file that cannot be read at all (held by another program, no permission) is not damaged and stays where it is.
 let current;try{current=readFileSync(filename,'utf8');}catch(error){if(error.code==='ENOENT')return null;throw error;}
 if(usable(filename,current))return null;
 const copy=savedCopies(directory,kind).find(match=>usable(path.join(directory,match[0])));
 if(!copy)return null;
 const keptAs=file+'.damaged-'+clock();renameSync(filename,path.join(directory,keptAs));copyFileSync(path.join(directory,copy[0]),filename);
 const savedAt=new Date(Number(copy[1])).toISOString();
 log(`${file} was damaged. It was kept as ${keptAs} and the copy saved at ${savedAt} is in use.`);
 return addRecoveryNotice({kind:'restored',file,keptAs,savedAt});
}

const savedCopies=(directory,kind)=>{try{return readdirSync(directory).map(name=>new RegExp('^'+kind+'\\.json\\.backup-(\\d{10,16})$').exec(name)).filter(Boolean).sort((a,b)=>Number(b[1])-Number(a[1]));}catch{return [];}};
// Called once the file has loaded: keeps a copy of exactly this content, so a later start has a good one to go back to,
// and removes all but the newest copies (one is made before every save).
export function keepSavedCopy(root,kind,{clock=Date.now,keep=10}={}){
 const directory=path.join(root,'runtime'),filename=path.join(directory,kind+'.json');
 try{
  const current=readFileSync(filename),copies=savedCopies(directory,kind);
  if(!copies.length||!readFileSync(path.join(directory,copies[0][0])).equals(current)){const name=kind+'.json.backup-'+clock();copyFileSync(filename,path.join(directory,name));copies.unshift([name]);}
  for(const [name] of copies.slice(keep))try{unlinkSync(path.join(directory,name));}catch{/* held by another program; removed at a later start */}
 }catch(error){if(error.code!=='ENOENT')throw error;}
}

// Main databases that exist but hold nothing at all: not a new installation, which has no such file yet.
export function emptiedStores(directory,names){return names.filter(name=>{try{return statSync(path.join(directory,name+'.sqlite')).size===0;}catch{return false;}});}

// Notices of this start, plus files set aside in the last week (by this module, the metadata cache or a
// feature's settings file), so the message survives the restart that usually follows.
export function recoveryNotices(root,{clock=Date.now,days=7}={}){
 const found=[...notices],known=new Set(found.map(notice=>notice.keptAs).filter(Boolean));
 for(const directory of [path.join(root,'runtime'),path.join(root,'runtime','connection-secrets')]){
  let names=[];try{names=readdirSync(directory);}catch{continue;}
  for(const name of names){
   const match=/^(.+\.(?:sqlite|json))\.damaged-(\d{10,16})$/.exec(name);
   if(!match||known.has(name)||clock()-Number(match[2])>days*86400000||clock()<Number(match[2]))continue;
   // settings.json and connections.json in runtime/ are never started empty: a saved copy took the place of the damaged file.
   const restored=directory===path.join(root,'runtime')&&/^(settings|connections)\.json$/.test(match[1]);
   found.push({kind:restored?'restored':'replaced',file:match[1],keptAs:name,at:new Date(Number(match[2])).toISOString()});
  }
 }
 return found;
}
