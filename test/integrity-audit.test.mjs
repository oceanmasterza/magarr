import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,writeFile,stat} from 'node:fs/promises';
import path from 'node:path';
import {sha256} from '../src/importer.mjs';
import {auditImports} from '../src/integrity-audit.mjs';
test('integrity audit detects changed copies and finite sharing without modifying files or torrents',async()=>{
 await mkdir('runtime/test',{recursive:true});const root=await mkdtemp(path.resolve('runtime/test/audit-')),source=path.join(root,'source.pdf'),destination=path.join(root,'copy.pdf');await writeFile(source,'fixture');await writeFile(destination,'fixture');const before=await stat(source);
 const job={id:'hash',issueId:'137',state:'imported',protocol:'torrent',import:{source,destination,sha256:await sha256(source),size:7}};
 const current={state:'stalledUP',progress:1,amount_left:0,ratio_limit:-1,seeding_time_limit:-1,inactive_seeding_time_limit:-1},qbit={get:async()=>current};
 assert.equal((await auditImports([job],qbit)).passed,true);await writeFile(destination,'changed');current.ratio_limit=2;
 const report=await auditImports([job],qbit);assert.equal(report.passed,false);assert.ok(report.items[0].errors.includes('checksum-mismatch'));assert.ok(report.items[0].errors.includes('torrent-sharing-limit-not-unlimited'));assert.equal((await stat(source)).mtimeMs,before.mtimeMs);
 assert.equal((await auditImports([],qbit)).passed,false);
});
