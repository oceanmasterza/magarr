import path from 'node:path';
import {validateMappings} from './path-mapping.mjs';

const stopped=0,checkWait=1,checking=2,downloadWait=3,downloading=4,seedWait=5,seeding=6;
const fail=code=>Object.assign(Error(code),{code});

export function formatTransmissionLimit(value,{integer=false}={}){
  if(value===undefined||value===null)return null;
  if(typeof value!=='number'||!Number.isFinite(value)||value<0||value>100000)throw fail('invalid_seed_policy');
  if(integer&&!Number.isInteger(value))throw fail('invalid_seed_policy');
  if(!integer&&Math.abs(value-Number(value.toFixed(4)))>1e-9)throw fail('invalid_seed_policy');
  return value;
}

export function normalizeTransmissionPolicy(input={}){
  const directory=input.directory??'';
  if(typeof directory!=='string'||directory.length>4096||/[\r\n\0]/.test(directory)||directory.split(/[\\/]/).includes('..'))throw fail('invalid_save_path');
  if(directory&&!(directory.startsWith('/')&&!directory.startsWith('//')?path.posix:path.win32).isAbsolute(directory))throw fail('invalid_save_path');
  const seedRatio=input.seedRatio===-1?null:formatTransmissionLimit(input.seedRatio??null);
  const seedTimeMinutes=input.seedTimeMinutes===-1?null:formatTransmissionLimit(input.seedTimeMinutes??null,{integer:true});
  if(input.removeCompleted!==undefined&&typeof input.removeCompleted!=='boolean')throw fail('invalid_seed_policy');
  const removeCompleted=input.removeCompleted===true;
  if(removeCompleted&&seedRatio===null&&seedTimeMinutes===null)throw fail('seed_goal_required');
  let remoteMappings=input.remoteMappings??[];
  try{remoteMappings=validateMappings(remoteMappings);}catch{throw fail('invalid_remote_mapping');}
  return {directory,seedRatio,seedTimeMinutes,removeCompleted,remoteMappings:structuredClone(remoteMappings),label:'magarr'};
}

export function describeTransmission(torrent){
  const status=Number(torrent?.status),complete=Number(torrent?.leftUntilDone)===0&&Number(torrent?.percentDone)>=1;
  if(Number(torrent?.error)===3)return {activity:'warning',paused:false,seeding:false,clientState:'error'};
  if(status===stopped)return {activity:'paused',paused:true,seeding:complete,clientState:'stopped'};
  if(status===downloading)return {activity:'downloading',paused:false,seeding:false,clientState:'downloading'};
  if(status===seeding)return {activity:'seeding',paused:false,seeding:true,clientState:'seeding'};
  if([checkWait,checking,downloadWait,seedWait].includes(status))return {activity:'queued',paused:false,seeding:status===seedWait,clientState:['stopped','check-wait','checking','download-wait','downloading','seed-wait','seeding'][status]};
  return {activity:'unknown',paused:false,seeding:false,clientState:'unknown'};
}

export function transmissionGoalsMet(torrent){
  if(!torrent||typeof torrent!=='object')return false;
  const ratioConfigured=Number(torrent.seedRatioMode)===1&&Number.isFinite(Number(torrent.seedRatioLimit))&&Number(torrent.seedRatioLimit)>=0;
  const minutes=torrent.seedTimeMinutes;
  const timeConfigured=minutes!==null&&minutes!==undefined&&Number.isFinite(Number(minutes))&&Number(minutes)>=0;
  if(!ratioConfigured&&!timeConfigured)return false;
  const ratioReached=ratioConfigured&&Number.isFinite(Number(torrent.uploadRatio))&&Number(torrent.uploadRatio)+1e-9>=Number(torrent.seedRatioLimit);
  const timeReached=timeConfigured&&Number.isFinite(Number(torrent.secondsSeeding))&&Number(torrent.secondsSeeding)+1e-9>=Number(minutes)*60;
  return ratioReached||timeReached;
}

export function decideTransmissionRemoval(policy,torrent){
  if(!policy?.removeCompleted)return 'retain';
  if(!torrent||typeof torrent!=='object')return 'wait';
  const labels=Array.isArray(torrent.labels)?torrent.labels:[];
  if(!labels.includes('magarr'))return 'refuse';
  if(!(Number(torrent.progress)===1&&Number(torrent.amount_left)===0))return 'wait';
  if(torrent.activity==='warning'||torrent.activity==='downloading'||torrent.activity==='queued'||torrent.activity==='unknown'||!torrent.seeding)return 'wait';
  return transmissionGoalsMet(torrent)?'remove':'wait';
}
