import {installSourcePackage,uninstallSourcePackage,rollbackPackage} from '../src/package-install.mjs';
import {writeFile} from 'node:fs/promises';
import path from 'node:path';
const [action,source,target]=process.argv.slice(2);
if(action==='install'&&source&&target){const result=await installSourcePackage({source,target});await writeFile(path.join(target,'.magarr-installer/last-install.json'),JSON.stringify(result));console.log(JSON.stringify(result));}
else if(action==='rollback'&&source&&target)console.log(JSON.stringify(await rollbackPackage(source,target)));
else if(action==='uninstall'&&source&&!target)console.log(JSON.stringify(await uninstallSourcePackage(source)));
else throw Error('Expected install <package> <target> or uninstall <target>');
