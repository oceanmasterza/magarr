// Synthetic stand-in for scripts/telegram_bridge.py. It never contacts Telegram.
// The request's "mode" selects one behaviour of the line protocol to reproduce.
// Without a mode it answers the adapter's real actions as one small synthetic account (see "account" below),
// so the service and the web page can be driven through sign-in, a channel, a search and a download.
import {openSync,writeSync,closeSync,existsSync,statSync,truncateSync,readFileSync,writeFileSync} from 'node:fs';
import path from 'node:path';
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
let input='';process.stdin.setEncoding('utf8');for await(const chunk of process.stdin)input+=chunk;
const request=JSON.parse(input),out=text=>new Promise(resolve=>process.stdout.write(text,resolve));
// Synthetic account: code 11111 needs the two-step password, 22222 signs in, 99999 has expired.
const account={
 code:{'11111':{ok:true,authorized:false,passwordRequired:true},'22222':{ok:true,authorized:true},'99999':{ok:false,error:'telegram_code_expired'}},
 password:'fixture-two-step',
 channels:{'@flowermags':{id:'-1001000000001',title:'Flower Magazines',username:'flowermags',latestId:6},'-1001000000001':{id:'-1001000000001',title:'Flower Magazines',username:'flowermags',latestId:6},'@privatemags':'telegram_channel_private'},
 media:[
  {messageId:1,type:'document',name:'The Flower Arranger - January 2026.pdf',size:300000,extension:'pdf',date:'2026-01-05T08:00:00Z',caption:'January issue',protected:false},
  {messageId:2,type:'document',name:'The Flower Arranger - February 2026.epub',size:120000,extension:'epub',date:'2026-02-05T08:00:00Z',caption:'',protected:false},
  {messageId:3,type:'document',name:'Amateur Gardening - 14 March 2026.cbz',size:200000,extension:'cbz',date:'2026-03-14T08:00:00Z',caption:'',protected:false},
  {messageId:4,type:'document',name:'Amateur Gardening - 21 March 2026.pdf',size:150000,extension:'pdf',date:'2026-03-21T08:00:00Z',caption:'Saving restricted by the channel',protected:true},
  {messageId:5,type:'photo',name:'cover-preview.jpg',size:40000,extension:'jpg',date:'2026-03-22T08:00:00Z',caption:'',protected:false},
  {messageId:6,type:'document',name:'Unrelated Weekly 2026-03-23.pdf',size:90000,extension:'pdf',date:'2026-03-23T08:00:00Z',caption:'',protected:false}]};
const sessionFile=request.privateRoot?path.join(request.privateRoot,'fake-session.json'):null;
const signedIn=()=>{try{return JSON.parse(readFileSync(sessionFile,'utf8')).authorized===true;}catch{return false;}};
const answer=value=>out(JSON.stringify(value)+'\n');
if(!request.mode){
 const action=request.action;
 if(action==='dependency')await answer({ok:true,version:'synthetic'});
 else if(action==='auth-status')await answer({ok:true,authorized:signedIn()});
 else if(action==='send-code')await answer(/^\+\d+0000000$/.test(request.phone)?{ok:false,error:'telegram_invalid_phone'}:{ok:true,authorized:false,phoneCodeHash:'synthetic-code-hash'});
 else if(action==='verify-code'){const result=account.code[request.code]||{ok:false,error:'telegram_invalid_code'};if(result.authorized)writeFileSync(sessionFile,'{"authorized":true}');await answer(result);}
 else if(action==='verify-password'){if(request.password===account.password){writeFileSync(sessionFile,'{"authorized":true}');await answer({ok:true,authorized:true});}else await answer({ok:false,error:'telegram_invalid_password'});}
 else if(!signedIn())await answer({ok:false,error:'telegram_login_required'});
 else if(action==='resolve'){const found=account.channels[request.channel];await answer(!found?{ok:false,error:'telegram_channel_not_found'}:typeof found==='string'?{ok:false,error:found}:{ok:true,...found});}
 else if(action==='history')await answer({ok:true,items:account.media,nextOffset:1,complete:true});
 else if(action==='new')await answer({ok:true,items:[],lastSeenId:6,more:false});
 else if(action==='download'){
  const item=account.media.find(entry=>entry.messageId===request.messageId);
  if(!item)await answer({ok:false,error:'telegram_media_unavailable'});
  else if(item.protected)await answer({ok:false,error:'telegram_protected_content'});
  // The CBZ breaks off half-way on its first attempt, so resume can be exercised.
  else{request.mode='download';request.step=20000;request.delay=Number(process.env.MAGARR_FAKE_TELEGRAM_DELAY_MS)||5;request.head=item.extension==='pdf'?'%PDF-1.7\n':'PK\x03\x04';if(item.messageId===3&&!request.resume)request.stopAfter=100000;}
 }
 else await answer({ok:false,error:'telegram_unknown_action'});
 if(!request.mode)process.exit(0);
}
switch(request.mode){
 case 'echo':await out(JSON.stringify({ok:true,action:request.action,hasCredentials:!!request.credentials?.apiId,privateRoot:typeof request.privateRoot})+'\n');break;
 case 'split':{
  // One answer delivered in three writes, cutting a multi-byte character and using Windows line endings.
  const bytes=Buffer.from(JSON.stringify({ok:true,items:[{name:'Café Flower – été.pdf'}]})+'\r\n','utf8'),cut=bytes.indexOf(0xc3)+1;
  await out(bytes.subarray(0,cut));await sleep(40);await out(bytes.subarray(cut,cut+9));await sleep(40);await out(bytes.subarray(cut+9));break;
 }
 case 'large':await out(JSON.stringify({ok:true,items:Array.from({length:20000},(_,i)=>({messageId:i+1,name:'Flower Magazine '+i+'.pdf',caption:'x'.repeat(100)}))})+'\n');break;
 case 'oversize':await out('"'+'x'.repeat(request.bytes));await sleep(5000);break;
 case 'no-newline':await out('\n\n'+JSON.stringify({progress:true,bytes:1,total:2})+'\n'+JSON.stringify({ok:true,tail:true}));break;
 case 'garbage':await out('Traceback is not JSON\n');await sleep(5000);break;
 case 'array':await out('[1,2]\n');await sleep(5000);break;
 case 'crash':process.stderr.write('Traceback (most recent call last):\nRuntimeError: synthetic crash\n');process.exit(1);break;
 case 'no-module':process.stderr.write("ModuleNotFoundError: No module named 'telethon'\n");process.exit(1);break;
 case 'no-python':process.stderr.write("No Python at 'C:\\synthetic\\python.exe'\n");process.exit(103);break;
 case 'hang':await sleep(60000);break;
 case 'flood':await out(JSON.stringify({ok:false,error:'telegram_flood_wait',retryAfter:7})+'\n');break;
 case 'odd-error':await out(JSON.stringify({ok:false,error:'C:\\private\\path leaked'})+'\n');break;
 case 'download':{
  // Mirrors the adapter contract: exclusive create, or continue Magarr's own partial when resume is set.
  const head=Buffer.from(request.head||'%PDF-1.7\n','latin1'),body=Buffer.concat([head,Buffer.alloc(Math.max(0,request.expectedSize-head.length),0x61)]).subarray(0,request.expectedSize);
  let offset=0;
  if(request.resume&&existsSync(request.destination)){offset=statSync(request.destination).size;offset-=offset%request.step;truncateSync(request.destination,offset);}
  else if(existsSync(request.destination)){await out(JSON.stringify({ok:false,error:'telegram_destination_exists'})+'\n');break;}
  const handle=openSync(request.destination,offset?'r+':'wx');
  try{
   for(let at=offset;at<body.length;at+=request.step){
    writeSync(handle,body.subarray(at,at+request.step),0,Math.min(request.step,body.length-at),at);
    await out(JSON.stringify({progress:true,bytes:Math.min(body.length,at+request.step),total:body.length})+'\n');
    if(request.stopAfter&&at+request.step>=request.stopAfter){closeSync(handle);process.exit(1);}
    await sleep(request.delay||5);
   }
  }finally{try{closeSync(handle);}catch{}}
  await out(JSON.stringify({ok:true,size:body.length,resumedFrom:offset})+'\n');break;
 }
 default:await out(JSON.stringify({ok:false,error:'telegram_unknown_action'})+'\n');
}
