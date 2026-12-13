import {writeFile} from 'node:fs/promises';

// The Inno wizard reads this file with a share mode that denies writers.
// A locked progress update must not abort the copy.
export async function writeSetupProgress(progressPath,line){
 if(!progressPath)return;
 for(let attempt=0;attempt<8;attempt++){
  try{await writeFile(progressPath,line,'utf8');return;}
  catch{await new Promise(resolve=>setTimeout(resolve,40));}
 }
}
