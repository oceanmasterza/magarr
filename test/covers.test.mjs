import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,readdir,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {crc32} from 'node:zlib';
import path from 'node:path';
import {Covers} from '../src/covers.mjs';
import {JobStore} from '../src/jobs.mjs';
import {MetadataStore} from '../src/metadata-store.mjs';

const evidence={provider:'test',record:'fixture',retrievedAt:'2026-01-01T00:00:00.000Z'},sha=value=>String(value).padStart(64,'0');
const signature=Buffer.from([137,80,78,71,13,10,26,10]),picture=text=>Buffer.concat([signature,Buffer.from(text),Buffer.from([0,0,0,0]),Buffer.from('IEND'),Buffer.from([0xae,0x42,0x60,0x82])]);
const issueDocument=editionId=>({editionId,coverLabel:'Issue',datePrecision:'unknown',kind:'regular',status:'user-verified'});
async function fixture(count,options={}){
 const root=await mkdtemp(path.join(tmpdir(),'magarr-covers-')),jobs=new JobStore(':memory:'),metadata=new MetadataStore(':memory:'),records=[];
 for(let n=0;n<count;n++)records.push({kind:'publication',id:'p'+n,document:{title:'Title '+n}},{kind:'edition',id:'e'+n,document:{publicationId:'p'+n,label:'English',language:'en'}},{kind:'issue',id:'i'+n,document:issueDocument('e'+n)});
 metadata.insertBatch(records,evidence);
 const covers=new Covers({root,jobs,metadata,pdfinfo:path.join(root,'pdfinfo'),sourceCovers:{get:async()=>null},...options});
 return {root,jobs,metadata,covers,store:n=>path.join(root,'runtime','covers',sha(n)+'.png'),imported:(n,extension='pdf')=>jobs.save({id:'j'+n,issueId:'i'+n,state:'imported',import:{destination:path.join(root,'file'+n+'.'+extension),sha256:sha(n)}}),close:async()=>{jobs.close();metadata.close();await rm(root,{recursive:true,force:true});}};
}
test('many covers at once start only a few renderers, each file once, and later requests read the stored picture',async()=>{
 let running=0,most=0,starts=0;
 const run=async(program,args)=>{starts++;most=Math.max(most,++running);await new Promise(resolve=>setTimeout(resolve,5));await writeFile(args.at(-1)+'.png',picture(args.at(-2)));running--;};
 const f=await fixture(12,{run});try{
  for(let n=0;n<12;n++)f.imported(n);
  const wanted=[...Array(12).keys(),...Array(12).keys()],found=await Promise.all(wanted.map(n=>f.covers.get('p'+n)));
  wanted.forEach((n,at)=>assert.ok(found[at].includes('file'+n+'.pdf')));
  assert.equal(starts,12);assert.ok(most<=2,'renderers at once: '+most);
  assert.deepEqual(await f.covers.get('p3'),found[3]);assert.equal(starts,12);
  assert.equal((await readdir(path.dirname(f.store(0)))).length,12,'no partial pictures remain');
 }finally{await f.close();}
});
test('a renderer that fails is not started again at once, leaves nothing behind and does not affect other covers',async()=>{
 let starts=0;const run=async(program,args)=>{starts++;if(args.at(-2).endsWith('file0.pdf')){await writeFile(args.at(-1)+'.png',signature);throw Error('Command failed');}await writeFile(args.at(-1)+'.png',picture('good'));};
 const f=await fixture(2,{run,sourceCovers:{get:async id=>id==='p0'?Buffer.from('publisher cover'):null}});try{
  f.imported(0);f.imported(1);const [broken,good]=await Promise.all([f.covers.get('p0'),f.covers.get('p1')]);
  assert.equal(broken.toString(),'publisher cover');assert.ok(good.includes('good'));
  for(let n=0;n<5;n++)assert.equal((await f.covers.get('p0')).toString(),'publisher cover');
  assert.equal(starts,2);assert.deepEqual(await readdir(path.dirname(f.store(0))),[path.basename(f.store(1))]);
 }finally{await f.close();}
});
test('without a PDF renderer the publisher cover is used, and a half-written stored picture is rendered again',async()=>{
 const f=await fixture(1,{pdfinfo:null,sourceCovers:{get:async()=>Buffer.from('publisher cover')}});try{f.imported(0);assert.equal((await f.covers.get('p0')).toString(),'publisher cover');}finally{await f.close();}
 for(const damaged of [Buffer.alloc(0),Buffer.concat([signature,Buffer.from('half a picture')])]){
  const g=await fixture(1,{run:async(program,args)=>writeFile(args.at(-1)+'.png',picture('complete'))});try{g.imported(0);await mkdir(path.dirname(g.store(0)),{recursive:true});await writeFile(g.store(0),damaged);assert.ok((await g.covers.get('p0')).includes('complete'));assert.ok((await readFile(g.store(0))).includes('complete'));}finally{await g.close();}
 }
});
function storedZip(name,bytes){
 const local=Buffer.alloc(30),central=Buffer.alloc(46),end=Buffer.alloc(22),title=Buffer.from(name),crc=crc32(bytes);
 local.writeUInt32LE(0x04034b50,0);local.writeUInt32LE(crc,14);local.writeUInt32LE(bytes.length,18);local.writeUInt32LE(bytes.length,22);local.writeUInt16LE(title.length,26);
 central.writeUInt32LE(0x02014b50,0);central.writeUInt32LE(crc,16);central.writeUInt32LE(bytes.length,20);central.writeUInt32LE(bytes.length,24);central.writeUInt16LE(title.length,28);
 end.writeUInt32LE(0x06054b50,0);end.writeUInt16LE(1,8);end.writeUInt16LE(1,10);end.writeUInt32LE(46+title.length,12);end.writeUInt32LE(30+title.length+bytes.length,16);
 return Buffer.concat([local,title,bytes,central,title,end]);
}
test('the cover inside an archive is kept, so the archive is unpacked once',async()=>{
 const f=await fixture(1);try{
  const cover=picture('page one'),file=path.join(f.root,'file0.cbz');await writeFile(file,storedZip('01.png',cover));f.imported(0,'cbz');
  assert.deepEqual(await f.covers.get('p0'),cover);assert.deepEqual(await readFile(f.store(0)),cover);
  await rm(file);assert.deepEqual(await f.covers.get('p0'),cover);
 }finally{await f.close();}
});
test('the newest imported file of a publication is the one a scan of every job finds, through job and record changes',async()=>{
 const f=await fixture(6);let seed=7;const below=n=>{seed=(seed*48271)%2147483647;return seed%n;};
 const scan=publicationId=>f.jobs.all().filter(job=>job.state==='imported'&&job.import?.destination&&/^[a-f0-9]{64}$/.test(job.import.sha256)).reverse().find(job=>{const issue=f.metadata.get('issue',job.issueId),edition=issue&&f.metadata.get('edition',issue.document.editionId);return edition?.document.publicationId===publicationId;})?.import.sha256;
 try{
  for(let n=6;n<60;n++)f.metadata.insertBatch([{kind:'issue',id:'i'+n,document:issueDocument('e'+below(6))}],evidence);
  let found=0;for(let step=0;step<200;step++){
   const issue='i'+below(60),edition='e'+below(6),id='j'+below(80);
   if(below(10)===0)f.metadata.refresh('issue',issue,issueDocument(edition),evidence,f.metadata.get('issue',issue).revision);
   else if(below(15)===0)f.metadata.override('edition',edition,{publicationId:'p'+below(6)},evidence,f.metadata.get('edition',edition).revision);
   else if(below(10)===0)f.jobs.db.prepare('DELETE FROM jobs WHERE id=?').run(id);
   else f.jobs.save({id,issueId:issue,state:below(3)?'imported':'attention',...(below(6)?{import:{destination:'file.pdf',sha256:sha(step)}}:{})});
   for(let n=0;n<6;n++){const actual=f.covers.importedFile('p'+n)?.sha256;assert.equal(actual,scan('p'+n));if(actual)found++;}
  }
  assert.ok(found>500);
 }finally{await f.close();}
});
test('the list of known covers names magazines with an imported file or a remembered source cover, and renders nothing',async()=>{
 let starts=0;const f=await fixture(4,{run:async()=>{starts++;}});try{
  f.imported(1);
  const {createHash}=await import('node:crypto');await mkdir(path.join(f.root,'runtime','covers'),{recursive:true});
  await writeFile(path.join(f.root,'runtime','covers','publication-'+createHash('sha256').update('p3').digest('hex')+'.json'),'{}');
  assert.deepEqual(await f.covers.known(),['p1','p3']);assert.equal(starts,0);
  f.imported(0);assert.deepEqual(await f.covers.known(),['p0','p1','p3'],'a new import is seen without restarting');
 }finally{await f.close();}
 const empty=await fixture(2);try{assert.deepEqual(await empty.covers.known(),[],'no covers folder yet');}finally{await empty.close();}
});
