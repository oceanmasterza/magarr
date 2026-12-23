import {writeSync} from 'node:fs';
import {pathToFileURL} from 'node:url';

// What failed and where, without what a message can carry along: addresses with keys in them, tokens and cookies.
export function describeFailure(error,root=''){
 const clean=value=>String(value).replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s'"]+/gi,'[address]').replace(/[A-Za-z0-9+/_-]{24,}={0,2}/g,'[redacted]').replace(/[\x00-\x1f]+/g,' ').slice(0,300);
 if(!(error instanceof Error))return 'a value that is not an error';
 const parts=[];for(let item=error,depth=0;item instanceof Error&&depth<3;item=item.cause,depth++)parts.push(clean(item.name)+(item.code?' '+clean(item.code):'')+': '+clean(item.message));
 const bases=root?[pathToFileURL(root).href.replace(/\/?$/,'/'),root.replace(/[\\/]?$/,'')+(root.includes('\\')?'\\':'/')]:[];
 const frames=String(error.stack||'').split('\n').filter(line=>/^\s+at /.test(line)&&!line.includes('node:')).slice(0,6).map(line=>bases.reduce((text,base)=>text.replace(base,''),line.trim()));
 return [parts.join(', caused by '),...frames].join('\n  ');
}
// A rejection nobody waited for belongs to one background task: it is recorded and the application goes on.
// After an uncaught exception the state is unknown: it is recorded and the process ends, for the service to start again.
export function watchProcess({root='',write=line=>{try{writeSync(2,line+'\n');}catch{}},exit=process.exit,target=process}={}){
 let minute=0,count=0;
 target.on('unhandledRejection',error=>{const now=Math.floor(Date.now()/60000);if(now!==minute){minute=now;count=0;}if(count++<10)write(new Date().toISOString()+' A background task failed; Magarr keeps running. '+describeFailure(error,root));});
 target.on('uncaughtException',error=>{write(new Date().toISOString()+' Magarr stopped because of an unexpected error. '+describeFailure(error,root));exit(1);});
}
// Open requests may finish; a stalled browser or an endless download may not hold up the shutdown.
export async function closeServer(server,{graceMs=5000}={}){
 if(!server?.listening)return;
 const closed=new Promise(resolve=>server.close(resolve));server.closeIdleConnections();
 const timer=setTimeout(()=>server.closeAllConnections(),graceMs);await closed;clearTimeout(timer);
}
// Stops everything at once and waits no longer than the deadline. Returns the names that failed or did not finish.
export async function stopAll(steps,{deadlineMs=45000}={}){
 const open=new Set(steps.map(([name])=>name));let timer;
 const all=Promise.all(steps.map(async([name,stop])=>{try{await stop();open.delete(name);}catch{}}));
 await Promise.race([all,new Promise(resolve=>{timer=setTimeout(resolve,deadlineMs);})]);clearTimeout(timer);return [...open];
}
export function openStore(filename,open){
 try{return open(filename);}
 catch(cause){throw Error(filename+' could not be opened. It was not changed. Restore it from a backup, or free it if another program is using it.',{cause});}
}
