import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,writeFile,readFile} from 'node:fs/promises';
import {execFile,spawnSync} from 'node:child_process';
import {promisify} from 'node:util';
import https from 'node:https';
import path from 'node:path';
import {tlsSettings,loadTlsOptions} from '../src/tls-settings.mjs';
import {createApi} from '../src/api.mjs';
import {SessionStore} from '../src/sessions.mjs';
test('TLS configuration rejects invalid ports, missing files and unsafe relative paths',async()=>{
 for(const settings of [{sslEnabled:true,sslPort:8787},{sslEnabled:'yes'},{sslPort:22},{sslCertificatePath:'relative.pem'},{sslEnabled:true,sslCertificatePath:path.resolve('missing.pem'),sslKeyPath:path.resolve('missing.key')}])await assert.rejects(tlsSettings(settings));
 assert.equal((await tlsSettings({})).sslEnabled,false);
});
const hasPwsh=spawnSync('pwsh',['-NoProfile','-Command','$PSVersionTable.PSVersion.Major'],{windowsHide:true,encoding:'utf8'}).status===0;
test('native HTTPS verifies a real certificate, requires authentication and sets Secure session cookies',{skip:!hasPwsh},async()=>{
 await mkdir('runtime/test',{recursive:true});const root=await mkdtemp(path.resolve('runtime/test/tls-'));
 const script=path.join(root,'certificate.ps1');await writeFile(script,`param([string]$Destination)
$rsa=[Security.Cryptography.RSA]::Create(2048)
$request=[Security.Cryptography.X509Certificates.CertificateRequest]::new('CN=localhost',$rsa,[Security.Cryptography.HashAlgorithmName]::SHA256,[Security.Cryptography.RSASignaturePadding]::Pkcs1)
$san=[Security.Cryptography.X509Certificates.SubjectAlternativeNameBuilder]::new();$san.AddDnsName('localhost');$request.CertificateExtensions.Add($san.Build())
$cert=$request.CreateSelfSigned([DateTimeOffset]::UtcNow.AddMinutes(-1),[DateTimeOffset]::UtcNow.AddHours(1))
try{[IO.File]::WriteAllText((Join-Path $Destination 'cert.pem'),$cert.ExportCertificatePem());[IO.File]::WriteAllText((Join-Path $Destination 'key.pem'),$rsa.ExportPkcs8PrivateKeyPem())}finally{$cert.Dispose();$rsa.Dispose()}
`);
 await promisify(execFile)('pwsh',['-NoProfile','-File',script,root],{windowsHide:true});
 const settings=await tlsSettings({sslEnabled:true,sslCertificatePath:path.join(root,'cert.pem'),sslKeyPath:path.join(root,'key.pem')});
 const token='isolated-https-fixture-'.repeat(3),sessions=new SessionStore(':memory:'),server=createApi({token,sessions,tlsOptions:await loadTlsOptions(settings)});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const port=server.address().port,ca=await readFile(settings.sslCertificatePath);
 const call=(route,authenticated=false,method='GET')=>new Promise((resolve,reject)=>{const req=https.request({hostname:'127.0.0.1',servername:'localhost',port,path:route,method,ca,headers:{Host:'localhost:'+port,...(authenticated?{Authorization:'Bearer '+token}:{})}},res=>{res.resume();res.on('end',()=>resolve({status:res.statusCode,headers:res.headers}));});req.on('error',reject);req.end();});
 try{assert.equal((await call('/api/v1/status')).status,401);assert.equal((await call('/api/v1/status',true)).status,200);const login=await call('/api/v1/session',true,'POST');assert.equal(login.status,200);assert.match(login.headers['set-cookie'][0],/; Secure/);}finally{await new Promise(resolve=>server.close(resolve));sessions.close();}
});
