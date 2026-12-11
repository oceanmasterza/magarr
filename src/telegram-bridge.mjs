import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdir,readFile,writeFile,rename,access} from 'node:fs/promises';
import path from 'node:path';
export class TelegramBridge{
 constructor(root){this.root=root;this.privateRoot=path.join(root,'runtime/telegram');this.filename=path.join(this.privateRoot,'secret.json');this.python=path.join(root,'runtime/telegram-python/Scripts/python.exe');this.active=null;this.pending=false;this.cancelRequested=false;}
 async available(){for(const candidate of [this.python,path.join(this.root,'runtime/telegram-python/python.exe')]){try{await access(candidate);this.python=candidate;return true;}catch{}}return false;}
 async secure(){await mkdir(this.privateRoot,{recursive:true,mode:0o700});if(process.platform==='win32')await promisify(execFile)(path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe'),['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',path.join(this.root,'scripts/Protect-TelegramSecrets.ps1')],{windowsHide:true,timeout:15000});}
 async secrets(){try{return JSON.parse(await readFile(this.filename,'utf8'));}catch(error){if(error.code==='ENOENT')return {};throw new Error('telegram_credentials_unavailable');}}
 async saveSecrets(value){await this.secure();const temp=this.filename+'.tmp';await writeFile(temp,JSON.stringify(value),{mode:0o600});await rename(temp,this.filename);}
 async request(action,data={},onProgress=()=>{}){
  if(this.pending)throw Object.assign(new Error('telegram_busy'),{status:409,code:'telegram_busy'});
  this.pending=true;this.cancelRequested=false;
  try{
  if(!await this.available())throw Object.assign(new Error('telegram_dependency_missing'),{status:503,code:'telegram_dependency_missing'});
  const credentials=await this.secrets();if(action!=='dependency'&&(!credentials.apiId||!credentials.apiHash))throw Object.assign(new Error('telegram_setup_required'),{status:400,code:'telegram_setup_required'});
  await this.secure();
  if(this.cancelRequested)throw Object.assign(new Error('telegram_cancelled'),{code:'telegram_cancelled'});
  return await new Promise((resolve,reject)=>{
   const child=spawn(this.python,['-u',path.join(this.root,'scripts/telegram_bridge.py')],{windowsHide:true,stdio:['pipe','pipe','pipe']});this.active=child;
   let pending='',result=null,total=0,finished=false,failure=null;
   const done=(error)=>{if(finished)return;finished=true;clearTimeout(timer);this.active=null;if(error)reject(error);else if(result?.ok)resolve(result);else reject(Object.assign(new Error(result?.error||'telegram_bridge_failed'),{code:result?.error||'telegram_bridge_failed',status:502,retryAfter:result?.retryAfter}));};
   const timer=setTimeout(()=>{failure=Object.assign(new Error('telegram_timeout'),{code:'telegram_timeout',status:504});child.kill();},action==='download'?3600000:60000);
   child.stdout.on('data',bytes=>{total+=bytes.length;if(total>8*1024*1024){failure=new Error('telegram_response_too_large');child.kill();return;}pending+=bytes.toString();let index;while((index=pending.indexOf('\n'))>=0){const line=pending.slice(0,index);pending=pending.slice(index+1);try{const value=JSON.parse(line);if(value.progress)onProgress(value);else result=value;}catch{failure=new Error('telegram_invalid_response');child.kill();}}});
   child.stderr.on('data',()=>{});child.on('error',()=>{failure=new Error('telegram_bridge_unavailable');});child.on('close',()=>done(failure));child.stdin.on('error',()=>{});
   child.stdin.end(JSON.stringify({action,privateRoot:this.privateRoot,credentials:{apiId:credentials.apiId,apiHash:credentials.apiHash},...data})+'\n');
  });
  }finally{this.pending=false;this.cancelRequested=false;}
 }
 cancel(){this.cancelRequested=true;this.active?.kill();}
}
