import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {StringDecoder} from 'node:string_decoder';
import {mkdir,readFile,access} from 'node:fs/promises';
import {patientExecFile,writeFileAtomic} from './private-json.mjs';
import {verifiedProtection} from './file-protection.mjs';
import path from 'node:path';
const fault=(code,status=502,extra={})=>Object.assign(new Error(code),{code,status,...extra});
// One line of bridge output may not exceed this; a whole exchange may not exceed eight times it.
const lineLimit=8*1024*1024;
export class TelegramBridge{
 // command/args replace the bundled interpreter and script; tests use them to run a synthetic bridge.
 constructor(root,{command=null,args=null,requestTimeoutMs=60000,downloadIdleMs=180000,killGraceMs=5000}={}){this.root=root;this.privateRoot=path.join(root,'runtime/telegram');this.filename=path.join(this.privateRoot,'secret.json');this.command=command;this.python=command||path.join(root,'runtime/telegram-python/Scripts/python.exe');this.args=args||['-u',path.join(root,'scripts/telegram_bridge.py')];Object.assign(this,{requestTimeoutMs,downloadIdleMs,killGraceMs});this.active=null;this.pending=false;this.cancelRequested=false;}
 async available(){for(const candidate of this.command?[this.command]:[this.python,path.join(this.root,'runtime/telegram-python/python.exe')]){try{await access(candidate);this.python=candidate;return true;}catch{}}return false;}
 // Who may open the private folder is checked by PowerShell, which takes from half a second to minutes to
 // start. One check serves every request of the next ten minutes, requests that arrive during a check share it,
 // and PowerShell is only started when the permissions differ from the ones it approved last time.
 async secure(){
  await mkdir(this.privateRoot,{recursive:true,mode:0o700});
  if(process.platform!=='win32'||this.securedAt&&Date.now()-this.securedAt<600000)return;
  this.securing??=verifiedProtection({root:this.root,files:['runtime/telegram'],stateFile:path.join(this.root,'runtime','protection-verified-telegram.json'),repair:()=>patientExecFile(path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe'),['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',path.join(this.root,'scripts/Protect-TelegramSecrets.ps1')],{windowsHide:true})}).then(()=>{this.securedAt=Date.now();}).finally(()=>{this.securing=null;});
  await this.securing;
 }
 async secrets(){try{return JSON.parse(await readFile(this.filename,'utf8'));}catch(error){if(error.code==='ENOENT')return {};throw fault('telegram_credentials_unavailable',500);}}
 async saveSecrets(value){await this.secure();await writeFileAtomic(this.filename,JSON.stringify(value));}
 async request(action,data={},onProgress=()=>{}){
  if(this.waitUntil>Date.now())throw Object.assign(Error('telegram_flood_wait'),{code:'telegram_flood_wait',status:429,retryAfter:Math.ceil((this.waitUntil-Date.now())/1000)});
  if(this.pending)throw Object.assign(new Error('telegram_busy'),{status:409,code:'telegram_busy'});
  this.pending=true;this.cancelRequested=false;
  try{
  if(!await this.available())throw Object.assign(new Error('telegram_dependency_missing'),{status:503,code:'telegram_dependency_missing'});
  const credentials=await this.secrets();if(action!=='dependency'&&(!credentials.apiId||!credentials.apiHash))throw Object.assign(new Error('telegram_setup_required'),{status:400,code:'telegram_setup_required'});
  // A failed permission check must reach the browser as a named reason, not an anonymous 500.
  try{await this.secure();}catch(error){throw error.status?error:fault('telegram_private_folder_unprotected',500);}
  if(this.cancelRequested)throw fault('telegram_cancelled',409);
  return await this.exchange(action,{action,privateRoot:this.privateRoot,credentials:{apiId:credentials.apiId,apiHash:credentials.apiHash},...data},onProgress);
  }catch(error){
   if(error.code==='telegram_flood_wait'&&Number.isSafeInteger(error.retryAfter)&&error.retryAfter>0)this.waitUntil=Date.now()+1000*error.retryAfter;
   throw error;
  }finally{this.pending=false;this.cancelRequested=false;}
 }
 // One process per request: a crashed bridge is replaced by the next request, never reused.
 exchange(action,payload,onProgress){
  return new Promise((resolve,reject)=>{
   let child;
   try{child=spawn(this.python,this.args,{windowsHide:true,stdio:['pipe','pipe','pipe']});}catch{reject(fault('telegram_bridge_unavailable',503));return;}
   this.active=child;
   const decoder=new StringDecoder('utf8'),idle=action==='download'?this.downloadIdleMs:this.requestTimeoutMs;
   let pending='',result=null,total=0,finished=false,failure=null,stderr='',timer=null,grace=null;
   const stop=error=>{failure??=error;try{child.kill();}catch{}
    // A process that ignores termination must not hold the request open.
    if(!grace){grace=setTimeout(()=>done(null),this.killGraceMs);grace.unref?.();}};
   const arm=()=>{clearTimeout(timer);timer=setTimeout(()=>stop(fault('telegram_timeout',504)),idle);};
   const done=exitCode=>{
    if(finished)return;finished=true;clearTimeout(timer);clearTimeout(grace);if(this.active===child)this.active=null;
    if(failure)return reject(failure);
    if(result?.ok)return resolve(result);
    if(result){const code=typeof result.error==='string'&&/^telegram_[a-z_]{1,80}$/.test(result.error)?result.error:'telegram_bridge_failed';return reject(fault(code,502,{retryAfter:result.retryAfter}));}
    if(this.cancelRequested)return reject(fault('telegram_cancelled',409));
    // No answer at all: the interpreter or its packages are broken, or the adapter crashed mid-request.
    if(exitCode===103||/No Python at|Unable to create process|failed to locate|platform independent libraries/i.test(stderr))return reject(fault('telegram_python_missing',503));
    if(/ModuleNotFoundError|ImportError|No module named/.test(stderr))return reject(fault('telegram_dependency_missing',503));
    reject(fault('telegram_bridge_crashed',502));
   };
   const accept=text=>{
    text=text.trim();if(!text||failure)return;
    let value;try{value=JSON.parse(text);}catch{stop(fault('telegram_invalid_response'));return;}
    if(!value||typeof value!=='object'||Array.isArray(value)){stop(fault('telegram_invalid_response'));return;}
    if(value.progress){arm();try{onProgress(value);}catch{}}else result=value;
   };
   arm();
   child.stdout.on('data',bytes=>{
    if(failure)return;
    total+=bytes.length;pending+=decoder.write(bytes);
    let index;while((index=pending.indexOf('\n'))>=0){const text=pending.slice(0,index);pending=pending.slice(index+1);accept(text);}
    if(pending.length>lineLimit||total>8*lineLimit)stop(fault('telegram_response_too_large'));
   });
   child.stderr.on('data',bytes=>{if(stderr.length<8192)stderr+=bytes.toString('latin1').slice(0,8192-stderr.length);});
   child.on('error',()=>{failure??=fault('telegram_bridge_unavailable',503);done(null);});
   // A final line without its newline still counts: the adapter may exit straight after writing it.
   child.on('close',code=>{pending+=decoder.end();if(pending.trim())accept(pending);pending='';done(code);});
   child.stdin.on('error',()=>{});
   child.stdin.end(JSON.stringify(payload)+'\n');
  });
 }
 cancel(){this.cancelRequested=true;this.active?.kill();}
}
