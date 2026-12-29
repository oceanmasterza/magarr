import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,readdir,rm,writeFile} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {looksPrivate,makePrivate,permissionFingerprints,sddlIsPrivate,serviceSid,verifiedProtection} from '../src/file-protection.mjs';

async function folder(t){const root=await mkdtemp(path.join(tmpdir(),'magarr-protection-'));t.after(()=>rm(root,{recursive:true,force:true}));await mkdir(path.join(root,'runtime'));return root;}
const files=['runtime/api-token','runtime/sessions.sqlite'];

test('PowerShell runs on the first start and not again while the permissions stay the same',async t=>{
 const root=await folder(t);let repairs=0,acl={token:'SYSTEM:(F)',sessions:'SYSTEM:(F)'};
 const fingerprints=async list=>Object.fromEntries(list.map(file=>[file,file.includes('api-token')?acl.token:acl.sessions]));
 const start=()=>verifiedProtection({root,files,repair:async()=>{repairs++;},fingerprints,user:'owner'});
 assert.equal(await start(),'checked');assert.equal(repairs,1);
 assert.equal(await start(),'unchanged');assert.equal(await start(),'unchanged');assert.equal(repairs,1);
 acl.sessions='SYSTEM:(F) Everyone:(R)';
 assert.equal(await start(),'checked','a changed permission is checked again');assert.equal(repairs,2);
 assert.equal(await start(),'unchanged');
 assert.equal(await verifiedProtection({root,files,repair:async()=>{repairs++;},fingerprints,user:'someone else'}),'checked','another Windows account is checked again');
 assert.equal(repairs,3);
});

test('a failed icacls, a damaged record or a failed repair never skips the check',async t=>{
 const root=await folder(t);let repairs=0;
 const broken=async()=>{throw Error('icacls missing');};
 assert.equal(await verifiedProtection({root,files,repair:async()=>{repairs++;},fingerprints:broken,user:'owner'}),'checked');
 assert.equal(await verifiedProtection({root,files,repair:async()=>{repairs++;},fingerprints:broken,user:'owner'}),'checked');
 assert.equal(repairs,2);
 const fingerprints=async list=>Object.fromEntries(list.map(file=>[file,'same']));
 await writeFile(path.join(root,'runtime','protection-verified.json'),'{not json');
 assert.equal(await verifiedProtection({root,files,repair:async()=>{repairs++;},fingerprints,user:'owner'}),'checked');
 assert.equal(JSON.parse(await readFile(path.join(root,'runtime','protection-verified.json'),'utf8')).version,1);
 await rm(path.join(root,'runtime','protection-verified.json'));
 await assert.rejects(verifiedProtection({root,files,repair:async()=>{throw Error('Token still grants broad user access.');},fingerprints,user:'owner'}),/broad user access/);
 await assert.rejects(readFile(path.join(root,'runtime','protection-verified.json')),{code:'ENOENT'},'nothing is recorded when the check failed');
 // A record for fewer files does not cover a new file.
 await writeFile(path.join(root,'runtime','protection-verified.json'),JSON.stringify({version:1,user:'owner',files:{[path.join(root,files[0])]:'same'}}));
 assert.equal(await verifiedProtection({root,files,repair:async()=>{repairs++;},fingerprints,user:'owner'}),'checked');
});

test('the fingerprint is taken from what icacls prints for each file',async()=>{
 const asked=[];
 const run=async(tool,args)=>{asked.push([path.basename(tool),args[0]]);return {stdout:args[0]+' NT AUTHORITY\\SYSTEM:(F)\r\n'};};
 const prints=await permissionFingerprints(['C:/a/api-token','C:/a/sessions.sqlite'],{run,systemRoot:'C:/Windows'});
 assert.deepEqual(asked,[['icacls.exe','C:/a/api-token'],['icacls.exe','C:/a/sessions.sqlite']]);
 assert.match(prints['C:/a/api-token'],/^[a-f0-9]{64}$/);assert.notEqual(prints['C:/a/api-token'],prints['C:/a/sessions.sqlite']);
 await assert.rejects(permissionFingerprints(['C:/a/x'],{run:async()=>({stdout:'x: The system cannot find the file specified.'}),systemRoot:'C:/Windows'}),/no permissions/);
});

test('the service account number is the one Windows gives the Magarr service',()=>{
 // What "sc showsid Magarr" prints.
 assert.equal(serviceSid('Magarr'),'S-1-5-80-476357063-1866875559-66838595-710859432-1731476997');
 assert.equal(serviceSid('magarr'),serviceSid('MAGARR'));
});

test('a permission list counts as private only when it is closed and names nobody else',()=>{
 const me='S-1-5-21-1-2-3-1001',allowed=[me,'S-1-5-18','S-1-5-32-544',serviceSid('Magarr')];
 assert.equal(sddlIsPrivate(`D:PAI(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;FA;;;${me})`,allowed),true);
 assert.equal(sddlIsPrivate(`D:P(A;;FA;;;SY)(A;;FA;;;${serviceSid('Magarr')})(D;;FA;;;WD)`,allowed),true,'an entry that denies access harms nothing');
 // The list an installed Magarr has: this account, the service with the right to change, and an empty audit list.
 assert.equal(sddlIsPrivate(`D:PAI(A;;FA;;;SY)(A;;FA;;;BA)(A;;FA;;;${me})(A;;0x1301bf;;;${serviceSid('Magarr')})S:PAINO_ACCESS_CONTROL`,allowed),true);
 assert.equal(sddlIsPrivate(`D:PAI(A;;FA;;;SY)(A;;FR;;;WD)S:PAINO_ACCESS_CONTROL`,allowed),false);
 assert.equal(sddlIsPrivate(`D:AI(A;OICI;FA;;;SY)(A;OICI;FA;;;${me})`,allowed),false,'open to inheritance');
 assert.equal(sddlIsPrivate(`D:PAI(A;OICI;FA;;;SY)(A;;0x1200a9;;;BU)`,allowed),false,'Users may read');
 assert.equal(sddlIsPrivate(`D:PAI(A;OICI;FA;;;SY)(A;;FR;;;WD)`,allowed),false,'Everyone may read');
 assert.equal(sddlIsPrivate(`D:PAI(A;OICI;FA;;;SY)(A;;FA;;;S-1-5-21-1-2-3-1002)`,allowed),false,'another account');
 assert.equal(sddlIsPrivate(`D:PAI(XA;;FA;;;SY;(Member_of {SID(BA)}))`,allowed),false,'an entry of an unknown kind');
 assert.equal(sddlIsPrivate('D:PAI',allowed),false);assert.equal(sddlIsPrivate('',allowed),false);
 assert.equal(sddlIsPrivate(`O:BAD:PAI(A;;FA;;;SY)`,allowed),false,'a list in another layout goes to PowerShell');
});

test('PowerShell is not started when the files are already private, and is when anything is in doubt',async t=>{
 const root=await folder(t);let repairs=0,answer=true;
 const fingerprints=async list=>Object.fromEntries(list.map(file=>[file,'same']));
 const start=()=>verifiedProtection({root,files,repair:async()=>{repairs++;},fingerprints,native:async()=>answer,user:'owner'});
 assert.equal(await start(),'verified');assert.equal(repairs,0);
 assert.equal(await start(),'unchanged','and the answer is remembered');
 await rm(path.join(root,'runtime','protection-verified.json'));
 answer=false;assert.equal(await start(),'checked');assert.equal(repairs,1);
 await rm(path.join(root,'runtime','protection-verified.json'));
 answer='yes';assert.equal(await start(),'checked','only a plain true counts');
 await rm(path.join(root,'runtime','protection-verified.json'));
 assert.equal(await verifiedProtection({root,files,repair:async()=>{repairs++;},fingerprints,native:async()=>{throw Error('whoami missing');},user:'owner'}),'checked');
 assert.equal(repairs,3);
});

test('the check without PowerShell reads account numbers from whoami and icacls',async t=>{
 const root=await folder(t),me='S-1-5-21-1-2-3-1001';let sddl=`D:PAI(A;;FA;;;SY)(A;;FA;;;BA)(A;;FA;;;${me})`,who=`"pc\\\\owner","${me}"\r\n`;
 const run=async(tool,args)=>{
  if(path.basename(tool)==='whoami.exe')return {stdout:who};
  assert.equal(path.basename(tool),'icacls.exe');assert.equal(args[1],'/save');
  await writeFile(args[2],Buffer.from('\uFEFFapi-token\r\n'+sddl+'\r\n','utf16le'));return {stdout:''};
 };
 const ask=()=>looksPrivate([path.join(root,'runtime','api-token')],{root,run,systemRoot:'C:/Windows'});
 assert.equal(await ask(),true);
 assert.deepEqual((await readdir(path.join(root,'runtime'))).filter(name=>name.endsWith('.tmp')),[],'the listing is deleted');
 sddl=`D:PAI(A;;FA;;;SY)(A;;FR;;;BU)`;assert.equal(await ask(),false);
 sddl=`D:PAI(A;;FA;;;SY)(A;;FA;;;${serviceSid('Magarr-test')})`;assert.equal(await ask(),false,'the service of another installation');
 await writeFile(path.join(root,'runtime','service-registration.json'),JSON.stringify({name:'Magarr-test'}));assert.equal(await ask(),true);
 await writeFile(path.join(root,'runtime','service-registration.json'),JSON.stringify({name:'Other'}));assert.equal(await ask(),false);
 await writeFile(path.join(root,'runtime','service-registration.json'),'{damaged');assert.equal(await ask(),false);
 await rm(path.join(root,'runtime','service-registration.json'));
 who='ERROR: no such user\r\n';sddl=`D:PAI(A;;FA;;;SY)`;assert.equal(await ask(),false);
});

test('on Windows a folder closed with icacls is seen as private and an ordinary one is not',{skip:process.platform!=='win32'&&'Windows only'},async t=>{
 const root=await folder(t),run=promisify(execFile),icacls=path.join(process.env.SystemRoot,'System32','icacls.exe');
 const target=path.join(root,'runtime','connection-secrets');await mkdir(target);
 assert.equal(await looksPrivate([target],{root}),false,'a new folder inherits its permissions');
 const {stdout}=await run(path.join(process.env.SystemRoot,'System32','whoami.exe'),['/user','/fo','csv','/nh'],{windowsHide:true});
 const me=/"(S-1-[0-9-]+)"\s*$/.exec(stdout.trim())[1];
 await run(icacls,[target,'/inheritance:r','/grant:r','*S-1-5-18:(OI)(CI)F','*S-1-5-32-544:(OI)(CI)F','*'+me+':(OI)(CI)F'],{windowsHide:true});
 assert.equal(await looksPrivate([target],{root}),true);
 await run(icacls,[target,'/grant','*S-1-5-32-545:(OI)(CI)R'],{windowsHide:true});
 assert.equal(await looksPrivate([target],{root}),false,'Users may read');
});

test('a new folder is closed with icacls, read back, and PowerShell is left out',async t=>{
 const root=await folder(t);let repairs=0,closed=false,calls=[];
 const fingerprints=async list=>Object.fromEntries(list.map(file=>[file,closed?'closed':'open']));
 const start=(close)=>verifiedProtection({root,files,repair:async()=>{repairs++;},fingerprints,native:async()=>{calls.push('look');return closed;},close,user:'owner'});
 assert.equal(await start(async()=>{calls.push('close');closed=true;return true;}),'closed');
 assert.deepEqual(calls,['look','close','look']);assert.equal(repairs,0);
 assert.equal(await start(async()=>{throw Error('not asked');}),'unchanged');
 // icacls said it worked but the folder is still open: PowerShell decides.
 await rm(path.join(root,'runtime','protection-verified.json'));closed=false;
 assert.equal(await start(async()=>true),'checked');assert.equal(repairs,1);
 await rm(path.join(root,'runtime','protection-verified.json'));
 assert.equal(await start(async()=>false),'checked');assert.equal(await start(async()=>{throw Error('icacls failed');}),'unchanged');
 assert.equal(repairs,2);
});

test('icacls is not used to close a folder that a Magarr service may own',async t=>{
 const root=await folder(t),target=path.join(root,'runtime','api-token');await writeFile(target,'x');
 let service=`        BINARY_PATH_NAME   : "C:\\Elsewhere\\dotnet.exe" "C:\\Elsewhere\\ServiceHost.dll" "C:\\Elsewhere"\r\n`,granted=[];
 const run=async(tool,args)=>{
  const name=path.basename(tool);
  if(name==='sc.exe'){if(service===null)throw Object.assign(Error('failed'),{stdout:'[SC] OpenService FAILED 1060:\r\n'});if(service==='denied')throw Object.assign(Error('failed'),{stdout:'[SC] OpenService FAILED 5:\r\n'});return {stdout:service};}
  if(name==='whoami.exe')return {stdout:'"pc\\\\owner","S-1-5-21-1-2-3-1001"\r\n'};
  granted.push(args);return {stdout:''};
 };
 const ask=()=>makePrivate([target],{root,run,systemRoot:'C:/Windows'});
 assert.equal(await ask(),true,'the Magarr service of another folder');
 assert.deepEqual(granted,[[target,'/inheritance:r','/grant:r','*S-1-5-18:F','*S-1-5-32-544:F','*S-1-5-21-1-2-3-1001:F']]);
 service=null;assert.equal(await ask(),true,'no Magarr service');
 service=`        BINARY_PATH_NAME   : "${root}\\runtime\\dotnet\\dotnet.exe" "${root.toUpperCase()}\\runtime\\service-host\\ServiceHost.dll"\r\n`;granted=[];
 assert.equal(await ask(),false,'the service runs from this folder');
 service='denied';assert.equal(await ask(),false);service='nothing useful';assert.equal(await ask(),false);
 service=null;await writeFile(path.join(root,'runtime','service-registration.json'),'{"name":"Magarr-test"}');
 assert.equal(await ask(),false,'a registered service');assert.deepEqual(granted,[]);
});

test('on Windows a new folder and a new file are closed without PowerShell',{skip:process.platform!=='win32'&&'Windows only'},async t=>{
 const root=await folder(t),target=path.join(root,'runtime','connection-secrets'),token=path.join(root,'runtime','api-token');
 await mkdir(target);await writeFile(token,'x');
 let powershell=0;
 assert.equal(await verifiedProtection({root,files:['runtime/connection-secrets','runtime/api-token'],repair:async()=>{powershell++;}}),'closed');
 assert.equal(powershell,0);assert.equal(await looksPrivate([target,token],{root}),true);
 await writeFile(path.join(target,'new.json'),'{}');assert.equal(await readFile(token,'utf8'),'x');
 assert.equal(await verifiedProtection({root,files:['runtime/connection-secrets','runtime/api-token'],repair:async()=>{powershell++;}}),'unchanged');
});
