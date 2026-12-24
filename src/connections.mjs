import {readFile,copyFile} from 'node:fs/promises';
import {writeFileAtomic} from './private-json.mjs';
import path from 'node:path';
import {localProwlarrConfig,QbitClient} from './clients.mjs';
import {normalizeSeedPolicy} from './qbittorrent-policy.mjs';
import {NewznabClient} from './usenet.mjs';
import {readConnectionSecrets} from './connection-secrets.mjs';
// With a provided document and secrets (the settings save) nothing is read from disk, so
// validation cannot wait behind other file or DNS work.
export async function loadConnections(root,env=process.env,provided,secrets){
 env={...(secrets??await readConnectionSecrets(root)),...env};
 let config={};if(provided===undefined||secrets===undefined)try{config=JSON.parse((await readFile(path.join(root,'runtime/connections.json'),'utf8')).replace(/^\uFEFF/,''));}catch(error){if(error.code!=='ENOENT')throw new Error('Invalid runtime/connections.json');}
 if(provided!==undefined)config=provided;
 if(!config||Array.isArray(config)||typeof config!=='object'||Object.keys(config).some(k=>!['prowlarr','qbittorrent','sabnzbd','newznab'].includes(k)))throw new Error('Invalid connection fields');
 const result={};
 for(const [name,value] of Object.entries(config)){
  const fields=name==='prowlarr'?['baseUrl','apiKeyEnv','indexerId','category']:name==='qbittorrent'?['baseUrl','cookieEnv','usernameEnv','passwordEnv','directory','seedRatio','seedTimeMinutes','removeCompleted','remoteMappings']:name==='newznab'?['baseUrl','apiKeyEnv','apiPath','categories']:['baseUrl','apiKeyEnv'];
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!fields.includes(k)))throw new Error('Invalid connection settings');
  if(name==='prowlarr'&&value.category!==undefined&&(!Number.isSafeInteger(value.category)||value.category<1||value.category>999999))throw new Error('Invalid Prowlarr category');
  // A local tracker selection does not require copying the existing Prowlarr key.
  if(name==='prowlarr'&&Object.keys(value).every(k=>['indexerId','category'].includes(k))&&Object.hasOwn(value,'indexerId')){
   if(!Number.isSafeInteger(value.indexerId)||value.indexerId<1)throw new Error('Invalid Prowlarr indexer');
   result.prowlarr={indexerId:value.indexerId,category:value.category||7010,localDiscovery:true};continue;
  }
  let url;try{url=new URL(value.baseUrl);}catch{throw new Error('Invalid connection URL');}
  if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.search||url.hash)throw new Error('Invalid connection URL');
  const entry={baseUrl:url.href.replace(/\/$/,'')};
  if(name==='qbittorrent'){
   if(!!value.usernameEnv!==!!value.passwordEnv||value.cookieEnv&&value.usernameEnv)throw new Error('Invalid qBittorrent authentication settings');
   if(value.usernameEnv){entry.username=secret(value.usernameEnv,env);entry.password=secret(value.passwordEnv,env,false);}
   if(value.cookieEnv)entry.cookie=secret(value.cookieEnv,env);
   try{const policy=normalizeSeedPolicy(value);Object.assign(entry,{directory:policy.directory,seedRatio:policy.seedRatio,seedTimeMinutes:policy.seedTimeMinutes,removeCompleted:policy.removeCompleted,remoteMappings:policy.remoteMappings});}
   catch{throw new Error('Invalid qBittorrent seed policy');}
  }else entry.apiKey=secret(value.apiKeyEnv,env);
  if(name==='prowlarr'){if(!Number.isSafeInteger(value.indexerId)||value.indexerId<1)throw new Error('Invalid Prowlarr indexer');entry.indexerId=value.indexerId;entry.category=value.category||7010;}
  if(name==='newznab'){
   if(value.apiPath!==undefined&&(typeof value.apiPath!=='string'||!/^\/[a-zA-Z0-9/_-]+$/.test(value.apiPath)||value.apiPath.includes('..')))throw new Error('Invalid Newznab API path');
   entry.apiPath=value.apiPath||'/api';
   // Optional category list: [7010,7020] or "7010,7020". Left out, the client asks for 7000,7010,7020.
   if(value.categories!==undefined){const list=typeof value.categories==='string'&&/^\s*\d{1,6}(?:\s*,\s*\d{1,6})*\s*$/.test(value.categories)?value.categories.split(',').map(Number):value.categories;if(!Array.isArray(list)||!list.length||list.length>20||new Set(list).size!==list.length||list.some(id=>!Number.isSafeInteger(id)||id<1||id>999999))throw new Error('Invalid Newznab categories');entry.categories=list;}
  }
  result[name]=entry;
 }
 const unavailable=name=>{throw Object.assign(Error(name+' connection is not configured'),{code:'connection_not_configured'});};
 const qbitClient=new QbitClient(result.qbittorrent,result.qbittorrent?fetch:async()=>unavailable('qBittorrent'));
 return {indexerId:result.prowlarr?.indexerId??null,category:result.prowlarr?.category||7010,prowlarr:()=>result.prowlarr?(result.prowlarr.localDiscovery?localProwlarrConfig():result.prowlarr):unavailable('Prowlarr'),sab:()=>result.sabnzbd||unavailable('SABnzbd'),qbit:()=>qbitClient,newznab:()=>result.newznab?new NewznabClient(result.newznab):unavailable('Newznab'),configured:Object.keys(result)};
}
// Connections that became Download Clients or Indexers entries leave the old connection file. The file as it was
// is kept beside it.
export async function stripAdoptedConnections(root,names){
 const filename=path.join(root,'runtime/connections.json');let raw;try{raw=await readFile(filename,'utf8');}catch(error){if(error.code==='ENOENT')return false;throw error;}
 const document=JSON.parse(raw.replace(/^\uFEFF/,'')),present=names.filter(name=>Object.hasOwn(document,name));if(!present.length)return false;
 await copyFile(filename,filename+'.backup-'+Date.now());for(const name of present)delete document[name];
 await writeFileAtomic(filename,JSON.stringify(document,null,2)+'\n');return true;
}
// The running process keeps one holder. Services ask it for prowlarr(), sab(), qbit() and
// newznab() on every call, so apply() makes a saved connection take effect without a restart.
export function liveConnections(initial){
 let current=initial,revision=0;
 return {get indexerId(){return current.indexerId;},get category(){return current.category;},get configured(){return current.configured;},get revision(){return revision;},prowlarr:()=>current.prowlarr(),sab:()=>current.sab(),qbit:()=>current.qbit(),newznab:()=>current.newznab(),apply(next){current=next;revision++;}};
}
// The qBittorrent and SABnzbd connections as the download client registry lists them.
export async function legacyClientConfigs(connections){
 const legacy={};
 if(connections.configured.includes('qbittorrent')){const q=connections.qbit();legacy.qbittorrent={baseUrl:q.baseUrl,username:q.username,password:q.password,cookie:q.cookie,directory:q.directory,seedRatio:q.seedRatio,seedTimeMinutes:q.seedTimeMinutes,removeCompleted:q.removeCompleted,remoteMappings:q.remoteMappings};}
 if(connections.configured.includes('sabnzbd'))legacy.sabnzbd=await connections.sab();
 return legacy;
}
function secret(name,env,trim=true){
 if(typeof name!=='string'||!/^MAGARR_[A-Z0-9_]{1,100}$/.test(name))throw new Error('Invalid credential environment variable');
 const value=env[name];if(typeof value!=='string'||!value.trim()||/[\r\n]/.test(value))throw new Error('Configured credential environment variable is missing or invalid');return trim?value.trim():value;
}

