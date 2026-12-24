import {DatabaseSync} from 'node:sqlite';
import {readFileSync,writeFileSync,rmSync} from 'node:fs';
// A held SQLite transaction provides OS-backed ownership and is released on process exit/crash.
// It is separate from the application databases so normal job writes remain available.
// Windows drops the file lock with the owning process, so a dead owner never blocks the
// next start. The owner record beside the lock is a diagnostic only and is never trusted
// as the lock.

// 76 tells a launcher or the service host that this runtime already has a live owner.
// It is a refusal, not a crash: nothing is restarted and no other process is stopped.
export const instanceOwnedExitCode=76;
const ownerFile=filename=>filename+'.owner.json';
const alive=pid=>{try{process.kill(pid,0);return true;}catch(error){return error.code==='EPERM';}};
const lockError=(code,message,extra={})=>Object.assign(new Error(message),{code,...extra});

// The recorded owner, only while that process still exists.
export function readInstanceOwner(filename){
  try{
    const owner=JSON.parse(readFileSync(ownerFile(filename),'utf8'));
    if(!Number.isInteger(owner?.pid)||owner.pid<1||!alive(owner.pid))return null;
    return {pid:owner.pid,mode:typeof owner.mode==='string'?owner.mode.slice(0,40):null,startedAt:typeof owner.startedAt==='string'?owner.startedAt.slice(0,40):null};
  }catch{return null;}
}
export function acquireInstanceLock(filename,{owner={},log=console.error,retried=false}={}){
  let db;
  try{db=new DatabaseSync(filename);}
  catch(cause){throw lockError('instance_lock_unavailable','The Magarr ownership lock is unavailable; no instance was started',{cause});}
  try{db.exec('PRAGMA busy_timeout=0; CREATE TABLE IF NOT EXISTS owner(singleton INTEGER PRIMARY KEY); BEGIN EXCLUSIVE;');}
  catch(cause){
    db.close();
    // The lock file holds no data. One that is no longer a database (11, 26, or a header no SQLite wrote) cannot
    // be held by a live owner, whose lock would have answered busy before the content was read, so it is made again.
    if(!retried&&([11,26].includes(cause?.errcode&0xff)||/unsupported file format/.test(String(cause?.message)))){
      let removed=false;try{rmSync(filename);removed=true;}catch{/* still held or not removable: reported below */}
      if(removed){for(const part of ['-journal','-wal','-shm'])try{rmSync(filename+part,{force:true});}catch{/* not there */}log('The ownership lock file was damaged and has been made again.');return acquireInstanceLock(filename,{owner,log,retried:true});}
    }
    // SQLITE_BUSY (5) means another live process holds the transaction.
    if((cause?.errcode&0xff)!==5)throw lockError('instance_lock_unavailable','Another Magarr instance owns this runtime, or the ownership lock is unavailable',{cause});
    const current=readInstanceOwner(filename);
    const who=current?` (PID ${current.pid}${current.mode?', '+current.mode:''}${current.startedAt?', started '+current.startedAt:''})`:'';
    throw lockError('instance_locked','Another Magarr instance owns this runtime'+who,{owner:current,cause});
  }
  // Replaces any record a dead owner left behind.
  try{writeFileSync(ownerFile(filename),JSON.stringify({pid:process.pid,mode:typeof owner.mode==='string'?owner.mode:'user',startedAt:new Date().toISOString()}));}
  catch{try{rmSync(ownerFile(filename),{force:true});}catch{}}
  let released=false;
  return ()=>{
    if(released)return;released=true;
    try{if(readInstanceOwner(filename)?.pid===process.pid)rmSync(ownerFile(filename),{force:true});}catch{}
    try{db.exec('ROLLBACK');}finally{db.close();}
  };
}
// Startup guard. A second copy says who owns the runtime and leaves with instanceOwnedExitCode.
// Sonarr's SingleInstancePolicy ends a second copy the same way: a log line, no stack trace.
export function acquireInstanceLockOrExit(filename,{owner,log=console.error,exit=process.exit}={}){
  try{return acquireInstanceLock(filename,{owner});}
  catch(error){
    if(error.code!=='instance_locked')throw error;
    log(error.message+'. This second copy is exiting. Nothing was stopped or changed.');
    return exit(instanceOwnedExitCode);
  }
}
