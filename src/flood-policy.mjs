import path from 'node:path';
import {validateMappings} from './path-mapping.mjs';

const fail=code=>Object.assign(Error(code),{code});
const norm=value=>String(value||'').replace(/[\\/]+$/,'');
const tagName='magarr';
const ratioPrefix='magarr:ratio=';
const minutesPrefix='magarr:minutes=';

export function formatFloodRatio(value){
  if(value===undefined||value===null)return null;
  if(typeof value!=='number'||!Number.isFinite(value)||value<0||value>100000)throw fail('invalid_seed_policy');
  if(Math.abs(value-Number(value.toFixed(4)))>1e-9)throw fail('invalid_seed_policy');
  return value;
}

export function formatFloodMinutes(value){
  if(value===undefined||value===null)return null;
  if(typeof value!=='number'||!Number.isInteger(value)||value<0||value>100000)throw fail('invalid_seed_policy');
  return value;
}

// Flood's unified API has no seed-limit field. A configured goal is recorded
// as tags on that one torrent. Absent goal tags mean unlimited seeding.
export function floodGoalTags(policy){
  const tags=[tagName];
  if(policy?.seedRatio!==null&&policy?.seedRatio!==undefined)tags.push(ratioPrefix+String(formatFloodRatio(policy.seedRatio)));
  if(policy?.seedTimeMinutes!==null&&policy?.seedTimeMinutes!==undefined)tags.push(minutesPrefix+String(formatFloodMinutes(policy.seedTimeMinutes)));
  return tags;
}

export function normalizeFloodPolicy(input={}){
  const directory=input.directory??'';
  if(typeof directory!=='string'||directory.length>4096||/[\r\n\0]/.test(directory)||directory.split(/[\\/]/).includes('..'))throw fail('invalid_save_path');
  if(directory&&!(directory.startsWith('/')&&!directory.startsWith('//')?path.posix:path.win32).isAbsolute(directory))throw fail('invalid_save_path');
  const seedRatio=input.seedRatio===-1?null:formatFloodRatio(input.seedRatio??null);
  const seedTimeMinutes=input.seedTimeMinutes===-1?null:formatFloodMinutes(input.seedTimeMinutes??null);
  if(input.removeCompleted!==undefined&&typeof input.removeCompleted!=='boolean')throw fail('invalid_seed_policy');
  const removeCompleted=input.removeCompleted===true;
  if(removeCompleted&&seedRatio===null&&seedTimeMinutes===null)throw fail('seed_goal_required');
  let remoteMappings=input.remoteMappings??[];
  try{remoteMappings=validateMappings(remoteMappings);}catch{throw fail('invalid_remote_mapping');}
  return {directory,seedRatio,seedTimeMinutes,removeCompleted,remoteMappings:structuredClone(remoteMappings),tag:tagName};
}

function storedLimit(value,{integer=false}={}){
  if(value===null||value===undefined||value==='')return null;
  if(typeof value==='string'&&!/^\d+(?:\.\d+)?$/.test(value))return undefined;
  const number=typeof value==='number'?value:Number(value);
  if(!Number.isFinite(number)||number<0||integer&&!Number.isInteger(number))return undefined;
  return number;
}

export function floodTagLimits(tags){
  const list=Array.isArray(tags)?tags:[];
  const ratios=list.filter(tag=>typeof tag==='string'&&tag.startsWith(ratioPrefix));
  const minutes=list.filter(tag=>typeof tag==='string'&&tag.startsWith(minutesPrefix));
  if(ratios.length>1||minutes.length>1)return {magarrRatio:undefined,magarrMinutes:undefined};
  return {
    magarrRatio:ratios.length?storedLimit(ratios[0].slice(ratioPrefix.length)):null,
    magarrMinutes:minutes.length?storedLimit(minutes[0].slice(minutesPrefix.length),{integer:true}):null
  };
}

export function describeFlood(torrent){
  const status=new Set(Array.isArray(torrent?.status)?torrent.status.filter(item=>typeof item==='string'):[]);
  const percent=Number(torrent?.percentComplete);
  const complete=status.has('complete')||Number.isFinite(percent)&&percent>=100;
  if(status.has('error'))return {activity:'warning',paused:false,seeding:false,clientState:'error'};
  if(status.has('checking')||status.has('moving'))return {activity:'queued',paused:false,seeding:false,clientState:status.has('moving')?'moving':'checking'};
  if(status.has('stopped'))return {activity:'paused',paused:true,seeding:complete,clientState:'stopped'};
  if(status.has('downloading')&&!status.has('seeding'))return {activity:status.has('queued')?'queued':'downloading',paused:false,seeding:false,clientState:'downloading'};
  if(status.has('seeding'))return {activity:status.has('queued')?'queued':'seeding',paused:false,seeding:true,clientState:'seeding'};
  if(status.has('queued'))return {activity:'queued',paused:false,seeding:false,clientState:'queued'};
  return {activity:'unknown',paused:false,seeding:false,clientState:'unknown'};
}

export function directoryMatches(policy,torrent){
  const wanted=norm(policy?.directory),actual=norm(torrent?.save_path);
  return !!wanted&&!!actual&&wanted===actual;
}

export function floodGoalsMet(torrent){
  if(!torrent||typeof torrent!=='object')return false;
  const fromClient=torrent.tagsSupported===false;
  const ratio=fromClient?storedLimit(torrent.seedRatio):storedLimit(torrent.magarrRatio);
  const minutes=fromClient?storedLimit(torrent.seedTimeMinutes,{integer:true}):storedLimit(torrent.magarrMinutes,{integer:true});
  const ratioConfigured=ratio!==null&&ratio!==undefined,timeConfigured=minutes!==null&&minutes!==undefined;
  if(!ratioConfigured&&!timeConfigured||ratio===undefined||minutes===undefined)return false;
  if(!(Number(torrent.progress)===1&&Number(torrent.amount_left)===0))return false;
  const ratioReached=ratioConfigured&&Number.isFinite(Number(torrent.ratio))&&Number(torrent.ratio)+1e-9>=ratio;
  const timeReached=timeConfigured&&Number.isFinite(Number(torrent.secondsSeeding))&&Number(torrent.secondsSeeding)+1e-9>=minutes*60;
  return ratioReached||timeReached;
}

export function decideFloodRemoval(policy,torrent){
  if(!policy?.removeCompleted)return 'retain';
  if(!torrent||typeof torrent!=='object')return 'wait';
  if(torrent.tagsSupported!==false&&torrent.label!==tagName)return 'refuse';
  if(!directoryMatches(policy,torrent))return 'refuse';
  if(!(Number(torrent.progress)===1&&Number(torrent.amount_left)===0))return 'wait';
  if(['warning','downloading','queued','unknown'].includes(torrent.activity)||!torrent.seeding)return 'wait';
  return floodGoalsMet(torrent)?'remove':'wait';
}
