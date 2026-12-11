import {fileURLToPath} from 'node:url';
import {checkPrerequisites} from '../src/prerequisites.mjs';
const result=await checkPrerequisites(fileURLToPath(new URL('../',import.meta.url)));
for(const check of result.checks)console.log(`${check.ready?'OK':'MISSING'}: ${check.name}${check.ready?'':'; '+check.instruction}`);
console.log('Client connectivity and tracker credentials require separate live checks.');
process.exitCode=result.ready?0:1;
