import { readFile, mkdir, writeFile, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { ProwlarrClient, localProwlarrConfig, QbitClient } from '../src/clients.mjs';
import { inspectTorrent } from '../src/torrent.mjs';
import { JobStore } from '../src/jobs.mjs';
import { resolveRelease, previewPath } from '../src/matcher.mjs';
import { sourceFile, inspectPdf, verifiedCopy, sha256 } from '../src/importer.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const mode=process.argv[2] || 'status';
if(!['prepare','submit','poll','status'].includes(mode))throw new Error('Expected prepare, submit, poll or status');
const runtime=path.join(root,'runtime');await mkdir(runtime,{recursive:true});
const readJson=async f=>JSON.parse((await readFile(f,'utf8')).replace(/^\uFEFF/,''));
const issues=(await readJson(path.join(root,'data/verified-issues.json'))).issues;
const store=new JobStore(path.join(runtime,'magarr.sqlite'));
const qbit=new QbitClient();
const downloadRoot=path.join(root,'downloads','magpi');
const libraryRoot=path.join(root,'library');
const pdfinfo=process.env.MAGARR_PDFINFO;
try {
  if(mode==='prepare') {
    const candidates=await readJson(path.join(root,'assessment/private/magpi-live-candidates.json'));
    const prowlarr=new ProwlarrClient(await localProwlarrConfig());
    for(const release of candidates) {
      const match=resolveRelease(release,issues);
      if(match.decision!=='catalogue-matched'||!['magpi-en-137','magpi-en-138'].includes(match.issueId)||match.parsed.vip)throw new Error('Unverified or ineligible pilot release');
      const existing=store.all().find(j=>j.issueId===match.issueId&&j.protocol==='torrent');
      if(existing){console.log(JSON.stringify({issueId:existing.issueId,state:existing.state,existing:true}));continue;}
      const bytes=await prowlarr.fetchTorrent(release), metadata=inspectTorrent(bytes);
      if(metadata.totalSize>256*1024*1024||metadata.files.filter(f=>/\.pdf$/i.test(f.name)).length!==1)throw new Error('Pilot requires one PDF below 256 MiB');
      const torrentPath=path.join(runtime,metadata.infoHash+'.torrent');await writeFile(torrentPath,bytes,{flag:'wx'}).catch(async error=>{if(error.code!=='EEXIST')throw error;if(inspectTorrent(await readFile(torrentPath)).infoHash!==metadata.infoHash)throw new Error('Cached torrent conflict');});
      const job={id:metadata.infoHash,issueId:match.issueId,protocol:'torrent',state:'prepared',title:release.title,indexerId:release.indexerId,torrentPath,metadata,downloadRoot,libraryRoot,createdAt:new Date().toISOString()};
      store.save(job,'Prepared validated torrent metadata');console.log(JSON.stringify({issueId:job.issueId,state:job.state,files:metadata.files,totalSize:metadata.totalSize}));
    }
  }
  if(mode==='submit') {
    await mkdir(downloadRoot,{recursive:true});
    for(const job of store.all().filter(j=>j.protocol==='torrent')) {
      let current=await qbit.get(job.id);
      if(!current&&job.state==='prepared') {
        job.state='submitting';store.save(job,'Submission intent persisted before client call');
        await qbit.submit(await readFile(job.torrentPath),{hash:job.id,savePath:job.downloadRoot});
        for(let i=0;i<10&&!current;i++){await new Promise(r=>setTimeout(r,500));current=await qbit.get(job.id);}
      }
      if(!current){console.log(JSON.stringify({issueId:job.issueId,state:job.state,message:'Awaiting client reconciliation; no automatic re-submission'}));continue;}
      await qbit.enforceSeedPolicy(job.id);
      if(job.state!=='imported')job.state='downloading';store.save(job,'Torrent present; category, tags, save path, and seed policy verified');
      console.log(JSON.stringify({issueId:job.issueId,state:job.state,clientState:current.state,progress:current.progress}));
    }
  }
  if(mode==='poll'||mode==='status') {
    for(const job of store.all().filter(j=>j.protocol==='torrent')) {
      const current=await qbit.get(job.id);
      if(!current){console.log(JSON.stringify({issueId:job.issueId,state:job.state,clientPresent:false}));continue;}
      if(mode==='poll') {
        await qbit.enforceSeedPolicy(job.id);
        if(current.progress===1&&current.amount_left===0&&job.state!=='imported') {
          const files=await qbit.files(job.id);const pdfs=files.filter(f=>/\.pdf$/i.test(f.name));
          if(pdfs.length!==1||pdfs[0].progress!==1)throw new Error('Completed PDF is ambiguous or incomplete');
          const source=await sourceFile(typeof qbit.mapSavePath==='function'?qbit.mapSavePath(current.save_path,[],job.id):current.save_path,pdfs[0].name);
          if((await stat(source)).size!==pdfs[0].size)throw new Error('Client/source size mismatch');
          const issue=issues.find(i=>i.id===job.issueId);
          const destination=previewPath(job.libraryRoot,'Raspberry Pi Official Magazine',issue);
          job.state='importing';store.save(job,'Verified-copy import intent');
          job.import=await verifiedCopy({source,destination,libraryRoot:job.libraryRoot,inspect:f=>inspectPdf(f,pdfinfo)});
          job.state='imported';store.save(job,'PDF inspected and SHA-256 verified; original and torrent retained');
        }
        if(job.state==='imported') {
          if(await sha256(job.import.source)!==job.import.sha256||await sha256(job.import.destination)!==job.import.sha256)throw new Error('Post-import preservation verification failed');
        }
      }
      console.log(JSON.stringify({issueId:job.issueId,state:job.state,clientPresent:true,clientState:current.state,progress:current.progress,downloadSpeed:current.dlspeed,seeds:current.num_seeds,limits:{ratio:current.ratio_limit,seeding:current.seeding_time_limit,inactive:current.inactive_seeding_time_limit},import:job.import||null}));
    }
    await writeFile(path.join(runtime,'live-magpi-evidence.json'),JSON.stringify(store.all(),null,2));
  }
} finally {store.close();}
