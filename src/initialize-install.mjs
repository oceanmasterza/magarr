import {mkdir,writeFile,lstat} from 'node:fs/promises';
import path from 'node:path';
import {loadRuntimeConfig} from './config.mjs';
import {MetadataStore} from './metadata-store.mjs';
import {JobStore} from './jobs.mjs';
import {ProfileStore} from './profile-store.mjs';
import {MonitorStore} from './monitor.mjs';
import {TelegramStore} from './telegram-store.mjs';
export async function initializeInstall(root,settings={}){
 root=path.resolve(root);
 const runtime=path.join(root,'runtime');
 const effective=await loadRuntimeConfig(root,{},settings);
 const telegramRoot=path.join(root,'telegram-downloads');
 const overlaps=(a,b)=>{const relative=path.relative(a,b);return !relative||relative!=='..'&&!relative.startsWith('..'+path.sep)&&!path.isAbsolute(relative);};
 if([runtime,effective.downloadRoot,effective.libraryRoot].some(folder=>overlaps(folder,telegramRoot)||overlaps(telegramRoot,folder)))throw Error('Telegram and other content roots must be separate');
 for(const directory of [runtime,effective.downloadRoot,effective.libraryRoot,telegramRoot]){
  for(let current=path.resolve(directory);;current=path.dirname(current)){
   try{if((await lstat(current)).isSymbolicLink())throw Error('Linked installation paths are not allowed');}catch(error){if(error.code!=='ENOENT')throw error;}
   if(path.dirname(current)===current)break;
  }
 }
 const names=['settings.json','connections.json','metadata.sqlite','magarr.sqlite','profiles.sqlite','monitors.sqlite','telegram.sqlite','api-token','sessions.sqlite'];
 for(const name of names){try{await lstat(path.join(runtime,name));throw Error('Existing installation retained; initialization requires a fresh configuration.');}catch(error){if(error.code!=='ENOENT')throw error;}}
 await mkdir(runtime,{recursive:true});
 await writeFile(path.join(runtime,'settings.json'),JSON.stringify(settings,null,2)+'\n',{flag:'wx',mode:0o600});
 await writeFile(path.join(runtime,'connections.json'),'{}\n',{flag:'wx',mode:0o600});
 // Disabled-by-default Magarr mainstream catalogue feed. Refresh/import stays explicit.
 const secrets=path.join(runtime,'connection-secrets');
 await mkdir(secrets,{recursive:true,mode:0o700});
 await writeFile(path.join(secrets,'import-lists.json'),JSON.stringify({
  revision:0,
  items:[{
   id:'magarr-mainstream',
   name:'Magarr mainstream catalogue',
   url:'https://magarr.media/catalogue/mainstream-v1.json',
   enabled:false,
   autoImport:false,
   intervalMinutes:1440,
   exclusions:[]
  }]
 })+'\n',{flag:'wx',mode:0o600});
 for(const folder of [effective.downloadRoot,effective.libraryRoot,telegramRoot])await mkdir(folder,{recursive:true});
 for(const [Store,name]of [[MetadataStore,'metadata'],[JobStore,'magarr'],[ProfileStore,'profiles'],[MonitorStore,'monitors']]){const store=new Store(path.join(runtime,name+'.sqlite'));store.close();}
 const telegram=new TelegramStore(path.join(runtime,'telegram.sqlite'),{defaultRoot:telegramRoot,forbiddenRoots:[runtime,effective.downloadRoot,effective.libraryRoot]});telegram.close();
 return {initialized:true,publications:0,connections:0,automationEnabled:false,bindAddress:effective.bindAddress,port:effective.port,importLists:1};
}
