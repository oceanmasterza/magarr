import {readFile,stat} from 'node:fs/promises';
import {createSecureContext} from 'node:tls';
import path from 'node:path';
export async function tlsSettings(input={},httpPort=8787){
 const sslEnabled=input.sslEnabled??false,sslPort=input.sslPort??8788,sslCertificatePath=input.sslCertificatePath||null,sslKeyPath=input.sslKeyPath||null;
 if(typeof sslEnabled!=='boolean'||!Number.isInteger(sslPort)||sslPort<1024||sslPort>65535||sslEnabled&&sslPort===httpPort)throw Error('Invalid HTTPS settings');
 for(const name of [sslCertificatePath,sslKeyPath])if(name!==null&&(typeof name!=='string'||!path.isAbsolute(name)))throw Error('Invalid HTTPS file path');
 const settings={sslEnabled,sslPort,sslCertificatePath,sslKeyPath};
 if(sslEnabled)await loadTlsOptions(settings);
 return settings;
}
export async function loadTlsOptions(settings){
 try{
  for(const file of [settings.sslCertificatePath,settings.sslKeyPath]){const info=await stat(file);if(!info.isFile()||info.size<1||info.size>1048576)throw Error();}
  const [cert,key]=await Promise.all([readFile(settings.sslCertificatePath),readFile(settings.sslKeyPath)]);
  const options={cert,key,minVersion:'TLSv1.2'};createSecureContext(options);return options;
 }catch{throw Error('Invalid HTTPS certificate or private key');}
}
