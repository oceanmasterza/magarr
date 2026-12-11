import {DatabaseSync} from 'node:sqlite';
import {writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {loadConnections} from '../src/connections.mjs';
import {auditImports} from '../src/integrity-audit.mjs';
const root=fileURLToPath(new URL('../',import.meta.url)),db=new DatabaseSync(path.join(root,'runtime/magarr.sqlite'),{readOnly:true});
let jobs;try{jobs=db.prepare('SELECT document FROM jobs ORDER BY id').all().map(r=>JSON.parse(r.document));}finally{db.close();}
const connections=await loadConnections(root),report=await auditImports(jobs,connections.qbit());
const filename=path.join(root,'runtime',`integrity-audit-${Date.now()}.json`);await writeFile(filename,JSON.stringify(report,null,2),{flag:'wx'});
console.log(JSON.stringify(report));process.exitCode=report.passed?0:1;
