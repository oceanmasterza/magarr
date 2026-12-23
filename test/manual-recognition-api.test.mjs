import test from 'node:test';
import assert from 'node:assert/strict';
import {MetadataStore} from '../src/metadata-store.mjs';
import {createApi} from '../src/api.mjs';
test('recognition route requires authentication and serves evidence without writes',async()=>{
 const metadata=new MetadataStore(':memory:'),token='test-only-recognition-token-'.repeat(4),calls=[];
 const expected={relativePath:'test.pdf',sha256:'a'.repeat(64),size:12,existingIssueIds:['known'],identity:'previously-imported'};
 const server=createApi({metadata,token,manualImporter:{recognitionEvidence:async input=>{calls.push(input);return expected;}}});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const base=`http://127.0.0.1:${server.address().port}`;
 try{
  assert.equal((await fetch(base+'/api/v1/manual-recognition?relativePath=test.pdf')).status,401);assert.equal(calls.length,0);
  const result=await fetch(base+'/api/v1/manual-recognition?relativePath=test.pdf',{headers:{Authorization:`Bearer ${token}`}});
  assert.equal(result.status,200);assert.deepEqual(await result.json(),expected);assert.deepEqual(calls,[{relativePath:'test.pdf'}]);
  assert.equal(metadata.list('issue').length,0);assert.equal(metadata.list('publication').length,0);
  for(const asset of ['/bulk-import.js','/import-recognition.js'])assert.equal((await fetch(base+asset)).status,200);
 }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));metadata.close();}
});
