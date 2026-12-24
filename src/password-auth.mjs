import {scrypt,randomBytes,timingSafeEqual,createHash} from 'node:crypto';
import {promisify} from 'node:util';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {inPrivateFolder,privateJson,writeFileAtomic} from './private-json.mjs';
const derive=promisify(scrypt),options={N:32768,r:8,p:1,maxmem:64*1024*1024};
const hashText=text=>createHash('sha256').update(text).digest();
const invalid=()=>Object.assign(Error('Invalid login settings'),{status:400,code:'invalid_login_settings'});
// One reason per rejected field, so the form can say what to change.
const reject=code=>Object.assign(Error(code),{status:400,code});
export const minimumPasswordLength=12;
function checkAccount({username,password,passwordConfirmation},{passwordOptional=false}={}){
 if(typeof username!=='string'||!username.trim())throw reject('username_required');
 if(!/^[^\x00-\x1f\x7f]{1,100}$/.test(username.trim()))throw reject('invalid_username');
 if(typeof password!=='string'||!password&&!passwordOptional)throw reject('password_required');
 if(passwordConfirmation!==undefined&&passwordConfirmation!==password)throw reject('password_confirmation_mismatch');
 if(!password)return;
 if(password.length<minimumPasswordLength)throw reject('password_too_short');
 if(password.length>1024)throw reject('password_too_long');
}
export class PasswordAuth {
 constructor({record=null,save=async()=>{},clock=Date.now,writeRecovery=null}={}){
  if(record&&(record.schema!==1||record.algorithm!=='scrypt-32768-8-1'||typeof record.username!=='string'||!/^[^\x00-\x1f\x7f]{1,100}$/.test(record.username)||!/^[a-f0-9]{32}$/.test(record.salt)||!/^[a-f0-9]{64}$/.test(record.hash)))throw Error('Invalid stored login configuration');
  Object.assign(this,{record,save,clock,writeRecovery});this.attempts=new Map();this.global=[];this.busy=false;this.recovery=null;this.recoveryBusy=false;this.lastRecoveryRequest=null;this.recoveryAttempts=[];
 }
 settings(){return {enabled:!!this.record,username:this.record?.username||''};}
 options(){return {passwordEnabled:!!this.record,setupRequired:!this.record,sessionDays:30,recoveryAvailable:!!this.record&&typeof this.writeRecovery==='function'};}
 sessionKey(apiToken){return this.record?createHash('sha256').update(apiToken).update(JSON.stringify(this.record)).digest('hex'):apiToken;}
 async setup(input){if(this.record)throw Object.assign(Error('Login is already configured'),{status:409,code:'login_already_configured'});if(!input||typeof input!=='object'||Array.isArray(input))throw invalid();if(input.passwordConfirmation===undefined)throw reject('password_confirmation_mismatch');return this.configure(input);}
 async change(input,address){
  if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!['username','password','passwordConfirmation','currentPassword'].includes(k))||typeof input.currentPassword!=='string')throw invalid();
  if(!input.currentPassword)throw reject('current_password_required');checkAccount({...input,passwordConfirmation:input.passwordConfirmation??''},{passwordOptional:true});
  if(!this.record)throw Object.assign(Error('Login is not configured'),{status:409,code:'login_not_configured'});
  const previous=this.record;if(!await this.verify({username:previous.username,password:input.currentPassword},address))throw Object.assign(Error('Current password is incorrect'),{status:401,code:'current_password_incorrect'});
  if(this.record!==previous)throw Object.assign(Error('Login settings changed'),{status:409,code:'login_settings_changed'});
  if(input.password)return this.configure({username:input.username,password:input.password,passwordConfirmation:input.passwordConfirmation});
  if(this.busy)throw Object.assign(Error('Authentication busy'),{status:429,code:'authentication_busy'});this.busy=true;
  try{const record={...previous,username:input.username.trim()};await this.save(record);this.record=record;await this.invalidateRecovery();return this.settings();}finally{this.busy=false;}
 }
 async configure(input){
  if(!input||typeof input!=='object'||Array.isArray(input))throw invalid();const {username,password,passwordConfirmation,...extra}=input;
  if(Object.keys(extra).length)throw invalid();checkAccount({username,password,passwordConfirmation});
  if(this.busy)throw Object.assign(Error('Authentication busy'),{status:429,code:'authentication_busy'});
  this.busy=true;
  try{const salt=randomBytes(16),hash=await derive(password,salt,32,options),record={schema:1,algorithm:'scrypt-32768-8-1',username:username.trim(),salt:salt.toString('hex'),hash:hash.toString('hex')};await this.save(record);this.record=record;this.attempts.clear();this.global=[];await this.invalidateRecovery();return this.settings();}finally{this.busy=false;}
 }
 async verify(input,address){
  const now=this.clock(),cutoff=now-15*60000;
  this.global=this.global.filter(at=>at>cutoff);
  for(const [key,values]of this.attempts){const active=values.filter(at=>at>cutoff);if(active.length)this.attempts.set(key,active);else this.attempts.delete(key);}
  const attempts=this.attempts.get(address)||[];
  if(this.busy||attempts.length>=5||this.global.length>=60)throw Object.assign(Error('Too many login attempts'),{status:429,code:'login_rate_limited'});
  attempts.push(now);this.attempts.set(address,attempts);this.global.push(now);
  while(this.attempts.size>256)this.attempts.delete(this.attempts.keys().next().value);
  if(!this.record||!input||typeof input.username!=='string'||input.username.length>100||typeof input.password!=='string'||input.password.length>1024)return false;
  this.busy=true;
  try{const record=this.record,hash=await derive(input.password,Buffer.from(record.salt,'hex'),32,options),valid=timingSafeEqual(hash,Buffer.from(record.hash,'hex'))&&timingSafeEqual(hashText(input.username.trim().toLowerCase()),hashText(record.username.toLowerCase()));if(valid){this.attempts.delete(address);const index=this.global.lastIndexOf(now);if(index>=0)this.global.splice(index,1);}return valid;}finally{this.busy=false;}
 }
 async invalidateRecovery(){const hadRecovery=!!this.recovery;this.recovery=null;this.recoveryAttempts=[];if(hadRecovery&&this.writeRecovery)try{await this.writeRecovery({schema:1,active:false});}catch{/* Token is already invalid in memory; credential save must remain successful. */}}
 async requestRecovery(address){
  if(!this.record||typeof this.writeRecovery!=='function')throw Object.assign(Error('Local recovery is unavailable'),{status:409,code:'recovery_unavailable'});
  const now=this.clock();if(this.recoveryBusy||this.busy)throw Object.assign(Error('Authentication busy'),{status:429,code:'authentication_busy'});
  if(this.recovery&&this.recovery.expiresAt>now&&this.recovery.credentialState===JSON.stringify(this.record))return {requested:true,expiresAt:this.recovery.expiresAt,recoveryFile:'runtime/connection-secrets/password-recovery.json'};
  if(this.lastRecoveryRequest!==null&&now-this.lastRecoveryRequest<60000)throw Object.assign(Error('Wait before requesting recovery'),{status:429,code:'recovery_rate_limited'});
  this.recoveryBusy=true;this.lastRecoveryRequest=now;
  try{const token=randomBytes(32).toString('base64url'),expiresAt=now+15*60000,credentialState=JSON.stringify(this.record);await this.writeRecovery({schema:1,token,expiresAt,instructions:'Use this one-time token in Magarr password recovery. It expires after 15 minutes and is invalid after restart. Never share this file.'});if(credentialState!==JSON.stringify(this.record))throw Object.assign(Error('Login settings changed'),{status:409,code:'login_settings_changed'});this.recovery={hash:hashText(token),expiresAt,credentialState};this.recoveryAttempts=[];return {requested:true,expiresAt,recoveryFile:'runtime/connection-secrets/password-recovery.json'};}finally{this.recoveryBusy=false;}
 }
 async completeRecovery(input,address){
  if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!['token','username','password','passwordConfirmation'].includes(k))||typeof input.token!=='string'||input.token.length>200)throw invalid();
  if(!input.token)throw reject('recovery_token_required');checkAccount({...input,passwordConfirmation:input.passwordConfirmation??''});
  const now=this.clock();this.recoveryAttempts=this.recoveryAttempts.filter(at=>now-at<15*60000);if(this.recoveryBusy||this.busy||this.recoveryAttempts.length>=5)throw Object.assign(Error('Too many recovery attempts'),{status:429,code:'recovery_rate_limited'});this.recoveryAttempts.push(now);
  const recovery=this.recovery;if(!recovery||recovery.expiresAt<=now||recovery.credentialState!==JSON.stringify(this.record)||!timingSafeEqual(hashText(input.token),recovery.hash))throw Object.assign(Error('Recovery token is invalid or expired'),{status:401,code:'recovery_token_invalid'});
  this.recoveryBusy=true;try{return await this.configure({username:input.username,password:input.password,passwordConfirmation:input.passwordConfirmation});}finally{this.recoveryBusy=false;}
 }
 static async fromRoot(root){
  const directory=path.join(root,'runtime','connection-secrets'),filename=path.join(directory,'login.json');let record=null;
  try{record=JSON.parse(await readFile(filename,'utf8'));}catch(e){if(e.code!=='ENOENT')throw Error('Login configuration could not be read');}
  const recoveryStorage=privateJson(root,'password-recovery.json');
  return new PasswordAuth({record,writeRecovery:record=>recoveryStorage.write(record),save:async record=>{
   await inPrivateFolder(root,()=>writeFileAtomic(filename,JSON.stringify(record)));
  }});
 }
}
