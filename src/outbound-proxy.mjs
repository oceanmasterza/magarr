import {setGlobalProxyFromEnv} from 'node:http';
import {privateJson} from './private-json.mjs';
// Each refusal names what to change; nothing typed is echoed back.
const refuse=(message,code)=>Object.assign(Error(message),{status:400,code});
export function proxyConfig(input={}){
 if(!input||typeof input!=='object'||Array.isArray(input))throw refuse('Invalid proxy settings','invalid_proxy_settings');
 const enabled=input.enabled??false,bypass=input.bypass??'localhost,127.0.0.1,[::1]',url=input.url??'',username=input.username??'',password=input.password??'';
 if(typeof enabled!=='boolean')throw refuse('Invalid proxy settings','invalid_proxy_settings');
 if(typeof bypass!=='string'||bypass.length>4096||!/^[a-zA-Z0-9.,*:\[\] _-]*$/.test(bypass))throw refuse('Invalid proxy bypass list','invalid_proxy_bypass');
 if([username,password].some(value=>typeof value!=='string'||value.length>4096||/[\x00-\x1f\x7f]/.test(value)))throw refuse('Invalid proxy credentials','invalid_proxy_credentials');
 if(typeof url!=='string'||url.length>4096||/[\x00-\x1f\x7f]/.test(url))throw refuse('Invalid proxy URL','invalid_proxy_url');
 let normalized='';if(url){let parsed;try{parsed=new URL(url);}catch{throw refuse('Invalid proxy URL','invalid_proxy_url');}if(!['http:','https:'].includes(parsed.protocol)||parsed.username||parsed.password||parsed.pathname!=='/'||parsed.search||parsed.hash)throw refuse('Invalid proxy URL','invalid_proxy_url');normalized=parsed.origin;}if(enabled&&!normalized)throw refuse('Proxy URL required','proxy_url_required');if(password&&!username)throw refuse('Proxy username required','proxy_username_required');return {enabled,url:normalized,bypass:bypass.split(',').map(value=>value.trim()).filter(Boolean).join(','),username,password};
}
export function proxyEnvironment(config){const value=proxyConfig(config);if(!value.enabled)return {http_proxy:'',https_proxy:'',no_proxy:'*'};const url=new URL(value.url);url.username=value.username;url.password=value.password;return {http_proxy:url.href,https_proxy:url.href,no_proxy:value.bypass};}
export class OutboundProxy{
 constructor(storage,record={revision:0,...proxyConfig()}){this.storage=storage;this.record={...record,...proxyConfig(record)};}
 static async fromRoot(root){const storage=privateJson(root,'proxy.json');return new OutboundProxy(storage,await storage.read());}
 status(){const {revision,enabled,url,bypass,username,password}=this.record;return {revision,enabled,url,bypass,credentialsConfigured:!!(username||password),restartRequired:true,scope:'Magarr HTTP/HTTPS requests. Telegram MTProto and download-client traffic are configured separately.'};}
 async save(input){if(!input||typeof input!=='object'||Array.isArray(input))throw refuse('Invalid proxy settings','invalid_proxy_settings');if(this.busy)throw Object.assign(Error('Proxy save in progress'),{status:409,code:'settings_busy'});this.busy=true;try{if(input.expectedRevision!==this.record.revision)throw Object.assign(Error('Proxy settings changed'),{status:409,code:'revision_conflict'});const credentials=input.clearCredentials?{username:'',password:''}:{username:input.username||this.record.username,password:input.password||this.record.password};const next={...proxyConfig({...input,...credentials}),revision:this.record.revision+1};await this.storage.write(next);this.record=next;return this.status();}finally{this.busy=false;}}
 apply(){if(!this.record.revision&&!this.record.enabled)return ()=>{};return setGlobalProxyFromEnv(proxyEnvironment(this.record));}
}
