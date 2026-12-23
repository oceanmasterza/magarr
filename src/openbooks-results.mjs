import {ircRequest,ircRequestFilename} from './irc-transport.mjs';
import {inflateRawSync,crc32} from 'node:zlib';
const text=(value,max=500)=>String(value??'').replace(/[\u0000-\u001f]/g,' ').slice(0,max);

export function openbooksResults(books,limit=100){
 const groups=new Map(),seen=new Set();let eligible=0;
 for(const book of books.slice(0,10000)){
  try{
   const request=ircRequest({mode:'book',command:book.full}),filename=ircRequestFilename(request);
   if(!['pdf','epub','cbz','cbr'].includes(book.format)||!/^([^\\/:*?"<>|\x00-\x1f]{1,180})\.(pdf|epub|cbz|cbr)$/i.test(filename)||seen.has(book.full))continue;
   seen.add(book.full);eligible++;
   const key=request.bot.toLowerCase();if(!groups.has(key))groups.set(key,[]);
   groups.get(key).push({title:text(book.title),author:text(book.author),format:book.format,size:text(book.size,40),server:request.bot,filename,full:book.full,matchStatus:'unverified'});
  }catch{}
 }
 const items=[];
 // One large (or stale) bot catalogue must not hide all the other sources.
 for(let index=0;items.length<limit;index++){
  let found=false;for(const group of groups.values())if(group[index]&&items.length<limit){items.push(group[index]);found=true;}
  if(!found)break;
 }
 return {items,truncated:eligible>items.length||books.length>10000};
}

const invalid=()=>Object.assign(Error('irc_search_archive_invalid'),{code:'irc_search_archive_invalid',status:502});
// Search bots reply with one text list, usually zipped. Read it in memory with hard bounds; nothing is written to disk.
export function unpackSearchResults(buffer,filename,{maxBytes=32*1048576}={}){
 if(/\.txt$/i.test(filename)){if(buffer.length>maxBytes)throw invalid();return buffer.toString('utf8');}
 if(!/\.zip$/i.test(filename))throw Object.assign(Error('irc_search_archive_unsupported'),{code:'irc_search_archive_unsupported',status:502});
 let end=-1;for(let i=buffer.length-22;i>=Math.max(0,buffer.length-65557);i--)if(buffer.readUInt32LE(i)===0x06054b50){end=i;break;}
 if(end<0)throw invalid();
 const count=buffer.readUInt16LE(end+10),dir=buffer.readUInt32LE(end+16);
 if(count!==1||dir+46>buffer.length||buffer.readUInt32LE(dir)!==0x02014b50)throw invalid();
 const flags=buffer.readUInt16LE(dir+8),method=buffer.readUInt16LE(dir+10),crc=buffer.readUInt32LE(dir+16),packed=buffer.readUInt32LE(dir+20),size=buffer.readUInt32LE(dir+24),local=buffer.readUInt32LE(dir+42);
 const name=buffer.toString('utf8',dir+46,Math.min(buffer.length,dir+46+buffer.readUInt16LE(dir+28)));
 if(flags&1||!/\.txt$/i.test(name)||size>maxBytes||local+30>buffer.length||buffer.readUInt32LE(local)!==0x04034b50)throw invalid();
 const start=local+30+buffer.readUInt16LE(local+26)+buffer.readUInt16LE(local+28);if(start+packed>buffer.length)throw invalid();
 let content;try{content=method===0?buffer.subarray(start,start+packed):method===8?inflateRawSync(buffer.subarray(start,start+packed),{maxOutputLength:maxBytes}):null;}catch{throw invalid();}
 if(!content||content.length!==size||crc32(content)!==crc)throw invalid();
 return content.toString('utf8');
}
// "!Bot [hash | ]Author - Title.ext ::INFO:: 1.2MB" lines become the rows openbooksResults() already reviews.
export function parseSearchResults(content){
 const books=[];
 for(const raw of String(content).split(/\r?\n/)){
  const line=raw.trim();if(!line.startsWith('!'))continue;
  const [request,info='']=line.split(/\s*::INFO::\s*/),full=request.replace(/\s*::HASH::.*$/,'').trim();
  const name=full.replace(/^!\S+\s+/,'').replace(/^(?:[a-f0-9]{12,64} \| |%[a-f0-9]{12,64}% )/i,''),format=name.match(/\.([a-z0-9]{2,5})$/i)?.[1].toLowerCase()||'';
  const stem=format?name.slice(0,-(format.length+1)):name,split=stem.indexOf(' - ');
  books.push({full,format,author:split>0?stem.slice(0,split):'',title:split>0?stem.slice(split+3):stem,size:info.replace(/\s*::.*$/,'').trim()});
  if(books.length>=10000)break;
 }
 return books;
}
