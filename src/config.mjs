import {failedDownloadSettings} from './failed-downloads.mjs';
import {loggingSettings} from './system-log.mjs';
import {indexerPolicy} from './indexer-policy.mjs';
import {uiHostSettings} from './ui-host-settings.mjs';
import {tlsSettings} from './tls-settings.mjs';
import path from 'node:path';
import {readFile,access} from 'node:fs/promises';
import {validateNamingTemplate} from './matcher.mjs';
import {validateMappings} from './path-mapping.mjs';
import {validateNetwork} from './network-policy.mjs';
import {validateLibraryWatchPolicy} from './library-watch.mjs';
import {validateExtraFilePolicy} from './extra-file-sidecars.mjs';
import {validateMediaManagement,assertRecycleBinSeparate} from './media-management.mjs';
export async function loadRuntimeConfig(root,env=process.env,provided){
  let local={};try{local=JSON.parse((await readFile(path.join(root,'runtime','settings.json'),'utf8')).replace(/^\uFEFF/,''));}catch(error){if(error.code!=='ENOENT')throw new Error('Invalid runtime/settings.json');}
  if(provided!==undefined)local=provided;
  if(!local||typeof local!=='object'||Array.isArray(local)||Object.keys(local).some(k=>!['port','pdfinfo','downloadRoot','libraryRoot','namingTemplate','sourceMappings','bindAddress','publicUrl','trustedProxies','allowedHosts','backupIntervalDays','backupRetentionDays','backupFolder','sslEnabled','sslPort','sslCertificatePath','sslKeyPath','urlBase','instanceName','minimumFreeSpaceMiB','usenetMinimumAgeMinutes','usenetRetentionDays','maximumSizeMiB','logLevel','logRetentionDays','autoRedownloadFailed','maximumFailedReplacements','metadataSidecars','rarInspector','libraryWatch','extraFiles','mediaManagement'].includes(k)))throw new Error('Invalid local settings fields');
  const rarInspector=local.rarInspector??null;if(rarInspector!==null&&(typeof rarInspector!=='string'||!path.isAbsolute(rarInspector)))throw Error('Invalid RAR inspector path');if(rarInspector)await access(rarInspector).catch(()=>{throw Error('Invalid RAR inspector path');});
  const metadataSidecars=local.metadataSidecars??false;if(typeof metadataSidecars!=='boolean')throw Error('Invalid metadata sidecar setting');
  const libraryWatch=validateLibraryWatchPolicy(local.libraryWatch===undefined?{}:local.libraryWatch);
  const extraFiles=validateExtraFilePolicy(local.extraFiles===undefined?{enabled:false,extensions:[]}:local.extraFiles);
  const mediaManagement=validateMediaManagement(local.mediaManagement);
  const minimumFreeSpaceMiB=local.minimumFreeSpaceMiB??1024;
  if(!Number.isSafeInteger(minimumFreeSpaceMiB)||minimumFreeSpaceMiB<0||minimumFreeSpaceMiB>1048576)throw new Error('Invalid minimum free space');
  const backupIntervalDays=local.backupIntervalDays??0,backupRetentionDays=local.backupRetentionDays??28;
  if(!Number.isInteger(backupIntervalDays)||backupIntervalDays<0||backupIntervalDays>365)throw new Error('Invalid backup interval');
  if(!Number.isInteger(backupRetentionDays)||backupRetentionDays<0||backupRetentionDays>3650)throw new Error('Invalid backup retention');
  if(local.port!==undefined&&local.port!==null&&typeof local.port!=='number')throw new Error('Invalid application port');
  const port=Number(env.MAGARR_PORT||(local.port??8786)),pdfinfo=env.MAGARR_PDFINFO||local.pdfinfo||null;
  if(!Number.isInteger(port)||port<1024||port>65535)throw new Error('Invalid application port');
  if(pdfinfo){if(typeof pdfinfo!=='string'||!path.isAbsolute(pdfinfo))throw new Error('PDF inspector path must be absolute');await access(pdfinfo).catch(()=>{throw new Error('Configured PDF inspector does not exist');});}
  const downloadRoot=local.downloadRoot||path.join(root,'downloads','magazines'),libraryRoot=local.libraryRoot||path.join(root,'library');
  for(const directory of [downloadRoot,libraryRoot])if(typeof directory!=='string'||!path.isAbsolute(directory)||path.parse(directory).root===path.resolve(directory))throw Object.assign(new Error('Invalid content root'),{code:'invalid_content_folder'});
  const contains=(a,b)=>{const relative=path.relative(path.resolve(a),path.resolve(b));return relative===''||(!relative.startsWith('..'+path.sep)&&relative!=='..'&&!path.isAbsolute(relative));};
  if(contains(downloadRoot,libraryRoot)||contains(libraryRoot,downloadRoot))throw Object.assign(new Error('Download and library roots must be separate'),{code:'content_folders_overlap'});
  const runtime=path.join(root,'runtime');if([downloadRoot,libraryRoot].some(directory=>contains(directory,runtime)||contains(runtime,directory)))throw Object.assign(new Error('Content roots must not overlap application runtime'),{code:'content_folders_overlap'});
  assertRecycleBinSeparate(mediaManagement.recycleBin,[downloadRoot,libraryRoot,runtime]);
  // Only the shape is checked here: a backup disk that is unplugged must not stop Magarr from starting.
  const backupFolder=local.backupFolder||null;
  if(backupFolder!==null){if(typeof backupFolder!=='string'||backupFolder.length>260||!path.isAbsolute(backupFolder)||path.parse(backupFolder).root===path.resolve(backupFolder)||/[\x00-\x1f]/.test(backupFolder))throw new Error('Invalid backup folder');if([downloadRoot,libraryRoot].some(directory=>contains(directory,backupFolder)||contains(backupFolder,directory)))throw new Error('Backup folder must not hold magazines or downloads');}
  const namingTemplate=local.namingTemplate===undefined?null:validateNamingTemplate(local.namingTemplate);
  return {rarInspector,metadataSidecars,libraryWatch,extraFiles,mediaManagement,...failedDownloadSettings(local),...loggingSettings(local),...indexerPolicy(local),minimumFreeSpaceMiB,...uiHostSettings(local),...await tlsSettings(local,port),backupIntervalDays,backupRetentionDays,backupFolder:backupFolder&&path.resolve(backupFolder),port,pdfinfo,downloadRoot:path.resolve(downloadRoot),libraryRoot:path.resolve(libraryRoot),namingTemplate,sourceMappings:validateMappings(local.sourceMappings||[]),...validateNetwork(local)};
}

