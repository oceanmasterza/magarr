import path from 'node:path';
export {gpuEndpoint} from './gpu-hub.mjs';
export {readHubCover as readGpuCover} from './gpu-hub.mjs';
import {testGpuHub} from './gpu-hub.mjs';
export async function gpuRequest(root,route){
 if(route!=='readiness')throw Error('GPU Hub uses a single image submission for OCR and cover identification');
 return testGpuHub(root);
}

import {validIssn} from './magazine-identity.mjs';
import {parseImportFilename} from '../web/import-recognition.js';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';

const clean=s=>String(s||'').normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
const key=s=>clean(s).replace(/^(the|an|a) /,'').replace(/ magazine$/,'').replace(/\b(and|the)\b/g,'').replace(/ /g,'');
export function serialBarcode(value){
 const digits=String(value).replace(/[ -]/g,'');
 if(!/^977\d{10}$/.test(digits)||[...digits].reduce((sum,c,i)=>sum+Number(c)*(i%2?3:1),0)%10)return '';
 const serial=digits.slice(3,7)+'-'+digits.slice(7,10);
 return [...'0123456789X'].map(check=>serial+check).find(id=>validIssn(id)&&id!=='0000-0000')||'';
}
export async function barcodePass(root,source,pdfinfo){
 const tool=path.join(path.dirname(pdfinfo),process.platform==='win32'?'pdftoppm.exe':'pdftoppm');
 try{
  const {stdout}=await promisify(execFile)(tool,['-f','1','-singlefile','-scale-to','2000','-jpeg',source],{encoding:'buffer',windowsHide:true,timeout:30000,maxBuffer:6*1024*1024});
  return await coverCodes(root,stdout);
 }catch{return [];}
}
export async function coverCodes(root,bytes){
 const python=path.join(root,'runtime','cover-barcode','Scripts','python.exe');
 return new Promise(resolve=>{
  const child=execFile(python,['-I',path.join(root,'scripts','cover_barcode.py')],{windowsHide:true,timeout:9000,maxBuffer:4096},(err,out)=>{
   if(err)return resolve([]);
   try{resolve(JSON.parse(out).filter(c=>serialBarcode(c)));}catch{resolve([]);}
  });
  child.stdin.on('error',()=>{});child.stdin.end(bytes);
 });
}
export function printedIssns(text){
 const ids=new Set();
 for(const m of text.matchAll(/\b(?:[pe]-?)?ISSN(?:\s+No\.?)?(?:\s*\((?:print|online)\))?[\s:#-]*(\d{4})[\s–-]?(\d{3}[\dX])\b/gi)){
  const id=m[1]+'-'+m[2].toUpperCase();
  if(id!=='0000-0000'&&validIssn(id))ids.add(id);
 }
 return [...ids];
}
export async function printedText(source,pdfinfo){
 const tool=path.join(path.dirname(pdfinfo),process.platform==='win32'?'pdftotext.exe':'pdftotext');
 try{return (await promisify(execFile)(tool,['-f','1','-l','300','-enc','UTF-8',source,'-'],{windowsHide:true,timeout:20000,maxBuffer:6*1024*1024})).stdout;}
 catch{return '';}
}
export function colophonTitle(embedded){
 const titles=new Set();
 for(const line of embedded.split(/\r?\n/)){
  const m=line.match(/^\s*([\p{L}\p{N}][\p{L}\p{N}\p{M} ’'!,&:+-]{1,55}?)\s*(?:\(USPS[^)]{1,20}\)\s*)?\((?:USPS[^;]{1,20};\s*)?ISSN\s*[-#: ]*\d{4}[ -]?\d{3}[\dX]/iu);
  if(m&&printedIssns(line).length&&m[1].trim().split(/\s+/).length<=7)titles.add(m[1].trim());
 }
 return titles.size===1?[...titles][0]:'';
}
export function combineCover({text,vision,warnings=[],codes=[]},source,embedded='',publications=[],editions=[]){
 const file=parseImportFilename(source);
 const ocr=text.replace(/\s+/g,' ').trim();
 const printedIds=printedIssns(text+'\n'+embedded);
 const barcodeIds=[...new Set([...codes,...(text.match(/\b9[ -]?77(?:[ -]?\d){10}\b/g)||[])].map(serialBarcode).filter(Boolean))];
 const identifiers=[...new Set([...printedIds,...barcodeIds])];
 const imprint=colophonTitle(embedded);
 const signals=[vision.title,vision.series,vision.publisher].filter(x=>typeof x==='string'&&x.trim());
 const labels=[...new Set([...publications.map(p=>p.document.title),file.title].filter(Boolean))];
 const parts=new Set(clean(ocr+' '+signals.join(' ')).split(' '));
 const candidates=labels.map(title=>{
  const k=key(title);
  if(!k||k.length<3)return null;
  const match=signals.some(s=>key(s)===k)||!!imprint&&key(imprint)===k;
  const inText=k.length>=5&&key(ocr).includes(k);
  const words=clean(title).split(' ').filter(w=>!['the','magazine','and','a'].includes(w));
  const overlap=words.filter(w=>parts.has(w)).length;
  const filename=key(file.title)===k;
  const partial=filename&&(words.length>=2&&overlap>=2||words.some(w=>w.length>=7&&parts.has(w)));
  if(!match&&!inText&&!partial)return null;
  return {title,score:(filename?5:0)+(match?4:0)+(inText?3:0)+(partial?1:0),partial:!match&&!inText};
 }).filter(Boolean).sort((a,b)=>b.score-a.score);
 const primary=candidates[0];
 let title=primary?.title||signals[0]||file.title;
 const imprintConflict=imprint&&key(imprint)!==key(title);
 if(imprintConflict&&!primary)title=imprint;
 const parent=typeof vision.publisher==='string'?vision.publisher.trim():'';
 const newspaper=/\b(?:Times|Guardian|Express|Post|Mirror|Telegraph|Mail|Observer|Herald)$/i.test(parent);
 const supplement=ocr.match(/free!?\s+(?:TV\s+)?(?:magazine\s+)?with\s+((?:daily|sunday)\s+(?:express|mail|mirror|times|telegraph))\b/i)?.[1];
 let parentAdded=false;
 if(!primary&&!imprint&&(newspaper||supplement)&&title){
  const brand=supplement||parent;
  if(!key(title).includes(key(brand))&&clean(title).split(' ').length<=3){
   title=brand+' '+title;parentAdded=true;
  }
 }
 const notes=[...warnings];
 if(imprintConflict)notes.push('The publication statement and cover suggest different titles. Check for a supplement or cover story.');
 if(parentAdded)notes.push('Possible newspaper supplement. Confirm the parent publication and supplement title.');
 if(barcodeIds.length)notes.push('Serial barcode found. Verify the edition and medium.');
 if(!primary||primary.partial)notes.push('Weak title evidence. Confirm the masthead and edition.');
 if(key(title)!==key(file.title))notes.push('Cover and filename differ. Review the proposed title.');
 const printed=ocr.match(/\b(?:issue|no\.?)\s*[:#]?\s*(\d{1,5})\b/i)?.[1]||'';
 if(printed&&file.number&&file.number!==printed)notes.push('Printed issue number differs from the filename.');
 const date=ocr.match(/\b(?:(?:(?<![.$])(?:[12]?\d|3[01])(?:\s*[-–]\s*(?:[12]?\d|3[01]))?\s+)?(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(?:(?:[12]?\d|3[01]),?\s+)?(?:19|20)\d{2})\b/i)?.[0];
 const range=file.dateRange&&date;
 const parsed=date?parseImportFilename('Cover - '+date.replace(/–/g,'-')+'.pdf'):{};
 const visionDate=/^(?:19|20)\d{2}(?:-(?:0[1-9]|1[0-2])(?:-(?:0[1-9]|[12]\d|3[01]))?)?$/.test(vision.coverDate||'')?vision.coverDate:'';
 const coverDate=range?'':parsed.dateRange?.start||parsed.coverDate||visionDate;
 if(visionDate&&parsed.coverDate&&visionDate!==parsed.coverDate)notes.push('OCR and visual issue dates differ. Review the cover.');
 const visualIssue=/^\d{1,5}$/.test(vision.issueNumber||'')?vision.issueNumber:'';
 if(printed&&visualIssue&&printed!==visualIssue)notes.push('OCR and visual issue numbers differ. Review the cover.');
 if(range||parsed.dateRange)notes.push('Check the full issue date range before import.');
 if(coverDate&&file.coverDate&&coverDate!==file.coverDate)notes.push('Printed date differs from the filename. Check the issue range.');
 const pubIds=publications.filter(p=>key(p.document.title)===key(title)).map(p=>p.id);
 const known=editions.filter(e=>pubIds.includes(e.document.publicationId)&&validIssn(e.document.issn)).map(e=>e.document.issn);
 if(identifiers.length>1||known.length&&identifiers.some(id=>!known.includes(id)))notes.push('Conflicting ISSN evidence. Verify the edition before using an identifier.');
 const issns=[...new Set([...identifiers,...known])];
 return {publicationTitle:title,issueLabel:range?file.coverLabel:date||vision.issueLabel||file.coverLabel,coverDate,issueNumber:printed||visualIssue||file.number,volume:vision.volume||'',language:vision.language||'',
  confidence:primary&&!primary.partial?Math.min(0.95,Number(vision.confidence)||0.5):0.35,
  models:['glm-ocr','qwen3-vl'],warnings:notes,issns,
  evidence:[...(imprint?['Publication statement: '+imprint]:[]),...signals.map(s=>'Vision: '+s),...barcodeIds.map(s=>'Serial barcode: '+s),...printedIds.map(s=>'Printed ISSN: '+s),...known.map(s=>'Library ISSN: '+s),ocr.slice(0,480)].filter(Boolean)};
}
