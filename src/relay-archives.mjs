import path from 'node:path';
import {mkdir,stat,rename,rm} from 'node:fs/promises';
import {createWriteStream} from 'node:fs';
import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {pipeline} from 'node:stream/promises';
import {Transform} from 'node:stream';
import {randomUUID} from 'node:crypto';
import {findRarInspector} from './rar-inspection.mjs';
const exec=promisify(execFile),tool=process.platform==='win32'?path.join(process.env.SystemRoot||'C:/Windows','System32/tar.exe'):'tar';
export const isLaterRarPart=file=>{const match=file.match(/\.part(\d+)\.rar$/i);return !!match&&Number(match[1])>1;};
const document=/\.(pdf|epub|cbz|cbr)$/i,archive=/\.(tar|zip|rar)$/i,part=/\.(?:r\d\d|\d{3})$/i;
export function safeArchiveName(name){if(typeof name!=='string'||name.length>1000||/[\x00-\x1f\\:*?"<>|]/.test(name)||name.startsWith('/')||name.split('/').some(p=>p==='..'||p==='.')||name.startsWith('-'))throw Error('Unsafe archive entry');const base=path.posix.basename(name);if(/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(base)||/[. ]$/.test(base))throw Error('Unsafe archive entry');return base;}
// bsdtar (Windows) reads extraction operands as patterns, so magazine names with [brackets] need escaping.
const tarEntry=name=>process.platform==='win32'?name.replace(/[\[\]]/g,'\\$&'):name;
export async function unpackRelayDocument(source,{maxBytes=1024**3,unrar}={}){
 // Only RAR needs UnRAR (7.23+, bundled or WinRAR); ZIP and TAR use the system tar.
 let rarTool;const rar=async()=>{rarTool??=await findRarInspector(unrar);if(!rarTool)throw Object.assign(Error('Install WinRAR 7.23 or newer to unpack RAR downloads. Original retained.'),{code:'relay_unrar_required'});return rarTool;};
 const root=path.join(path.dirname(source),'unpack-'+randomUUID());await mkdir(root);let total=0,count=0;const documents=[];
 async function extract(file,entry,destination){const isRar=/\.rar$/i.test(file);const child=spawn(isRar?await rar():tool,isRar?['p','-inul','-p-','-cfg-','-@',file,entry]:['-xOf',file,'--',tarEntry(entry)],{windowsHide:true,stdio:['ignore','pipe','pipe']});let error='';child.stderr.on('data',b=>{error=(error+b).slice(-2000);});const completion=new Promise((resolve,reject)=>{child.once('error',reject);child.once('exit',code=>code===0?resolve():reject(Error('Archive extraction failed: '+error)));});completion.catch(()=>{});const timer=setTimeout(()=>child.kill(),60000);const limit=new Transform({transform(chunk,_,done){total+=chunk.length;if(total>maxBytes)return done(Error('Archive expansion limit'));done(null,chunk);}});try{await Promise.all([pipeline(child.stdout,limit,createWriteStream(destination,{flags:'wx'})),completion]);}finally{clearTimeout(timer);child.kill();}}
 async function visit(files,depth,folder){if(depth>4)throw Error('Archive nesting limit');const next=[];for(const file of files){if(document.test(file)){documents.push(file);continue;}if(!archive.test(file)||isLaterRarPart(file))continue;const isRar=/\.rar$/i.test(file);const result=await exec(isRar?await rar():tool,isRar?['lb','-p-','-cfg-','-scu',file]:['-tf',file],{encoding:'buffer',windowsHide:true,timeout:30000,maxBuffer:1024**2});const stdout=result.stdout.toString(result.stdout[1]===0?'utf16le':'utf8').replace(/^\uFEFF/,'');for(const name of stdout.split(/\r?\n/).filter(Boolean)){const base=safeArchiveName(name);if(name.endsWith('/'))continue;if(++count>300)throw Error('Archive entry limit');if(!document.test(base)&&!archive.test(base)&&!part.test(base))continue;const dest=path.join(folder,base);try{await stat(dest);throw Error('Duplicate archive basename');}catch(e){if(e.code!=='ENOENT')throw e;}await extract(file,name,dest);next.push(dest);}}
  if(next.length){const sub=path.join(root,'level-'+(depth+1));await mkdir(sub,{recursive:true});await visit(next,depth+1,sub);}}
 // A failed unpack leaves nothing behind. Only this call's own extraction folder is removed; the downloaded archive stays.
 const discard=()=>rm(root,{recursive:true,force:true,maxRetries:3,retryDelay:100}).catch(()=>{});
 try{await visit([source],0,root);if(documents.length!==1)throw Object.assign(Error('Archive must contain exactly one magazine document'),{code:'relay_archive_document_count'});}catch(cause){await discard();if(['relay_unrar_required','relay_archive_document_count'].includes(cause.code))throw cause;throw Object.assign(Error('Archive could not be unpacked; it may be corrupt, incomplete or unsupported. Original retained. '+String(cause.message).slice(0,500)),{code:'relay_archive_invalid',cause});}return{file:documents[0],expandedBytes:total,entries:count};
}
