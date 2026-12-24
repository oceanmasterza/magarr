import {networkInterfaces} from 'node:os';
import {isIP} from 'node:net';
function isPrivateAddress(address){
 if(address==='::1')return true;
 if(isIP(address)!==4)return false;
 const [a,b]=address.split('.').map(Number);
 return a===127||a===10||(a===172&&b>=16&&b<=31)||(a===192&&b===168)||(a===169&&b===254);
}
export function validateNetwork(input={}){
 const bindAddress=input.bindAddress||'127.0.0.1';if(!['127.0.0.1','0.0.0.0'].includes(bindAddress))throw new Error('Invalid bind address');
 let publicUrl=null;if(input.publicUrl){let url;try{url=new URL(input.publicUrl);}catch{throw new Error('Invalid public URL');}if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash||url.pathname!=='/')throw new Error('Public URL must be an HTTPS origin');publicUrl=url.origin;}
 const trustedProxies=input.trustedProxies||[];if(!Array.isArray(trustedProxies)||trustedProxies.length>10||trustedProxies.some(ip=>!isIP(ip)))throw new Error('Invalid trusted proxy addresses');
 const supplied=input.allowedHosts??[];if(!Array.isArray(supplied)||supplied.length>50)throw new Error('Invalid allowed hosts');
 const allowedHosts=supplied.map(value=>{if(typeof value!=='string'||value.length>260||value!==value.trim())throw new Error('Invalid allowed host');const match=/^([^:]+)(?::([1-9]\d{0,4}))?$/.exec(value);if(!match||match[2]&&Number(match[2])>65535)throw new Error('Invalid allowed host');const hostname=match[1].toLowerCase();if(hostname.length>253||hostname.split('.').some(label=>!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)))throw new Error('Invalid allowed host');return hostname+(match[2]?':'+match[2]:'');});
 if(new Set(allowedHosts).size!==allowedHosts.length)throw new Error('Duplicate allowed host');
 return {bindAddress,publicUrl,trustedProxies,allowedHosts};
}
// The address a sign-in attempt is counted against. Behind a proxy this Magarr trusts, every visitor arrives from the
// proxy's address, so five wrong passwords by one of them would lock all of them out. The last address the proxy added
// to X-Forwarded-For is the visitor; whatever a visitor puts in that header stands to the left of it and is ignored.
// Without a trusted proxy the header is not read at all.
export function clientAddress(req,settings={}){
 const peer=req.socket.remoteAddress?.replace(/^::ffff:/,'')||'';
 if(!(settings?.trustedProxies||[]).includes(peer))return peer;
 const forwarded=String(req.headers['x-forwarded-for']||'').split(',').at(-1).trim().replace(/^::ffff:/,'');
 return isIP(forwarded)?forwarded:peer;
}
export function requestOrigin(req,port,settings={},interfaces=null){
 const host=String(req.headers.host||'').toLowerCase(),address=req.socket.remoteAddress?.replace(/^::ffff:/,'');
 const network=validateNetwork(settings),hosts=new Set([`127.0.0.1:${port}`,`localhost:${port}`]);
 const publicHost=network.publicUrl&&new URL(network.publicUrl).host.toLowerCase();
 for(const alias of network.allowedHosts)hosts.add(alias);
 // The address this connection arrived on is one of ours. Listing every interface takes milliseconds
 // on Windows, so do that only for a host name that is still unknown.
 if(network.bindAddress==='0.0.0.0'&&req.socket.localAddress)hosts.add(req.socket.localAddress.replace(/^::ffff:/,'')+':'+port);
 if(network.bindAddress==='0.0.0.0'&&!hosts.has(host)&&host!==publicHost)for(const rows of Object.values(interfaces||networkInterfaces()))for(const entry of rows||[])if(entry.family==='IPv4')hosts.add(entry.address+':'+port);
 const secure=!!req.socket.encrypted||(network.trustedProxies.includes(address)&&req.headers['x-forwarded-proto']==='https');
 if(!secure&&!isPrivateAddress(address))throw Object.assign(Error('HTTPS required for remote access'),{status:426,code:'https_required'});
 if(!hosts.has(host)&&host!==publicHost)throw Object.assign(Error('Host denied'),{status:403,code:'invalid_host'});
 if(host===publicHost&&!secure)throw Object.assign(Error('HTTPS required'),{status:426,code:'https_required'});
 const origin=(secure?'https://':'http://')+host;
 if(req.headers.origin&&req.headers.origin!==origin)throw Object.assign(Error('Origin denied'),{status:403,code:'invalid_origin'});
 return {origin,secure};
}
