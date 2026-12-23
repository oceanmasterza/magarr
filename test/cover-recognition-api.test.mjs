import test from 'node:test';
import assert from 'node:assert/strict';
import {MetadataStore} from '../src/metadata-store.mjs';
import {createApi} from '../src/api.mjs';
import {CoverRecognition} from '../src/cover-recognition.mjs';
test('cover API authenticates, hides key and analyzes without catalogue writes',async()=>{
 const metadata=new MetadataStore(':memory:'),token='test-session-token'.repeat(4),secret='private-cover-key'.repeat(4),calls=[];
 const coverRecognition=new CoverRecognition({settings:{enabled:true,endpoint:'https://covers.invalid',token:secret},manualImporter:{resolveManualSource:async p=>p,recognitionEvidence:async()=>({sha256:'a'.repeat(64)})},renderer:async()=>({bytes:Buffer.from('cover-image'),mimeType:'image/jpeg'}),fetchImpl:async(url,options)=>{calls.push({url,options});return Response.json({publicationTitle:'Example',coverDate:null,releaseDate:null,evidence:[]});}});
 const server=createApi({metadata,token,coverRecognition});await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port+'/api/v1/cover-recognition';
 try{for(const [path,method] of [['','GET'],['/settings','PUT'],['/test','POST'],['/analyze','POST']])assert.equal((await fetch(base+path,{method,...(method==='GET'?{}:{body:'{}'})})).status,401);
 const headers={Authorization:'Bearer '+token,'Content-Type':'application/json'};const status=await(await fetch(base,{headers})).json();assert.equal(status.hasToken,true);assert.equal(JSON.stringify(status).includes(secret),false);assert.equal(Object.hasOwn(status,'token'),false);
 assert.equal((await fetch(base+'/analyze',{method:'POST',headers,body:JSON.stringify({relativePath:'issue.pdf'})})).status,200);assert.equal(calls.length,1);assert.equal(calls[0].url,'https://covers.invalid/v1/recognize');assert.deepEqual(Object.keys(JSON.parse(calls[0].options.body)).sort(),['imageBase64','mimeType']);assert.equal(metadata.list('publication').length,0);assert.equal(metadata.list('issue').length,0);
 }finally{server.closeAllConnections();await new Promise(r=>server.close(r));metadata.close();}
});
