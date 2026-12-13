import path from 'node:path';
import {validateMappings} from './path-mapping.mjs';

const pausedStates=new Set(['pausedDL','stoppedDL','pausedUP','stoppedUP']);
const seedingStates=new Set(['uploading','stalledUP','queuedUP','forcedUP','checkingUP','pausedUP','stoppedUP']);
const queuedStates=new Set(['queuedDL','checkingDL','checkingUP','checkingResumeData','allocating','metaDL','forcedMetaDL']);
const warningStates=new Set(['error','missingFiles']);
const downloadingStates=new Set(['downloading','stalledDL','forcedDL','moving']);
const fail=(code)=>Object.assign(Error(code),{code});

export function describeTorrent(state){
  const value=typeof state==='string'?state:'';
  const activity=pausedStates.has(value)?'paused':seedingStates.has(value)&&value!=='checkingUP'&&!pausedStates.has(value)?'seeding':queuedStates.has(value)?'queued':warningStates.has(value)?'warning':downloadingStates.has(value)?'downloading':'unknown';
  return {activity,paused:pausedStates.has(value),seeding:seedingStates.has(value)};
}

export function formatSeedLimit(value,{integer=false}={}){
  if(value===undefined||value===null||value===-1)return '-1';
  if(typeof value!=='number'||!Number.isFinite(value)||value<0||value>100000)throw fail('invalid_seed_policy');
  if(integer&&!Number.isInteger(value))throw fail('invalid_seed_policy');
  if(!integer&&Math.abs(value-Number(value.toFixed(4)))>1e-9)throw fail('invalid_seed_policy');
  return integer?String(value):value.toFixed(4).replace(/\.?0+$/,'');
}

export function normalizeSeedPolicy(input={}){
  const directory=input.directory??'';
  if(typeof directory!=='string'||directory.length>4096||/[\r\n\0]/.test(directory)||directory.split(/[\\/]/).includes('..'))throw fail('invalid_save_path');
  if(directory&&!(directory.startsWith('/')&&!directory.startsWith('//')?path.posix:path.win32).isAbsolute(directory))throw fail('invalid_save_path');
  const seedRatio=input.seedRatio===-1?null:input.seedRatio??null;
  const seedTimeMinutes=input.seedTimeMinutes===-1?null:input.seedTimeMinutes??null;
  if(seedRatio!==null)formatSeedLimit(seedRatio);
  if(seedTimeMinutes!==null)formatSeedLimit(seedTimeMinutes,{integer:true});
  if(input.removeCompleted!==undefined&&typeof input.removeCompleted!=='boolean')throw fail('invalid_seed_policy');
  const removeCompleted=input.removeCompleted===true;
  if(removeCompleted&&seedRatio===null&&seedTimeMinutes===null)throw fail('seed_goal_required');
  let remoteMappings=input.remoteMappings??[];
  try{remoteMappings=validateMappings(remoteMappings);}catch{throw fail('invalid_remote_mapping');}
  return {directory,seedRatio,seedTimeMinutes,removeCompleted,remoteMappings:structuredClone(remoteMappings),category:'magarr',tags:'magarr'};
}

export function shareLimitParams(policy){
  return {ratioLimit:formatSeedLimit(policy?.seedRatio),seedingTimeLimit:formatSeedLimit(policy?.seedTimeMinutes,{integer:true}),inactiveSeedingTimeLimit:'-1'};
}

export function seedingGoalsMet(torrent){
  if(!torrent||typeof torrent!=='object')return false;
  const ratioLimit=Number(torrent.ratio_limit),timeLimit=Number(torrent.seeding_time_limit),ratio=Number(torrent.ratio),seedingSeconds=Number(torrent.seeding_time);
  const ratioConfigured=Number.isFinite(ratioLimit)&&ratioLimit>=0,timeConfigured=Number.isFinite(timeLimit)&&timeLimit>=0;
  if(!ratioConfigured&&!timeConfigured)return false;
  const ratioReached=ratioConfigured&&Number.isFinite(ratio)&&ratio+1e-9>=ratioLimit;
  const timeReached=timeConfigured&&Number.isFinite(seedingSeconds)&&seedingSeconds+1e-9>=timeLimit*60;
  return ratioReached||timeReached;
}

export function decideRemoval(policy,torrent){
  if(!policy?.removeCompleted)return 'retain';
  if(!torrent||typeof torrent!=='object')return 'wait';
  if(String(torrent.category||'')!=='magarr')return 'refuse';
  const tags=String(torrent.tags??'').split(',').map(tag=>tag.trim()).filter(Boolean);
  if(!tags.includes('magarr'))return 'refuse';
  if(!(Number(torrent.progress)===1&&Number(torrent.amount_left)===0))return 'wait';
  const described=describeTorrent(torrent.state);
  if(described.activity==='warning'||described.activity==='downloading'||described.activity==='queued'||described.activity==='unknown')return 'wait';
  if(!described.seeding&&!described.paused)return 'wait';
  return seedingGoalsMet(torrent)?'remove':'wait';
}

export function torrentStateLabel(item){
  if(!item)return 'Unknown';
  if(item.activity==='paused'&&item.seeding)return 'paused seeding';
  if(item.activity&&item.activity!=='unknown')return item.activity;
  return item.clientState||item.status||'Unknown';
}
