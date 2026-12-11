import {randomBytes,randomUUID} from 'node:crypto';
import {mkdir,writeFile,rename,lstat} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import path from 'node:path';
export class ApiToken {
 constructor(value,persist=async()=>{}){if(typeof value!=='string'||value.length<32)throw Error('Strong API token required');this.value=value;this.persist=persist;}
 async rotate(){
  if(this.busy)throw Object.assign(Error('Token rotation busy'),{status:409,code:'token_rotation_busy'});this.busy=true;
  try{const value=randomBytes(32).toString('hex');await this.persist(value);this.value=value;return value;}finally{this.busy=false;}
 }
 static forRoot(root,value){return new ApiToken(value,async next=>{
  const runtime=path.join(root,'runtime'),directory=path.join(runtime,'connection-secrets');await mkdir(directory,{recursive:true,mode:0o700});
  for(const file of [runtime,directory,path.join(runtime,'api-token')])if((await lstat(file)).isSymbolicLink())throw Error('Linked credential paths are not supported');
  const powershell=path.join(process.env.SystemRoot||'C:/Windows','System32/WindowsPowerShell/v1.0/powershell.exe'),run=promisify(execFile),options={windowsHide:true,timeout:15000};
  if(process.platform==='win32')await run(powershell,['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',path.join(root,'scripts/Protect-ConnectionSecrets.ps1')],options);
  const name=randomUUID()+'.token.tmp',temporary=path.join(directory,name);await writeFile(temporary,next,{flag:'wx',mode:0o600});
  if(process.platform==='win32')await run(powershell,['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',path.join(root,'scripts/Protect-RotatedToken.ps1'),'-TemporaryName',name],options);
  await rename(temporary,path.join(runtime,'api-token'));
 });}
}
