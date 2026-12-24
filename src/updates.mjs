import {createPublicKey,verify} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {readBoundedResponse} from './bounded-response.mjs';

export const UPDATE_HOME='https://magarr.media';
export const UPDATE_ENDPOINT=UPDATE_HOME+'/updates/v1/windows-x64/beta.json';
const versionPattern=/^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/;
export function newerVersion(candidate,current){
 if(!versionPattern.test(candidate)||!versionPattern.test(current))throw Error('Invalid release version');
 const a=candidate.split('.').map(Number),b=current.split('.').map(Number);
 for(let i=0;i<3;i++)if(a[i]!==b[i])return a[i]>b[i];return false;
}
export function verifyUpdate(envelope,publicKey,{now=Date.now(),currentVersion='0.1.0'}={}){
 if(!envelope||typeof envelope.payload!=='string'||envelope.payload.length>48000||typeof envelope.signature!=='string'||envelope.signature.length!==88)throw Error('Invalid signed envelope');
 const payload=Buffer.from(envelope.payload,'base64'),signature=Buffer.from(envelope.signature,'base64');
 if(payload.toString('base64')!==envelope.payload||signature.toString('base64')!==envelope.signature)throw Error('Invalid envelope encoding');
 const key=createPublicKey(publicKey);
 if(key.asymmetricKeyType!=='ed25519'||!verify(null,payload,key,signature))throw Error('Release signature rejected');
 const release=JSON.parse(payload.toString('utf8'));
 if(release.schema!==1||release.channel!=='beta'||release.platform!=='windows-x64'||!versionPattern.test(release.version))throw Error('Invalid release metadata');
 const issued=Date.parse(release.issuedAt),expires=Date.parse(release.expiresAt);
 if(!Number.isFinite(issued)||!Number.isFinite(expires)||issued>now+300000||expires<=now||expires<=issued||expires-issued>31*86400000)throw Error('Release metadata expired or not yet valid');
 const url=new URL(release.url);
 if(url.origin!==UPDATE_HOME||url.username||url.password||url.search||url.hash||!/^\/downloads\/[A-Za-z0-9._-]+\.exe$/.test(url.pathname))throw Error('Invalid release download URL');
 if(!/^[a-f0-9]{64}$/.test(release.sha256)||!Number.isSafeInteger(release.size)||release.size<1||release.size>2147483648)throw Error('Invalid release artifact');
 return {version:release.version,url:url.href,sha256:release.sha256,size:release.size,issuedAt:release.issuedAt,expiresAt:release.expiresAt,available:newerVersion(release.version,currentVersion)};
}
export class UpdateChecker {
 constructor({publicKey=null,currentVersion='0.1.0',fetcher=fetch,clock=Date.now,intervalMs=86400000}={}){
  this.publicKey=publicKey;this.currentVersion=currentVersion;this.fetcher=fetcher;this.clock=clock;this.intervalMs=intervalMs;
  this.state={status:publicKey?'not_checked':'not_configured',home:UPDATE_HOME,endpoint:UPDATE_ENDPOINT,currentVersion,lastCheckedAt:null,nextCheckAt:null,release:null};
 }
 status(){return structuredClone(this.state);}
 async check(){
  if(this.pending)return this.pending;
  if(!this.publicKey)return this.status();
  this.pending=this.perform();try{return await this.pending;}finally{this.pending=null;}
 }
 async perform(){
  this.state.lastCheckedAt=new Date(this.clock()).toISOString();this.state.release=null;
  try{
   const response=await this.fetcher(UPDATE_ENDPOINT,{redirect:'error',signal:AbortSignal.timeout(15000),headers:{Accept:'application/json'}});
   if(!response.ok)throw Error('Update endpoint unavailable');
   const envelope=JSON.parse((await readBoundedResponse(response,65536)).toString('utf8'));
   const release=verifyUpdate(envelope,this.publicKey,{now:this.clock(),currentVersion:this.currentVersion});
   this.state.release=release;this.state.status=release.available?'available':'current';
  }catch{this.state.status='unavailable';}
  return this.status();
 }
 start(){
  if(this.started||!this.publicKey)return;this.started=true;
  const generation=(this.generation||0)+1;this.generation=generation;
  let failures=0;
  const run=async()=>{
   try{await this.check();}catch{/* one failed check must not end the series */}
   if(!this.started||this.generation!==generation)return;
   // A computer that starts or wakes before its network is up asks again after an hour, then less often.
   failures=this.state.status==='unavailable'?failures+1:0;const delay=failures?Math.min(this.intervalMs,3600000*2**(failures-1)):this.intervalMs;
   this.state.nextCheckAt=new Date(this.clock()+delay).toISOString();this.timer=setTimeout(run,delay);this.timer.unref();
  };
  void run();
 }
 async stop(){this.started=false;this.generation=(this.generation||0)+1;clearTimeout(this.timer);this.timer=null;this.state.nextCheckAt=null;if(this.pending)await this.pending;}
 // A key that is missing, unreadable or not an Ed25519 key turns the check off. It never stops Magarr from starting.
 static async fromRoot(root){
  let publicKey=null,currentVersion='0.1.0';
  try{const pem=await readFile(new URL('config/update-public-key.pem',root),'utf8');if(createPublicKey(pem).asymmetricKeyType==='ed25519')publicKey=pem;}catch{}
  try{const version=JSON.parse(await readFile(new URL('package.json',root),'utf8')).version;if(versionPattern.test(version))currentVersion=version;}catch{}
  return new UpdateChecker({publicKey,currentVersion});
 }
}
