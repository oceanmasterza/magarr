import test from 'node:test';
import assert from 'node:assert/strict';
import {CoverRecognition,validateCoverRecognitionSettings,normalizeCoverResult} from '../src/cover-recognition.mjs';
test('cover recognition sends image only and caches content without metadata mutation',async()=>{
 let calls=0;const service=new CoverRecognition({manualImporter:{resolveManualSource:async()=>'/private/title.pdf',recognitionEvidence:async()=>({sha256:'abc'})},renderer:async()=>({bytes:Buffer.from('image'),mimeType:'image/jpeg'}),settings:{enabled:true,endpoint:'https://gateway.example',token:'secret'},fetchImpl:async(url,options)=>{calls++;assert.equal(options.redirect,'error');assert.deepEqual(JSON.parse(options.body),{imageBase64:'aW1hZ2U=',mimeType:'image/jpeg'});return new Response(JSON.stringify({publicationTitle:'Example',coverDate:'2026-10',confidence:.9}));}});
 assert.equal((await service.recognize({relativePath:'private.pdf'})).datePrecision,'month');assert.equal((await service.recognize({relativePath:'private.pdf'})).cached,true);assert.equal(calls,1);assert.equal(service.status().token,undefined);
});
test('cover settings reject unsafe endpoint protocols and dates remain unknown',()=>{
 assert.deepEqual(normalizeCoverResult({models:{ocr:{name:'glm-ocr:bf16',digest:null},vision:{name:'vision',digest:'invalid'}}}).models,{ocr:{name:'glm-ocr:bf16',digest:null},vision:{name:'vision',digest:null}});
 assert.throws(()=>validateCoverRecognitionSettings({endpoint:'http://192.168.evil.com',allowInsecureLan:true}));
 assert.throws(()=>validateCoverRecognitionSettings({endpoint:'http://example.com',allowInsecureLan:true}));assert.throws(()=>validateCoverRecognitionSettings({endpoint:'file:///secret'}));assert.equal(validateCoverRecognitionSettings({endpoint:'http://192.168.1.5:9000',allowInsecureLan:true}).enabled,false);assert.equal(normalizeCoverResult({coverDate:'2026-02-31'}).coverDate,'');assert.equal(normalizeCoverResult({}).datePrecision,'unknown');
});
test('health rejects unrelated HTTP success and oversized JSON',async()=>{
 for(const body of ['{}',JSON.stringify({status:'loading'}),'x'.repeat(16385)]){const service=new CoverRecognition({settings:{endpoint:'https://gateway.example'},fetchImpl:async()=>new Response(body)});await assert.rejects(service.test());}
});
test('settings persistence requires revision and preserves masked token; health sends no secret',async()=>{
 let saved;const service=new CoverRecognition({settings:{token:'secret',endpoint:'https://gateway.example'},persist:async r=>{saved=r;},fetchImpl:async(url,options)=>{assert.equal(options.headers,undefined);assert.equal(options.redirect,'error');return new Response(JSON.stringify({status:'ready'}));}});
 await service.save({expectedRevision:0,token:'',automaticFallback:true});assert.equal(saved.token,'secret');assert.equal(service.status().revision,1);assert.equal(service.status().automaticFallback,true);await assert.rejects(service.save({expectedRevision:0}),{status:409});assert.deepEqual(await service.test(),{ok:true,ready:true});
 const normalized=normalizeCoverResult({evidence:['cover title','date'],modelDigest:'a'.repeat(64),models:['model']});assert.deepEqual(normalized.evidence,['cover title','date']);assert.equal(normalized.modelDigest,'a'.repeat(64));
});
