import https from 'node:https';
import {lookup} from 'node:dns/promises';
import {isIP} from 'node:net';
import {pinnedRequest,boundedLookup,publicAddress} from './direct-download-network.mjs';
export const connectProviders=[{id:'webhook',label:'Generic webhook'},{id:'discord',label:'Discord'},{id:'gotify',label:'Gotify'},{id:'ntfy',label:'ntfy'},{id:'telegram',label:'Telegram'}];
const invalid=()=>Object.assign(Error('Invalid notification provider settings'),{status:400,code:'invalid_connect_provider'});
export function validateConnectProvider(hook){
 const provider=hook.provider||'webhook';if(!connectProviders.some(p=>p.id===provider))throw invalid();let url;try{url=new URL(hook.url);}catch{throw invalid();}if(url.protocol!=='https:'||url.username||url.password||url.hash||hook.url.length>2048)throw invalid();
 if(hook.token!==undefined&&(typeof hook.token!=='string'||hook.token.length>4096||/[\r\n\0]/.test(hook.token)))throw invalid();
 if(hook.topic!==undefined&&(typeof hook.topic!=='string'||hook.topic.length>64))throw invalid();
 if(hook.allowPrivateNetwork!==undefined&&typeof hook.allowPrivateNetwork!=='boolean')throw invalid();
 if(provider==='discord'&&(url.hostname!=='discord.com'||url.port||url.search||!/^\/api(?:\/v\d+)?\/webhooks\/\d+\/[A-Za-z0-9._-]+$/.test(url.pathname)))throw invalid();
 if(['gotify','ntfy'].includes(provider)&&url.search)throw invalid();
 if(provider==='gotify'&&!hook.token)throw invalid();
 if(provider==='ntfy'&&(typeof hook.topic!=='string'||!/^[A-Za-z0-9_-]{1,64}$/.test(hook.topic)))throw invalid();
 if(provider==='telegram'){
  if(url.hostname!=='api.telegram.org'||url.port||url.search||url.pathname!=='/')throw invalid();
  if(typeof hook.token!=='string'||hook.token.length<20||hook.token.length>256||/[\r\n\0]/.test(hook.token))throw invalid();
  if(typeof hook.chatId!=='string'||!/^-?[A-Za-z0-9_]{1,64}$/.test(hook.chatId))throw invalid();
  if(hook.topicId!==undefined&&hook.topicId!==''&&hook.topicId!==null&&(!Number.isInteger(Number(hook.topicId))||Number(hook.topicId)<=1))throw invalid();
  if(hook.sendSilently!==undefined&&typeof hook.sendSilently!=='boolean')throw invalid();
  if(hook.includeAppName!==undefined&&typeof hook.includeAppName!=='boolean')throw invalid();
  if(hook.includeInstanceName!==undefined&&typeof hook.includeInstanceName!=='boolean')throw invalid();
 }
 if(!['gotify','ntfy','telegram'].includes(provider)&&hook.token)throw invalid();
 if(hook.tagIds!==undefined&&(!Array.isArray(hook.tagIds)||hook.tagIds.length>200||new Set(hook.tagIds).size!==hook.tagIds.length||hook.tagIds.some(id=>typeof id!=='string'||!/^tag-[a-zA-Z0-9-]{1,80}$/.test(id))))throw invalid();
 return provider;
}
export function connectRequest(hook,payload){
 const provider=validateConnectProvider(hook),headers={'Content-Type':'application/json','X-Magarr-Event':payload.event,'Idempotency-Key':payload.id},title='Magarr: '+String(payload.heading||payload.event).slice(0,60),message=String(payload.title||'Connection test').slice(0,1500);let url=new URL(hook.url),body=payload;
 if(provider==='discord')body={content:title+'\n'+message,allowed_mentions:{parse:[]}};
 if(provider==='gotify'){url.pathname=url.pathname.replace(/\/$/,'')+'/message';headers['X-Gotify-Key']=hook.token;body={title,message,priority:5};}
 if(provider==='ntfy'){url.pathname=url.pathname.replace(/\/$/,'')+'/';if(hook.token)headers.Authorization='Bearer '+hook.token;body={topic:hook.topic,title,message};}
 if(provider==='telegram'){
  const escape=value=>String(value).replace(/[&<>"]/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[char]));
  const instance=typeof hook.instanceName==='string'&&hook.instanceName.trim()?hook.instanceName.trim().slice(0,60):'Magarr';
  const eventTitle=payload.event==='test'?'Test Notification':String(payload.heading||payload.event).slice(0,60);
  let heading=(hook.includeAppName?'Magarr - ':'')+eventTitle;
  if(hook.includeInstanceName)heading+=' - '+instance;
  let text='<b>'+escape(heading)+'</b>\n'+escape(payload.event==='test'?'This is a test message from Magarr':message);
  if(payload.event==='test')text+='\n<a href="https://magarr.media/">magarr.media</a>';
  url=new URL('https://api.telegram.org/bot'+encodeURIComponent(hook.token)+'/sendMessage');
  body={chat_id:hook.chatId,parse_mode:'HTML',text,disable_notification:hook.sendSilently===true,link_preview_options:{is_disabled:true}};
  if(hook.topicId!==undefined&&hook.topicId!==''&&hook.topicId!==null)body.message_thread_id=Number(hook.topicId);
 }
 return {url:url.href,headers,body:JSON.stringify(body),allowPrivateNetwork:hook.allowPrivateNetwork===true};
}
export function privateNotificationAddress(address){if(isIP(address)===4){const [a,b]=address.split('.').map(Number);return a===10||a===172&&b>=16&&b<=31||a===192&&b===168;}return isIP(address)===6&&/^f[cd]/i.test(address);}
export async function pinnedPrivateNotificationRequest(value,{headers,signal,requestFn,lookupFn=lookup}={}){
 const url=new URL(value);if(url.protocol!=='https:'||url.username||url.password||url.hash)throw Error('invalid_notification_endpoint');const host=url.hostname.replace(/^\[|\]$/g,''),answers=isIP(host)?[{address:host,family:isIP(host)}]:await boundedLookup(host,lookupFn,signal);if(signal?.aborted)throw Error('notification_cancelled');if(!answers.length||answers.some(a=>!publicAddress(a.address)&&!privateNotificationAddress(a.address)))throw Error('notification_address_blocked');const selected=answers[0];
 return new Promise((resolve,reject)=>{const req=requestFn(url,{agent:false,headers,signal,lookup:(_host,options,callback)=>options.all?callback(null,[selected]):callback(null,selected.address,selected.family)},response=>{if([301,302,303,307,308].includes(response.statusCode)){response.destroy();reject(Error('notification_redirect_blocked'));}else resolve(response);});req.setTimeout(15000,()=>req.destroy(Error('notification_timeout')));req.on('error',reject);});
}
// The shared transport pins a public DNS answer. Starting at its redirect limit
// rejects the first redirect, before any notification token can change origins.
export async function sendConnectRequest(request,{transport=request.allowPrivateNetwork?pinnedPrivateNotificationRequest:pinnedRequest,requestFn=https.request}={}){
 if(Buffer.byteLength(request.body)>16384)throw Error('notification_payload_too_large');
 const response=await transport(request.url,{headers:{...request.headers,'Content-Length':String(Buffer.byteLength(request.body))},signal:AbortSignal.timeout(15000),redirects:4,requestFn:(url,options,callback)=>{const outgoing=requestFn(url,{...options,method:'POST'},callback);outgoing.end(request.body);return outgoing;}});
 response.destroy();if(response.statusCode<200||response.statusCode>=300)throw Object.assign(Error('notification_delivery_failed'),{statusCode:response.statusCode});
}
