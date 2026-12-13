import path from 'node:path';
import {validateMappings} from './path-mapping.mjs';

const fail=code=>Object.assign(Error(code),{code});

export function formatDelugeLimit(value,{integer=false}={}){
  if(value===undefined||value===null)return null;
  if(typeof value!=='number'||!Number.isFinite(value)||value<0||value>100000)throw fail('invalid_seed_policy');
  if(integer&&!Number.isInteger(value))throw fail('invalid_seed_policy');
  if(!integer&&Math.abs(value-Number(value.toFixed(4)))>1e-9)throw fail('invalid_seed_policy');
  return value;
}

export function normalizeDelugePolicy(input={}){
  const directory=input.directory??'';
  if(typeof directory!=='string'||directory.length>4096||/[\r\n\0]/.test(directory)||directory.split(/[\\/]/).includes('..'))throw fail('invalid_save_path');
  if(directory&&!(directory.startsWith('/')&&!directory.startsWith('//')?path.posix:path.win32).isAbsolute(directory))throw fail('invalid_save_path');
  const seedRatio=input.seedRatio===-1?null:formatDelugeLimit(input.seedRatio??null);
  const seedTimeMinutes=input.seedTimeMinutes===-1?null:formatDelugeLimit(input.seedTimeMinutes??null,{integer:true});
  if(input.removeCompleted!==undefined&&typeof input.removeCompleted!=='boolean')throw fail('invalid_seed_policy');
  const removeCompleted=input.removeCompleted===true;
  if(removeCompleted&&seedRatio===null&&seedTimeMinutes===null)throw fail('seed_goal_required');
  let remoteMappings=input.remoteMappings??[];
  try{remoteMappings=validateMappings(remoteMappings);}catch{throw fail('invalid_remote_mapping');}
  return {directory,seedRatio,seedTimeMinutes,removeCompleted,remoteMappings:structuredClone(remoteMappings),label:'magarr'};
}

function complete(torrent){
  const percent=Number(torrent?.progress),remaining=Number(torrent?.total_remaining);
  return remaining===0&&(percent>=100||torrent?.is_seed===true||torrent?.is_finished===true);
}

export function describeDeluge(torrent){
  const state=typeof torrent?.state==='string'?torrent.state:'';
  const done=complete(torrent);
  if(state==='Error')return {activity:'warning',paused:false,seeding:false,clientState:'Error'};
  if(state==='Paused')return {activity:'paused',paused:true,seeding:done,clientState:'Paused'};
  if(state==='Seeding')return {activity:'seeding',paused:false,seeding:true,clientState:'Seeding'};
  if(state==='Downloading'||state==='Moving'||state==='Allocating')return {activity:'downloading',paused:false,seeding:false,clientState:state};
  if(state==='Checking')return {activity:'queued',paused:false,seeding:false,clientState:'Checking'};
  // Auto-managed pauses are reported as Queued. A finished queued torrent has stopped seeding.
  if(state==='Queued')return done?{activity:'paused',paused:true,seeding:true,clientState:'Queued'}:{activity:'queued',paused:false,seeding:false,clientState:'Queued'};
  return {activity:'unknown',paused:false,seeding:false,clientState:state||'unknown'};
}

export function delugeGoalsMet(torrent){
  if(!torrent||typeof torrent!=='object')return false;
  const ratioConfigured=torrent.stop_at_ratio===true&&Number.isFinite(Number(torrent.stop_ratio))&&Number(torrent.stop_ratio)>=0;
  const minutes=torrent.seedTimeMinutes;
  const timeConfigured=minutes!==null&&minutes!==undefined&&Number.isFinite(Number(minutes))&&Number(minutes)>=0;
  if(!ratioConfigured&&!timeConfigured)return false;
  const ratio=Number(torrent.ratio);
  const ratioReached=ratioConfigured&&Number.isFinite(ratio)&&ratio>=0&&ratio+1e-9>=Number(torrent.stop_ratio);
  const timeReached=timeConfigured&&Number.isFinite(Number(torrent.seeding_time))&&Number(torrent.seeding_time)+1e-9>=Number(minutes)*60;
  return ratioReached||timeReached;
}

export function decideDelugeRemoval(policy,torrent){
  if(!policy?.removeCompleted)return 'retain';
  if(!torrent||typeof torrent!=='object')return 'wait';
  if(torrent.label!=='magarr')return 'refuse';
  if(!(Number(torrent.progress)===1&&Number(torrent.amount_left)===0))return 'wait';
  if(torrent.activity==='warning'||torrent.activity==='downloading'||torrent.activity==='queued'||torrent.activity==='unknown'||!torrent.seeding)return 'wait';
  return delugeGoalsMet(torrent)?'remove':'wait';
}
