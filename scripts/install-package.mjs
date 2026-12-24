import {installSourcePackage,uninstallSourcePackage,rollbackPackage,pruneInstallerState} from '../src/package-install.mjs';
import {writeSetupProgress} from './setup-progress.mjs';
import {readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
const [action,source,target,progressPath]=process.argv.slice(2);
async function writeProgress(phase,current,total,message){
 await writeSetupProgress(progressPath,`${phase}|${current}|${total}|${message}`);
}
try{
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
    await writeProgress('files',Math.min(copied,total),total,`Copying application files (${pct}%)...`);
   }
  }:undefined;
  // Both passes read every file, which takes minutes on a slow PC. The wizard shows them as steps of their own.
  let checkReported=0;
  const onCheck=progressPath?async(step,done,all)=>{
   if(done!==1&&done!==all&&Math.abs(done-checkReported)<25)return;
   checkReported=done;
   const pct=Math.min(100,Math.floor((done*100)/(all||1)));
   if(step==='package')await writeProgress('package',done,all,`Checking the installer files (${pct}%)...`);
   else await writeProgress('compare',done,all,`Comparing with the installed files (${pct}%)...`);
  }:undefined;
  const result=await installSourcePackage({source,target,afterWrite,onCheck});
  await writeFile(path.join(target,'.magarr-installer/last-install.json'),JSON.stringify(result));
  console.log(JSON.stringify(result));
 }else if(action==='rollback'&&source&&target)console.log(JSON.stringify(await rollbackPackage(source,target)));
 else if(action==='prune'&&source&&!target)console.log(JSON.stringify(await pruneInstallerState(source)));
 else if(action==='uninstall'&&source&&!target)console.log(JSON.stringify(await uninstallSourcePackage(source)));
 else throw Error('Expected install <package> <target>, rollback <target> <transaction>, prune <target> or uninstall <target>');
}catch(error){
 // Setup shows this line to the user. A stack trace says nothing to them.
 console.error(error?.message||String(error));
 process.exitCode=1;
}
