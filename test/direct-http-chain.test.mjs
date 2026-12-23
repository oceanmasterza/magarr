import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {mkdtemp,mkdir,writeFile,readFile,readdir,open} from 'node:fs/promises';
import {DirectDownloads,directSettings,hostStatusReason,looksLikeWebPage,inspectionReason} from '../src/direct-downloads.mjs';
import {DirectFeeds} from '../src/direct-feeds.mjs';
import {pinnedRequest,redirectHeaders,transferReason} from '../src/direct-download-network.mjs';
import {JobStore} from '../src/jobs.mjs';

// Synthetic payload: a PDF header followed by filler. No real publication bytes.
const pdf=Buffer.concat([Buffer.from('%PDF-1.4\n'),Buffer.alloc(200000,0x41)]);
const etag='"fixture-v1"';

// Every https://<any host>/<path> request is served by this loopback server, so
// redirects, ranges and stalls run through the real pinnedRequest code path.
async function fakeHost(){
 const seen=[],sockets=new Set();
 const server=http.createServer((req,res)=>{
  const url=new URL(req.url,'http://fixture');seen.push({host:req.headers.host,path:url.pathname,range:req.headers.range,ifRange:req.headers['if-range'],authorization:req.headers.authorization});
  const sendPdf=()=>{
   const match=/^bytes=(\d+)-$/.exec(req.headers.range||'');
   if(match&&req.headers['if-range']===etag){const offset=Number(match[1]);res.writeHead(206,{'content-type':'application/pdf','content-length':pdf.length-offset,'content-range':`bytes ${offset}-${pdf.length-1}/${pdf.length}`,etag});return res.end(pdf.subarray(offset));}
   res.writeHead(200,{'content-type':'application/pdf','content-length':pdf.length,etag});res.end(pdf);
  };
  if(url.pathname==='/file.pdf')return sendPdf();
  if(url.pathname==='/start')return res.writeHead(302,{location:'https://cdn.fixture.example/file.pdf'}).end();
  if(url.pathname==='/loop')return res.writeHead(302,{location:'https://files.fixture.example/loop'}).end();
  if(url.pathname==='/downgrade')return res.writeHead(302,{location:'http://files.fixture.example/file.pdf'}).end();
  // First request is cut half way; the retry is redirected to another origin.
  if(url.pathname==='/flaky'){if(!req.headers.range){res.writeHead(200,{'content-type':'application/pdf','content-length':pdf.length,etag});res.write(pdf.subarray(0,100000),()=>req.socket.destroy());return;}return res.writeHead(302,{location:'https://cdn.fixture.example/file.pdf'}).end();}
  if(url.pathname==='/login')return res.writeHead(200,{'content-type':'text/html; charset=utf-8'}).end('<html><body>Sign in to download</body></html>');
  if(url.pathname==='/disguised')return res.writeHead(200,{'content-type':'application/octet-stream',etag}).end('\ufeff \n<!DOCTYPE html><html><body>Quota exceeded</body></html>');
  if(url.pathname==='/garbage')return res.writeHead(200,{'content-type':'application/octet-stream'}).end('not a document at all');
  if(url.pathname==='/declared-huge')return res.writeHead(200,{'content-type':'application/pdf','content-length':5*1048576}).end();
  if(url.pathname==='/endless'){res.writeHead(200,{'content-type':'application/pdf'});const chunk=Buffer.alloc(262144,0x42);res.write('%PDF-1.4\n');let sent=0;const pump=()=>{if(res.destroyed||sent>=12)return res.end();sent++;res.write(chunk,pump);};return pump();}
  if(url.pathname==='/stall'){res.writeHead(200,{'content-type':'application/pdf','content-length':pdf.length,etag});res.write(pdf.subarray(0,5000));return;}
  if(url.pathname==='/silent')return;
  if(url.pathname==='/feed.json')return res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify({items:[{id:'issue-1',url:'https://files.fixture.example/file.pdf',filename:'Fixture 001.pdf'}]}));
  if(url.pathname==='/feed-html')return res.writeHead(200,{'content-type':'text/html'}).end('<html>Blocked</html>');
  if(url.pathname==='/gone')return res.writeHead(404).end('missing');
  if(url.pathname==='/forbidden')return res.writeHead(403).end('denied');
  res.writeHead(500).end();
 });
 server.on('connection',socket=>{sockets.add(socket);socket.on('close',()=>sockets.delete(socket));});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const port=server.address().port;
 const request=(url,options={})=>pinnedRequest(url,{...options,timeoutMs:400,lookupFn:async()=>[{address:'93.184.216.34',family:4}],requestFn:(target,settings,done)=>http.get({host:'127.0.0.1',port,path:target.pathname+target.search,headers:{...settings.headers,host:target.host},signal:settings.signal},done)});
 return {seen,request,close:()=>new Promise(resolve=>{for(const socket of sockets)socket.destroy();server.close(resolve);})};
}

async function fixture(source,run,{filename='issue.pdf',options={}}={}){
 const host=await fakeHost(),root=await mkdtemp(path.join(os.tmpdir(),'magarr-direct-chain-')),downloadRoot=path.join(root,'downloads');
 await mkdir(path.join(root,'runtime/connection-secrets'),{recursive:true});await writeFile(path.join(root,'runtime/connection-secrets/direct-sources.json'),JSON.stringify({'direct-chain':source}));
 const jobs=new JobStore(path.join(root,'runtime/jobs.sqlite')),imported=[];
 // Same header rule as the real PDF inspection, without needing pdfinfo on the test host.
 const inspect=async file=>{const handle=await open(file,'r'),header=Buffer.alloc(8);try{await handle.read(header,0,8,0);}finally{await handle.close();}if(!header.toString('ascii').startsWith('%PDF-'))throw new Error('File is not a PDF');return {format:'pdf'};};
 const service=new DirectDownloads({root,jobs,downloadRoot,metadata:{get:()=>({})},inspect,importer:{import:async input=>{imported.push(input);return {id:'manual-copy'};}},request:host.request,record:{revision:0,...directSettings({enabled:true,maxFileMiB:2,minimumFreeSpaceMiB:128})},...options});
 const job={id:'direct-chain',protocol:'direct',provider:'https',filename,title:filename,state:'queued',issueId:'issue-7'};jobs.save(job);
 const staged=async()=>{try{return await readdir(path.join(downloadRoot,'.magarr-direct'));}catch(error){if(error.code==='ENOENT')return [];throw error;}};
 try{await run({host,service,jobs,job,downloadRoot,imported,staged});}finally{jobs.close();await host.close();}
}

test('a redirected direct link is downloaded, verified and handed to import with progress visible',()=>fixture('https://files.fixture.example/start',async({host,service,jobs,job,downloadRoot,imported})=>{
 await service.run(job);const done=jobs.get(job.id);
 assert.equal(done.workerError,undefined);assert.equal(done.state,'awaiting-review');
 assert.deepEqual(host.seen.map(row=>row.host+row.path),['files.fixture.example/start','cdn.fixture.example/file.pdf']);
 const shown=service.status().items[0];assert.equal(shown.receivedBytes,pdf.length);assert.equal(shown.totalBytes,pdf.length);assert.equal(shown.issueId,'issue-7');
 assert.deepEqual(await readFile(path.join(downloadRoot,done.relativePath)),pdf);
 await service.import({id:job.id,issueId:'issue-7',confirmed:true});assert.equal(imported[0].relativePath,done.relativePath);assert.equal(jobs.get(job.id).state,'completed');
}));

test('resume keeps Range and If-Range across a redirect to another origin',()=>fixture('https://files.fixture.example/flaky',async({host,service,jobs,job,downloadRoot})=>{
 await service.run(job);const cut=jobs.get(job.id);assert.equal(cut.state,'failed');assert.equal(cut.workerError,'download_connection_lost');assert.equal(service.status().items[0].canResume,true);
 const bytes=cut.resume.bytes;assert.ok(bytes>0&&bytes<pdf.length);
 await service.resume(job.id);await service.run(jobs.get(job.id));const done=jobs.get(job.id);
 assert.equal(done.workerError,undefined);assert.equal(done.state,'awaiting-review');
 const final=host.seen.at(-1);assert.equal(final.host,'cdn.fixture.example');assert.equal(final.range,`bytes=${bytes}-`);assert.equal(final.ifRange,etag);
 assert.deepEqual(await readFile(path.join(downloadRoot,done.relativePath)),pdf);
}));

test('cross-origin redirects drop credentials but keep transfer headers',()=>{
 const headers={Authorization:'Bearer private',Cookie:'session=private',Range:'bytes=5-','If-Range':etag,'Accept-Encoding':'identity'};
 assert.deepEqual(redirectHeaders(headers,false),{Range:'bytes=5-','If-Range':etag,'Accept-Encoding':'identity'});assert.equal(redirectHeaders(headers,true),headers);
});

test('an HTML page served instead of the document fails with a reason and is never offered for import or resume',async()=>{
 await fixture('https://files.fixture.example/login',async({service,jobs,job,staged})=>{await service.run(job);assert.equal(jobs.get(job.id).state,'failed');assert.equal(jobs.get(job.id).workerError,'host_returned_web_page');assert.deepEqual(await staged(),[]);await assert.rejects(service.import({id:job.id,issueId:'issue-7',confirmed:true}),/review_required/);});
 await fixture('https://files.fixture.example/disguised',async({service,jobs,job})=>{await service.run(job);assert.equal(jobs.get(job.id).workerError,'host_returned_web_page');assert.equal(service.status().items[0].canResume,false);});
 await fixture('https://files.fixture.example/garbage',async({service,jobs,job})=>{await service.run(job);assert.equal(jobs.get(job.id).state,'failed');assert.equal(jobs.get(job.id).workerError,'file_is_not_a_pdf');});
 assert.equal(looksLikeWebPage(Buffer.from('%PDF-1.7')),false);assert.equal(looksLikeWebPage(Buffer.from('PK\u0003\u0004')),false);assert.equal(looksLikeWebPage(Buffer.from('  ')),false);assert.equal(looksLikeWebPage(Buffer.from('\r\n<html>')),true);
});

test('declared and streamed oversize responses stop at the configured limit',async()=>{
 await fixture('https://files.fixture.example/declared-huge',async({service,jobs,job,staged})=>{await service.run(job);assert.equal(jobs.get(job.id).workerError,'direct_size_limit');assert.deepEqual(await staged(),[]);});
 await fixture('https://files.fixture.example/endless',async({service,jobs,job})=>{await service.run(job);const stopped=jobs.get(job.id);assert.equal(stopped.state,'failed');assert.equal(stopped.workerError,'direct_size_limit');assert.ok(stopped.receivedBytes<=2*1048576);});
});

test('a host that stalls before or during the body times out with a reason',async()=>{
 await fixture('https://files.fixture.example/silent',async({service,jobs,job})=>{await service.run(job);assert.equal(jobs.get(job.id).state,'failed');assert.equal(jobs.get(job.id).workerError,'download_timeout');});
 await fixture('https://files.fixture.example/stall',async({service,jobs,job})=>{await service.run(job);const stalled=jobs.get(job.id);assert.equal(stalled.state,'failed');assert.equal(stalled.workerError,'download_timeout');assert.equal(stalled.receivedBytes,5000);assert.equal(service.status().items[0].canResume,true);});
});

test('the overall time limit is reported as a failure, not as a user cancellation',()=>fixture('https://files.fixture.example/stall',async({host,service,jobs,job})=>{
 service.timeLimitMs=100;service.request=(url,options)=>host.request(url,options).then(response=>response);await service.run(job);
 assert.equal(jobs.get(job.id).state,'failed');assert.equal(jobs.get(job.id).workerError,'direct_time_limit');
}));

test('host refusals, redirect loops and HTTPS downgrades each name their reason',async()=>{
 for(const [route,reason] of [['gone','host_file_not_found'],['forbidden','host_access_denied'],['loop','download_redirect_limit'],['downgrade','invalid_download_url']])await fixture('https://files.fixture.example/'+route,async({service,jobs,job})=>{await service.run(job);assert.equal(jobs.get(job.id).state,'failed',route);assert.equal(jobs.get(job.id).workerError,reason,route);});
 assert.equal(hostStatusReason(503),'host_server_error');assert.equal(hostStatusReason(416),'host_range_rejected');assert.equal(hostStatusReason(418),'host_download_failed');
 assert.equal(transferReason(Object.assign(Error('getaddrinfo ENOTFOUND private.example'),{code:'ENOTFOUND'})),'download_host_not_found');assert.equal(transferReason(Error('https://private.example/?token=secret')),'direct_transfer_failed');
 assert.equal(inspectionReason(Error('PDF inspection executable is not configured')),'pdf_inspection_executable_is_not_configured');assert.equal(inspectionReason(Object.assign(Error("ENOENT: no such file, open 'C:\\\\private'"),{code:'ENOENT',syscall:'open'})),'document_validation_failed');assert.equal(inspectionReason(Error('Command failed: C:\\tools\\pdfinfo.exe')),'document_validation_failed');
});

test('a download folder that refuses hard links still completes by renaming the finished attempt',()=>fixture('https://files.fixture.example/file.pdf',async({service,jobs,job,downloadRoot,staged})=>{
 await service.run(job);const done=jobs.get(job.id);assert.equal(done.workerError,undefined);assert.equal(done.state,'awaiting-review');assert.deepEqual(await readFile(path.join(downloadRoot,done.relativePath)),pdf);assert.equal((await staged()).length,1);
},{options:{linkFile:async()=>{throw Object.assign(Error('operation not permitted'),{code:'EPERM'});}}}));

test('a feed that answers with a web page, a missing page or a refusal reports why instead of an empty preview',async()=>{
 const host=await fakeHost();let now=1000000;const feed=route=>({id:route,name:route,url:'https://feeds.fixture.example/'+route,enabled:true,autoQueue:false,intervalMinutes:60});
 try{
  const service=new DirectFeeds({directDownloads:{queue:async()=>{}},record:{revision:0,items:['feed-html','gone','forbidden','feed.json'].map(route=>({...feed(route),id:route.replace('.','-')}))},request:host.request,clock:()=>now});
  for(const [id,reason] of [['feed-html','direct_feed_not_json'],['gone','direct_feed_not_found'],['forbidden','direct_feed_access_denied']]){await service.refresh(id);const shown=service.status().items.find(item=>item.id===id);assert.equal(shown.status,'failed',id);assert.equal(shown.error,reason,id);}
  await service.refresh('feed-json');const ready=service.status().items.find(item=>item.id==='feed-json');assert.equal(ready.status,'preview-ready');assert.equal(ready.error,null);assert.deepEqual(ready.preview.map(row=>[row.filename,row.host,row.provider]),[['Fixture 001.pdf','files.fixture.example','https']]);
 }finally{await host.close();}
});
