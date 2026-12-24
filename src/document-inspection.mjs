import {inspectRar} from './rar-inspection.mjs';
import {open} from 'node:fs/promises';
import path from 'node:path';
import {inflateRaw,crc32} from 'node:zlib';
import {promisify} from 'node:util';
import {inspectPdf,refusal} from './importer.mjs';
const inflate=promisify(inflateRaw);
export const supportedDocument=name=>/\.(pdf|epub|cbz|cbr)$/i.test(name);
export const documentFormat=name=>path.extname(name).slice(1).toLowerCase();
const invalid=()=>refusal('archive_unreadable','Document archive requires review');
const safeName=name=>name.length>0&&name.length<=1024&&!/[\\:\x00-\x1f]/.test(name)&&!name.startsWith('/')&&!name.split('/').some(part=>part==='..'||part==='.');
const safeXml=bytes=>{const text=bytes.toString('utf8');if(bytes.length>2097152||/<!DOCTYPE|<!ENTITY/i.test(text))throw invalid();return text;};

// Bounded ZIP inspection without extracting any entry to disk or executing content.
export async function inspectZip(filename,format,{includeCover=false}={}){
 const file=await open(filename,'r');
 try{
  const size=(await file.stat()).size;if(!size)throw refusal('file_empty','Document archive requires review: it is empty');if(size<22||size>2147483648)throw invalid();
  const lead=Buffer.alloc(5);await file.read(lead,0,5,0);if(lead.toString('latin1')==='%PDF-')throw refusal('wrong_file_type','Document archive requires review: the file is a PDF');
  const read=async(offset,length)=>{if(offset<0||length<0||offset+length>size)throw invalid();const bytes=Buffer.alloc(length);if((await file.read(bytes,0,length,offset)).bytesRead!==length)throw invalid();return bytes;};
  const tail=await read(Math.max(0,size-65557),Math.min(size,65557));let end=-1;
  for(let i=tail.length-22;i>=0;i--)if(tail.readUInt32LE(i)===0x06054b50&&i+22+tail.readUInt16LE(i+20)===tail.length){end=i;break;}
  if(end<0)throw invalid();const count=tail.readUInt16LE(end+10),directorySize=tail.readUInt32LE(end+12),offset=tail.readUInt32LE(end+16),endOffset=size-tail.length+end;
  if(tail.readUInt16LE(end+4)||tail.readUInt16LE(end+6)||tail.readUInt16LE(end+8)!==count||!count||count>2000||directorySize>4194304||offset+directorySize!==endOffset)throw invalid();
  const directory=await read(offset,directorySize),entries=new Map();let position=0,total=0;const ranges=[];
  for(let i=0;i<count;i++){
   if(position+46>directory.length||directory.readUInt32LE(position)!==0x02014b50)throw invalid();
   const flags=directory.readUInt16LE(position+8),method=directory.readUInt16LE(position+10),crc=directory.readUInt32LE(position+16),compressed=directory.readUInt32LE(position+20),expanded=directory.readUInt32LE(position+24),nameLength=directory.readUInt16LE(position+28),extraLength=directory.readUInt16LE(position+30),commentLength=directory.readUInt16LE(position+32),start=directory.readUInt32LE(position+42),attributes=directory.readUInt32LE(position+38);
   if(position+46+nameLength+extraLength+commentLength>directory.length||flags&~0x808||![0,8].includes(method)||compressed>67108864||expanded>67108864||expanded>Math.max(compressed*1000,1048576)||(total+=expanded)>268435456||((attributes>>>16)&0xf000)===0xa000||directory.readUInt16LE(position+34))throw invalid();
   const nameBytes=directory.subarray(position+46,position+46+nameLength),name=nameBytes.toString('utf8');if(!safeName(name)||entries.has(name)||!Buffer.from(name).equals(nameBytes))throw invalid();
   const local=await read(start,30);if(local.readUInt32LE(0)!==0x04034b50||local.readUInt16LE(6)!==flags||local.readUInt16LE(8)!==method||!(flags&8)&&(local.readUInt32LE(14)!==crc||local.readUInt32LE(18)!==compressed||local.readUInt32LE(22)!==expanded))throw invalid();
   const localName=local.readUInt16LE(26),dataStart=start+30+localName+local.readUInt16LE(28);if(!nameBytes.equals(await read(start+30,localName))||dataStart+compressed>offset||ranges.some(range=>start<range[1]&&dataStart+compressed>range[0]))throw invalid();ranges.push([start,dataStart+compressed]);
   const packed=await read(dataStart,compressed),bytes=method===0?packed:await inflate(packed,{maxOutputLength:Math.max(1,expanded)});if(bytes.length!==expanded||crc32(bytes)!==crc)throw invalid();
   entries.set(name,{bytes,method,start});position+=46+nameLength+extraLength+commentLength;
  }
  if(position!==directory.length)throw invalid();
  if(format==='epub'){
   const mime=entries.get('mimetype');if(!mime||mime.method!==0||mime.start!==0||mime.bytes.toString()!=='application/epub+zip')throw invalid();if(entries.has('META-INF/encryption.xml'))throw refusal('epub_protected','Document archive requires review: the EPUB is copy-protected');
   const container=entries.get('META-INF/container.xml');if(!container)throw invalid();const xml=safeXml(container.bytes),root=xml.match(/<rootfile\b[^>]*\bfull-path\s*=\s*["']([^"']+)["']/i)?.[1];if(!root||!safeName(root)||root.includes('&')||!entries.has(root))throw invalid();const packageXml=safeXml(entries.get(root).bytes);if(!/<(?:\w+:)?package\b/.test(packageXml)||!/<(?:\w+:)?spine\b/.test(packageXml)||!/<(?:\w+:)?itemref\b/.test(packageXml))throw invalid();
   const cover=includeCover?[...entries].find(([name,{bytes}])=>/(?:^|[\/_.-])cover[\w.-]*\.(png|jpe?g|gif|webp)$/i.test(name)&&bytes.length<=8388608)?.[1].bytes:null;
   return {cover:cover||undefined,format:'epub',pages:null,archiveEntries:entries.size,inspection:'zip-crc-and-epub-structure'};
  }
  if(format!=='cbz')throw invalid();let pages=0;
  for(const [name,{bytes}]of entries){if(name.endsWith('/'))continue;if(/(?:^|\/)ComicInfo\.xml$/i.test(name)){safeXml(bytes);continue;}pages+=validateArchiveImage(name,bytes);}
  if(!pages)throw invalid();const cover=includeCover?[...entries].filter(([name,{bytes}])=>/\.(png|jpe?g|gif|webp)$/i.test(name)&&bytes.length<=8388608).sort((a,b)=>a[0].localeCompare(b[0],undefined,{numeric:true}))[0]?.[1].bytes:null;return {cover:cover||undefined,format:'cbz',pages,archiveEntries:entries.size,inspection:'zip-crc-and-image-signatures'};
 }finally{await file.close();}
}
export async function inspectDocument(filename,pdfinfo,rarInspector){const format=documentFormat(filename);if(format==='pdf')return {format,...await inspectPdf(filename,pdfinfo)};if(format==='cbr'){if(!rarInspector)throw refusal('rar_inspector_missing','RAR inspector is not configured',409);return inspectRar(filename,rarInspector,validateArchiveImage).catch(error=>{throw error?.status?error:Object.assign(refusal('archive_unreadable',/^(?:RAR|UnRAR) /.test(error?.message)?error.message:'RAR archive requires review'),{cause:error});});}if(['epub','cbz'].includes(format))return inspectZip(filename,format);throw refusal('unsupported_document_format','Document format is not supported',400);}

export function validateArchiveImage(name,bytes){if(/(?:^|[\\/])ComicInfo\.xml$/i.test(name)){safeXml(bytes);return 0;}const ext=path.posix.extname(name).toLowerCase();const valid=ext==='.png'?bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])):['.jpg','.jpeg'].includes(ext)?bytes.length>4&&bytes[0]===255&&bytes[1]===216&&bytes[2]===255:ext==='.gif'?/^GIF8[79]a/.test(bytes.subarray(0,6).toString()):ext==='.webp'?bytes.subarray(0,4).toString()==='RIFF'&&bytes.subarray(8,12).toString()==='WEBP':false;if(!valid)throw invalid();return 1;}
