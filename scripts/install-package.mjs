import {installSourcePackage,uninstallSourcePackage,rollbackPackage} from '../src/package-install.mjs';
import {writeSetupProgress} from './setup-progress.mjs';
import {readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
const [action,source,target,progressPath]=process.argv.slice(2);
async function writeProgress(phase,current,total,message){
 await writeSetupProgress(progressPath,`${phase}|${current}|${total}|${message}`);
}
if(action==='install'&&source&&target){
 const manifest=JSON.parse(await readFile(path.join(source,'source-manifest.json'),'utf8'));
 const total=manifest.files.length||1;
 let copied=0;
 let lastReported=0;
 const afterWrite=progressPath?async()=>{
  copied++;
  if(copied===1||copied===total||copied-lastReported>=25){
   lastReported=copied;
   const pct=Math.min(100,Math.floor((copied*100)/total));
   await writeProgress('files',copied,total,`Copying application files (${pct}%)...`);
  }
 }:undefined;
 const result=await installSourcePackage({source,target,afterWrite});
 await writeFile(path.join(target,'.magarr-installer/last-install.json'),JSON.stringify(result));
 console.log(JSON.stringify(result));
}else if(action==='rollback'&&source&&target)console.log(JSON.stringify(await rollbackPackage(source,target)));
else if(action==='uninstall'&&source&&!target)console.log(JSON.stringify(await uninstallSourcePackage(source)));
else throw Error('Expected install <package> <target> or uninstall <target>');