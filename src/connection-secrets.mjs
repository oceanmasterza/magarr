import {readFile} from 'node:fs/promises';
import {readFileSync} from 'node:fs';
import path from 'node:path';
import {inPrivateFolder,writeFileAtomic} from './private-json.mjs';
export async function readConnectionSecrets(root){try{return JSON.parse(await readFile(path.join(root,'runtime/connection-secrets/values.json'),'utf8'));}catch(e){if(e.code==='ENOENT')return {};throw new Error('Connection credentials unavailable');}}
// Synchronous for the settings save: see writeFileAtomic.
export function readConnectionSecretsSync(root){try{return JSON.parse(readFileSync(path.join(root,'runtime/connection-secrets/values.json'),'utf8'));}catch(e){if(e.code==='ENOENT')return {};throw new Error('Connection credentials unavailable');}}
export async function writeConnectionSecrets(root,values){
 await inPrivateFolder(root,directory=>writeFileAtomic(path.join(directory,'values.json'),JSON.stringify(values)));
}
