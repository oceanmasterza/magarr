import test from 'node:test';
import assert from 'node:assert/strict';
import {createCipheriv} from 'node:crypto';
import {Readable} from 'node:stream';
import {EventEmitter} from 'node:events';
import {encrypt} from 'megajs';
import {parseMegaLink,classifyDownload} from '../src/download-hosts.mjs';
import {openMegaDownload,megaPublicMetadata} from '../src/mega-download.mjs';
async function fixture(size=300001){
 const plain=Buffer.alloc(size);for(let i=0;i<size;i++)plain[i]=i%251;
 const encoder=encrypt(Buffer.from(Array.from({length:24},(_,i)=>i+1))),chunks=[];await new Promise((resolve,reject)=>{encoder.on('data',chunk=>chunks.push(chunk));encoder.once('end',resolve);encoder.once('error',reject);Readable.from([Buffer.from(plain)]).pipe(encoder);});
 const key=encoder.key,aes=Buffer.alloc(16);for(let i=0;i<16;i++)aes[i]=key[i]^key[i+16];
 const text=Buffer.from('MEGA'+JSON.stringify({n:'fixture.pdf'})),padded=Buffer.alloc(Math.ceil(text.length/16)*16);text.copy(padded);const cipher=createCipheriv('aes-128-cbc',aes,Buffer.alloc(16));cipher.setAutoPadding(false);
 return {plain,key,url:'https://mega.nz/file/ABCDEFGH#'+key.toString('base64url'),encrypted:Buffer.concat(chunks),result:{s:size,at:Buffer.concat([cipher.update(padded),cipher.final()]).toString('base64url'),g:'https://download.example.invalid/object?ticket=fixture'}};
}
const response=(bytes,statusCode=200)=>Object.assign(Readable.from([bytes]),{statusCode,headers:{'content-length':String(bytes.length)}});
const collect=async stream=>{const chunks=[];for await(const chunk of stream)chunks.push(chunk);return Buffer.concat(chunks);};
test('Mega recognizes strict public file links without sending key fragments to transport',async()=>{
 const f=await fixture();assert.equal(classifyDownload(f.url).provider,'mega');assert.equal(parseMegaLink('https://mega.co.nz/#!ABCDEFGH!'+f.key.toString('base64url')).url,f.url);
 for(const value of [f.url.replace('/file/','/folder/'),f.url+'&evil',f.url.replace('https:','http:'),f.url.replace('mega.nz','mega.nz.evil.invalid'),f.url.replace('ABCDEFGH','ABC'),f.url.replace('/file/','/file/../file/')+'?x=1'])assert.throws(()=>parseMegaLink(value));
 let handle,requestUrl;const opened=await openMegaDownload(f.url,{maxBytes:500000,metadata:async id=>{handle=id;return f.result;},request:async url=>{requestUrl=url;return response(f.encrypted);}});
 assert.equal(handle,'ABCDEFGH');assert.ok(!requestUrl.includes(f.key.toString('base64url')));assert.equal(new URL(requestUrl).pathname,'/object/0-'+(f.result.s-1));assert.equal(new URL(requestUrl).search,'?ticket=fixture');assert.equal(opened.resumeSupported,false);assert.deepEqual(await collect(opened.stream),f.plain);
});
test('Mega full-file MAC rejects ciphertext corruption before successful completion',async()=>{
 const f=await fixture(130003);const corrupted=Buffer.from(f.encrypted);corrupted[corrupted.length-1]^=1;
 const opened=await openMegaDownload(f.url,{metadata:async()=>f.result,request:async()=>response(corrupted)});
 await assert.rejects(collect(opened.stream),/MAC|integrity|verification/i);
});
test('Mega authenticates arbitrarily fragmented ciphertext without depending on transport chunk sizes',async()=>{
 const f=await fixture(103),raw=Object.assign(Readable.from([...f.encrypted].map(byte=>Buffer.from([byte]))),{statusCode:200,headers:{}});
 const opened=await openMegaDownload(f.url,{metadata:async()=>f.result,request:async()=>raw});assert.deepEqual(await collect(opened.stream),f.plain);
});
test('Mega wrong keys, excessive size, truncated bodies and quota failures fail closed',async()=>{
 const f=await fixture(101);let requests=0;const request=async()=>{requests++;return response(f.encrypted);};
 await assert.rejects(openMegaDownload(f.url,{maxBytes:100,metadata:async()=>f.result,request}),/size/);assert.equal(requests,0);
 const badKey=Buffer.from(f.key);badKey[0]^=1;await assert.rejects(openMegaDownload(f.url.slice(0,f.url.indexOf('#')+1)+badKey.toString('base64url'),{metadata:async()=>f.result,request}),/key/);assert.equal(requests,0);
 await assert.rejects(openMegaDownload(f.url,{metadata:async()=>f.result,request:async()=>response(f.encrypted,509)}),/quota/);
 const partial=Object.assign(Readable.from([f.encrypted.subarray(0,20)]),{statusCode:200,headers:{}}),opened=await openMegaDownload(f.url,{metadata:async()=>f.result,request:async()=>partial});await assert.rejects(collect(opened.stream),/incomplete/);
});
test('Mega cancellation destroys its own stream and never starts shared external processes',async()=>{
 const f=await fixture(1000),controller=new AbortController(),raw=Object.assign(new Readable({read(){}}),{statusCode:200,headers:{}});
 const opened=await openMegaDownload(f.url,{signal:controller.signal,metadata:async()=>f.result,request:async()=>raw});const pending=collect(opened.stream);controller.abort();await assert.rejects(pending);assert.equal(raw.destroyed,true);
});
test('Mega API pins public DNS and posts only the public file handle',async()=>{
 let body,opts;const requestFn=(url,options,callback)=>{opts=options;assert.ok(String(url).startsWith('https://g.api.mega.co.nz/cs?'));const req=new EventEmitter();req.setTimeout=()=>{};req.end=value=>{body=JSON.parse(value);queueMicrotask(()=>callback(response(Buffer.from('[{"s":123}]'))));};return req;};
 const result=await megaPublicMetadata('ABCDEFGH',{lookupFn:async()=>[{address:'8.8.8.8',family:4}],requestFn});assert.equal(result.s,123);assert.deepEqual(body,[{a:'g',g:1,ssl:2,p:'ABCDEFGH'}]);assert.equal(opts.agent,false);opts.lookup('ignored',{all:true},(err,answers)=>assert.deepEqual(answers,[{address:'8.8.8.8',family:4}]));
 await assert.rejects(megaPublicMetadata('ABCDEFGH',{lookupFn:async()=>[{address:'127.0.0.1',family:4}],requestFn}),/address_blocked/);
});
