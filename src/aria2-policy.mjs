import path from 'node:path';
import {validateMappings} from './path-mapping.mjs';

const fail=code=>Object.assign(Error(code),{code});
const norm=value=>String(value||'').replace(/[\\/]+$/,'');

export function formatAria2Ratio(value){
  if(value===undefined||value===null)return null;
  if(typeof value!=='number'||!Number.isFinite(value)||value<0||value>100000)throw fail('invalid_seed_policy');
  if(Math.abs(value-Number(value.toFixed(4)))>1e-9)throw fail('invalid_seed_policy');
  return value===0?'0.0':String(Number(value.toFixed(4)));
}

export function formatAria2Minutes(value){
  if(value===undefined||value===null)return null;
  if(typeof value!=='number'||!Number.isInteger(value)||value<0||value>100000)throw fail('invalid_seed_policy');
  return String(value);
}

// Aria2's seed-ratio 0.0 means "seed regardless of ratio", the opposite of a
// Magarr ratio goal of 0. A zero goal is expressed with seed-time 0, which
// stops seeding when the download completes.
export function aria2SeedOptions(policy){
  const ratio=policy?.seedRatio??null,minutes=policy?.seedTimeMinutes??null;
  const options={'seed-ratio':ratio===null||ratio===0?'0.0':formatAria2Ratio(ratio)};
  if(ratio===0||minutes===0)options['seed-time']='0';
  else if(minutes!==null)options['seed-time']=formatAria2Minutes(minutes);
  return options;
}

export function normalizeAria2Policy(input={}){
  const directory=input.directory??'';
  if(typeof directory!=='string'||directory.length>4096||/[\r\n\0]/.test(directory)||directory.split(/[\\/]/).includes('..'))throw fail('invalid_save_path');
  if(directory&&!(directory.startsWith('/')&&!directory.startsWith('//')?path.posix:path.win32).isAbsolute(directory))throw fail('invalid_save_path');
  const seedRatio=input.seedRatio===-1?null:input.seedRatio??null;
  const seedTimeMinutes=input.seedTimeMinutes===-1?null:input.seedTimeMinutes??null;
  if(seedRatio!==null)formatAria2Ratio(seedRatio);
  if(seedTimeMinutes!==null)formatAria2Minutes(seedTimeMinutes);
  if(input.removeCompleted!==undefined&&typeof input.removeCompleted!=='boolean')throw fail('invalid_seed_policy');
  const removeCompleted=input.removeCompleted===true;
  if(removeCompleted&&seedRatio===null&&seedTimeMinutes===null)throw fail('seed_goal_required');
  let remoteMappings=input.remoteMappings??[];
  try{remoteMappings=validateMappings(remoteMappings);}catch{throw fail('invalid_remote_mapping');}
  return {directory,seedRatio,seedTimeMinutes,removeCompleted,remoteMappings:structuredClone(remoteMappings)};
}

export function describeAria2(download){
  const status=typeof download?.status==='string'?download.status:'';
  const total=Number(download?.totalLength),done=Number(download?.completedLength);
  const complete=status==='complete'||Number.isFinite(total)&&total>0&&done===total;
  const seeder=download?.seeder===true||download?.seeder==='true';
  const torrent=typeof download?.infoHash==='string'&&/^[a-f0-9]{40}$/i.test(download.infoHash);
  const hashing=download?.verifyIntegrityPending===true||download?.verifyIntegrityPending==='true';
  if(status==='error'||Number(download?.errorCode)>0&&!['active','paused','complete','waiting'].includes(status))return {activity:'warning',paused:false,seeding:false,clientState:'error'};
  if(hashing)return {activity:'queued',paused:false,seeding:false,clientState:'checking'};
  if(status==='waiting')return {activity:'queued',paused:false,seeding:false,clientState:'waiting'};
  if(status==='paused')return {activity:'paused',paused:true,seeding:torrent&&complete,clientState:'paused'};
  if(status==='active'&&seeder&&complete)return {activity:'seeding',paused:false,seeding:true,clientState:'seeding'};
  if(status==='active')return {activity:'downloading',paused:false,seeding:false,clientState:'active'};
  if(status==='complete'&&torrent)return {activity:'paused',paused:true,seeding:true,clientState:'complete'};
  if(status==='complete')return {activity:'paused',paused:true,seeding:false,clientState:'complete'};
  return {activity:'unknown',paused:false,seeding:false,clientState:status||'unknown'};
}

export function aria2GoalsMet(download){
  if(!download||typeof download!=='object')return false;
  const ratio=download.seedRatio,minutes=download.seedTimeMinutes;
  const ratioConfigured=ratio!==null&&ratio!==undefined,timeConfigured=minutes!==null&&minutes!==undefined;
  if(!ratioConfigured&&!timeConfigured)return false;
  const complete=download.status==='complete'||Number(download.progress)===1;
  const torrent=typeof download.hash==='string'&&/^[a-f0-9]{40}$/i.test(download.hash);
  if(!torrent){
    if(!complete)return false;
    if(ratioConfigured&&ratio>0||timeConfigured&&minutes>0)return false;
    return ratio===0||minutes===0;
  }
  const ratioReached=ratioConfigured&&Number.isFinite(Number(download.ratio))&&Number(download.ratio)+1e-9>=ratio;
  const timeReached=timeConfigured&&(minutes===0?complete:download.status==='complete');
  return ratioReached||timeReached;
}

export function directoryMatches(policy,download){
  const wanted=norm(policy?.directory),actual=norm(download?.save_path);
  return !!wanted&&!!actual&&wanted===actual;
}

export function decideAria2Removal(policy,download){
  if(!policy?.removeCompleted)return 'retain';
  if(!download||typeof download!=='object')return 'wait';
  if(!directoryMatches(policy,download))return 'refuse';
  if(!(Number(download.progress)===1&&Number(download.amount_left)===0))return 'wait';
  if(['warning','downloading','queued','unknown'].includes(download.activity))return 'wait';
  const torrent=typeof download.hash==='string'&&/^[a-f0-9]{40}$/i.test(download.hash);
  if(torrent&&!download.seeding)return 'wait';
  return aria2GoalsMet(download)?'remove':'wait';
}
