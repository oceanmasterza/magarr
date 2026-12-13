import path from 'node:path';
import {validateMappings} from './path-mapping.mjs';

const fail=code=>Object.assign(Error(code),{code});

export function formatRtorrentLimit(value,{integer=false}={}){
  if(value===undefined||value===null)return null;
  if(typeof value!=='number'||!Number.isFinite(value)||value<0||value>100000)throw fail('invalid_seed_policy');
  if(integer&&!Number.isInteger(value))throw fail('invalid_seed_policy');
  if(!integer&&Math.abs(value-Number(value.toFixed(4)))>1e-9)throw fail('invalid_seed_policy');
  return value;
}

export function normalizeRtorrentPolicy(input={}){
  const directory=input.directory??'';
  if(typeof directory!=='string'||directory.length>4096||/[\r\n\0,=]/.test(directory)||directory.split(/[\\/]/).includes('..'))throw fail('invalid_save_path');
  if(directory&&!(directory.startsWith('/')&&!directory.startsWith('//')?path.posix:path.win32).isAbsolute(directory))throw fail('invalid_save_path');
  const seedRatio=input.seedRatio===-1?null:formatRtorrentLimit(input.seedRatio??null);
  const seedTimeMinutes=input.seedTimeMinutes===-1?null:formatRtorrentLimit(input.seedTimeMinutes??null,{integer:true});
  if(input.removeCompleted!==undefined&&typeof input.removeCompleted!=='boolean')throw fail('invalid_seed_policy');
  const removeCompleted=input.removeCompleted===true;
  if(removeCompleted&&seedRatio===null&&seedTimeMinutes===null)throw fail('seed_goal_required');
  let remoteMappings=input.remoteMappings??[];
  try{remoteMappings=validateMappings(remoteMappings);}catch{throw fail('invalid_remote_mapping');}
  return {directory,seedRatio,seedTimeMinutes,removeCompleted,remoteMappings:structuredClone(remoteMappings),label:'magarr'};
}

function storedLimit(value,{integer=false}={}){
  if(value===null||value===undefined||value==='')return null;
  const text=typeof value==='number'?String(value):value;
  if(typeof text!=='string'||!/^\d+(?:\.\d+)?$/.test(text))return undefined;
  const number=Number(text);
  if(!Number.isFinite(number)||number<0||integer&&!Number.isInteger(number))return undefined;
  return number;
}

export function describeRtorrent(torrent){
  const state=Number(torrent?.state),active=Number(torrent?.is_active)===1,hashing=Number(torrent?.hashing)>0;
  const complete=Number(torrent?.complete)===1&&Number(torrent?.left_bytes)===0;
  const message=typeof torrent?.message==='string'?torrent.message:'';
  if(message&&!/^Tracker:/i.test(message))return {activity:'warning',paused:false,seeding:false,clientState:'error'};
  if(hashing)return {activity:'queued',paused:false,seeding:false,clientState:'hashing'};
  if(state===0||state===1&&!active)return {activity:'paused',paused:true,seeding:complete,clientState:state===0?'stopped':'paused'};
  if(active&&complete)return {activity:'seeding',paused:false,seeding:true,clientState:'seeding'};
  if(active&&!complete)return {activity:'downloading',paused:false,seeding:false,clientState:'downloading'};
  return {activity:'unknown',paused:false,seeding:false,clientState:'unknown'};
}

export function rtorrentGoalsMet(torrent){
  if(!torrent||typeof torrent!=='object')return false;
  const ratio=storedLimit(torrent.magarrRatio),minutes=storedLimit(torrent.magarrMinutes,{integer:true});
  const ratioConfigured=ratio!==null&&ratio!==undefined,timeConfigured=minutes!==null&&minutes!==undefined;
  if(!ratioConfigured&&!timeConfigured||ratio===undefined||minutes===undefined)return false;
  const ratioReached=ratioConfigured&&Number.isFinite(Number(torrent.ratio))&&Number(torrent.ratio)+1e-9>=ratio;
  const timeReached=timeConfigured&&Number.isFinite(Number(torrent.secondsSeeding))&&Number(torrent.secondsSeeding)+1e-9>=minutes*60;
  return ratioReached||timeReached;
}

export function decideRtorrentRemoval(policy,torrent){
  if(!policy?.removeCompleted)return 'retain';
  if(!torrent||typeof torrent!=='object')return 'wait';
  if(torrent.label!=='magarr')return 'refuse';
  if(!(Number(torrent.progress)===1&&Number(torrent.amount_left)===0))return 'wait';
  if(torrent.activity==='warning'||torrent.activity==='downloading'||torrent.activity==='queued'||torrent.activity==='unknown'||!torrent.seeding)return 'wait';
  return rtorrentGoalsMet(torrent)?'remove':'wait';
}
