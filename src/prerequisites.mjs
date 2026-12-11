import {access,stat} from 'node:fs/promises';
import path from 'node:path';
import {loadRuntimeConfig} from './config.mjs';
import {bridgePath} from './arr-bridge.mjs';
export async function checkPrerequisites(root,env=process.env){
 const checks=[];
 const file=async(name,filename,instruction)=>{let ready=false;try{await access(filename);ready=(await stat(filename)).isFile();}catch{}checks.push({name,ready,instruction:ready?null:instruction});};
 checks.push({name:'Node.js 24.14+',ready:Number(process.versions.node.split('.')[0])>24||Number(process.versions.node.split('.')[0])===24&&Number(process.versions.node.split('.')[1])>=14,instruction:'Install Node.js 24.14 or later.'});
 let settings;try{settings=await loadRuntimeConfig(root,env);checks.push({name:'Local settings',ready:true});}catch{checks.push({name:'Local settings',ready:false,instruction:'Correct runtime/settings.json; paths must be absolute and content roots separate.'});}
 if(settings?.pdfinfo)await file('PDF inspector',settings.pdfinfo,'Configure an existing pdfinfo executable in runtime/settings.json.');
 else checks.push({name:'PDF inspector',ready:false,instruction:'Set pdfinfo in runtime/settings.json or MAGARR_PDFINFO.'});
 await file('Private .NET runtime',path.join(root,'runtime/dotnet/dotnet.exe'),'Install the pinned .NET SDK in runtime/dotnet; see docs/windows-setup.md.');
 await file('Sonarr parser bridge',bridgePath(root),'Run scripts/Prepare-ArrSource.ps1 and scripts/Build-ArrBridge.ps1 -Publish.');
 return {ready:checks.every(c=>c.ready),checks};
}
