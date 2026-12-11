import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {Covers} from '../src/covers.mjs';
import {createApi} from '../src/api.mjs';
import {defaultProfile} from '../src/quality.mjs';
test('covers reuse a cached derivative without opening or modifying the library PDF',async()=>{
 await mkdir('runtime/test',{recursive:true});const root=await mkdtemp(path.resolve('runtime/test/covers-')),hash='a'.repeat(64),bytes=Buffer.from('cached-image');await mkdir(path.join(root,'runtime/covers'),{recursive:true});await writeFile(path.join(root,'runtime/covers',hash+'.png'),bytes);
 const metadata={get:(kind,id)=>kind==='publication'&&id==='known'?{}:kind==='issue'?{document:{editionId:'edition'}}:kind==='edition'?{document:{publicationId:'known'}}:null};
 const covers=new Covers({root,metadata,pdfinfo:path.resolve('unavailable/pdfinfo'),jobs:{all:()=>[{state:'imported',issueId:'issue',import:{sha256:hash,destination:'unavailable.pdf'}}]}});
 assert.deepEqual(await covers.get('known'),bytes);assert.equal(await covers.get('unknown'),null);
});
test('cutoff view keeps ambiguous quality separate and excludes met cutoffs',async()=>{
 const profile={...defaultProfile,upgradeCutoff:10},job=(issueId,title)=>({state:'imported',issueId,title,qualityProfile:profile,import:{sha256:'a'.repeat(64),size:5000000}});
 const server=createApi({token:'t'.repeat(40),metadata:{get:()=>null},profiles:{list:()=>[{document:profile}]},jobs:{all:()=>[job('met','Magazine truepdf'),job('unmet','Magazine PDF'),job('unknown','Magazine')]}});await new Promise(r=>server.listen(0,'127.0.0.1',r));
 try{const response=await fetch('http://127.0.0.1:'+server.address().port+'/api/v1/cutoff-unmet',{headers:{Authorization:'Bearer '+'t'.repeat(40)}});assert.equal(response.status,200);assert.deepEqual((await response.json()).items.map(i=>[i.issueId,i.score,i.status]),[['unmet',0,'Cutoff unmet'],['unknown',null,'Review required']]);}finally{await new Promise(r=>server.close(r));}
});
