import path from 'node:path';
import {createBackup,restoreBackup} from '../src/backup.mjs';
const [mode,source,destination]=process.argv.slice(2);
if(!['create','restore'].includes(mode)||!source||!destination)throw new Error('Usage: node scripts/backup.mjs create|restore SOURCE NEW_DESTINATION');
const result=await(mode==='create'?createBackup(path.resolve(source),path.resolve(destination)):restoreBackup(path.resolve(source),path.resolve(destination)));
console.log(JSON.stringify(result,null,2));
