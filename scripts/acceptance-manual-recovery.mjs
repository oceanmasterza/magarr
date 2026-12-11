import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFile,mkdir,writeFile,stat} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {MetadataStore} from '../src/metadata-store.mjs';
import {JobStore} from '../src/jobs.mjs';
import {ManualImporter} from '../src/manual-import.mjs';
import {importCatalogue} from '../src/catalogue-import.mjs';
import {loadRuntimeConfig} from '../src/config.mjs';
import {sha256} from '../src/importer.mjs';

// Isolated acceptance: only read existing pilot PDFs; never contact download clients.
const root=fileURLToPath(new URL('../',import.meta.url));
if(!process.argv[2])throw new Error('Supply the browser-exported catalogue JSON filename');
const catalogue=JSON.parse(await readFile(process.argv[2],'utf8'));
const config=await loadRuntimeConfig(root);
const live=new DatabaseSync(path.join(root,'runtime/magarr.sqlite'),{readOnly:true});
let originals;
try{originals=live.prepare('SELECT document FROM jobs').all().map(r=>JSON.parse(r.document)).filter(j=>j.protocol==='torrent'&&j.state==='imported');}finally{live.close();}
assert.ok(originals.length>=2,'At least two verified torrent imports are required');
const destination=path.join(root,'runtime','manual-acceptance-'+Date.now());await mkdir(destination);
const metadata=new MetadataStore(path.join(destination,'metadata.sqlite'));
let jobs=new JobStore(path.join(destination,'jobs.sqlite'));
const report={observedAt:new Date().toISOString(),passed:false,scope:'Isolated real-PDF manual import/recovery; no client actions or live database writes',checks:[]};
const check=(name,detail)=>report.checks.push({name,passed:true,...detail});
try{
 const preview=importCatalogue(metadata,{catalogue});assert.equal(preview.conflicts.length,0);
 const commit=importCatalogue(metadata,{catalogue,confirmed:true,previewDigest:preview.previewDigest});
 assert.equal(commit.imported,catalogue.publications.length+catalogue.editions.length+catalogue.issues.length);
 assert.ok(metadata.list('issue').every(i=>i.document.status==='local-import-unverified'));
 const repeat=importCatalogue(metadata,{catalogue});assert.equal(repeat.additions.length,0);assert.equal(repeat.conflicts.length,0);
 check('Browser catalogue validates, imports atomically and repeats without additions',{issues:catalogue.issues.length,records:commit.imported});
 const roots=[...new Set(originals.map(j=>j.downloadRoot))];assert.equal(roots.length,1,'Select a cohort sharing one recorded download root');
 const options={metadata,downloadRoot:roots[0],libraryRoot:path.join(destination,'library'),pdfinfo:config.pdfinfo,namingTemplate:config.namingTemplate};
 let importer=new ManualImporter({...options,jobs});
 const inventory=await importer.inventory();assert.ok(inventory.items.every(i=>i.requiresMapping&&i.issueId===null));
 const fingerprints=[];
 for(const original of originals){
  const source=original.import.source,relativePath=path.relative(options.downloadRoot,source);
  assert.ok(inventory.items.some(i=>i.relativePath===relativePath),'Original present in unmapped inventory');
  const before=await stat(source);assert.equal(await sha256(source),original.import.sha256);
  const result=await importer.import({issueId:original.issueId,relativePath,confirmed:true});
  assert.equal(result.sha256,original.import.sha256);assert.equal(jobs.get(result.id).import.pages,original.import.pages);
  const target=jobs.get(result.id).import.destination;
  fingerprints.push({source,target,relativePath,issueId:original.issueId,id:result.id,sha256:result.sha256,sourceMtime:before.mtimeMs,targetMtime:(await stat(target)).mtimeMs});
 }
 check('Explicit pack mappings inspect and copy real PDFs',{imports:fingerprints.length});
 const notificationIds=jobs.notifications().map(n=>n.id);for(const id of notificationIds)jobs.markNotificationRead(id);
 jobs.close();jobs=new JobStore(path.join(destination,'jobs.sqlite'));importer=new ManualImporter({...options,jobs});
 for(const item of fingerprints){const result=await importer.import({...item,confirmed:true});assert.equal(result.id,item.id);assert.equal(result.alreadyImported,true);}
 assert.equal(jobs.all().length,fingerprints.length);assert.equal(jobs.notifications().length,notificationIds.length);assert.ok(jobs.notifications().every(n=>n.read_at));
 check('Restart and repeat imports preserve job IDs, copies and notification read state');
 const first=fingerprints[0],failedImporter=new ManualImporter({...options,jobs,inspect:async()=>{throw new Error('Simulated inspector outage');}});
 await assert.rejects(failedImporter.import({...first,confirmed:true}),/Simulated inspector outage/);assert.equal(jobs.get(first.id).state,'attention');
 assert.equal(jobs.notifications()[0].state,'attention');
 jobs.close();jobs=new JobStore(path.join(destination,'jobs.sqlite'));importer=new ManualImporter({...options,jobs});
 const recovered=await importer.import({...first,confirmed:true});assert.equal(recovered.alreadyImported,true);assert.equal(jobs.get(first.id).state,'imported');
 assert.ok(jobs.history(first.id).some(e=>e.event.includes('needs review')));
 check('Inspector outage preserves failure history and recovers after restart without recopying');
 for(const item of fingerprints){assert.equal(await sha256(item.source),item.sha256);assert.equal(await sha256(item.target),item.sha256);assert.equal((await stat(item.source)).mtimeMs,item.sourceMtime);assert.equal((await stat(item.target)).mtimeMs,item.targetMtime);}
 check('Original and copied PDF hashes and modification times remain unchanged');report.passed=true;
}catch(error){report.failure=error.message;process.exitCode=1;}
finally{jobs.close();metadata.close();await writeFile(path.join(destination,'report.json'),JSON.stringify(report,null,2),{flag:'wx'});}
console.log(JSON.stringify({destination,...report}));
