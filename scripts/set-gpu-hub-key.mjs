import {fileURLToPath} from 'node:url';
import {readConnectionSecrets,writeConnectionSecrets} from '../src/connection-secrets.mjs';
const root=fileURLToPath(new URL('../',import.meta.url));
try{
 let input='';
 for await(const chunk of process.stdin){input+=chunk;if(input.length>8192)throw Error();}
 const key=input.trim();
 if(!key||/[\r\n]/.test(key))throw Error();
 const values=await readConnectionSecrets(root);
 await writeConnectionSecrets(root,{...values,GPU_HUB_KEY:key});
 console.log('Magarr Covers key saved in the backend secret store.');
}catch{console.error('Could not save Magarr Covers key. Check the application folder and secret-store permissions.');process.exitCode=1;}
