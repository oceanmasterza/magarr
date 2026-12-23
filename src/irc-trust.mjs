import tls from 'node:tls';
import {X509Certificate} from 'node:crypto';

const fail=code=>Object.assign(Error(code),{code,status:400});

// Trust is scoped to this IRC endpoint, never added to the OS or global Node store.
export function trustedIrcCertificate(pem,host,{now=null}={}){
 if(pem==='')return null;
 if(typeof pem!=='string'||pem.length>16384||!/^-----BEGIN CERTIFICATE-----\s+[A-Za-z0-9+/=\s]+-----END CERTIFICATE-----\s*$/.test(pem))throw fail('invalid_irc_certificate');
 let cert;try{cert=new X509Certificate(pem);}catch{throw fail('invalid_irc_certificate');}
 if(!cert.checkHost(host))throw fail('irc_certificate_hostname_mismatch');
 if(now!==null&&(Date.parse(cert.validFrom)>now||Date.parse(cert.validTo)<=now))throw fail('irc_certificate_expired');
 return cert;
}

export function ircTlsOptions(settings,address){
 const cert=trustedIrcCertificate(settings.trustedCertificatePem||'',settings.server,{now:Date.now()});
 const options={host:address,port:settings.port,servername:settings.server,rejectUnauthorized:true};
 if(cert){
  options.ca=cert.toString();
  options.checkServerIdentity=(host,peer)=>tls.checkServerIdentity(host,peer)||
   (peer.fingerprint256===cert.fingerprint256?undefined:fail('irc_certificate_changed'));
 }
 return options;
}

export function ircTransferError(error){
 if(['DEPTH_ZERO_SELF_SIGNED_CERT','SELF_SIGNED_CERT_IN_CHAIN','UNABLE_TO_VERIFY_LEAF_SIGNATURE','UNABLE_TO_GET_ISSUER_CERT_LOCALLY'].includes(error?.code))return fail('irc_certificate_untrusted');
 if(error?.code==='CERT_HAS_EXPIRED')return fail('irc_certificate_expired');
 if(error?.code==='ERR_TLS_CERT_ALTNAME_INVALID')return fail('irc_certificate_hostname_mismatch');
 return error;
}
