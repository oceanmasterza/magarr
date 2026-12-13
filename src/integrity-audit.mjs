import {stat} from 'node:fs/promises';
import {sha256} from './importer.mjs';
export async function auditImports(jobs,qbit){
 const items=[];
 for(const job of jobs.filter(j=>j.state==='imported')){
  const result={id:job.id,issueId:job.issueId,protocol:job.protocol,filesVerified:false,torrentVerified:job.protocol==='torrent'?false:null,errors:[]};
  if(!job.import?.source||!job.import?.destination||!job.import?.sha256)result.errors.push('import-evidence-missing');
  else try{
   const [sourceBefore,destinationBefore]=await Promise.all([stat(job.import.source),stat(job.import.destination)]);
   const [sourceHash,destinationHash]=await Promise.all([sha256(job.import.source),sha256(job.import.destination)]);
   const [sourceAfter,destinationAfter]=await Promise.all([stat(job.import.source),stat(job.import.destination)]);
   if(sourceBefore.size!==sourceAfter.size||sourceBefore.mtimeMs!==sourceAfter.mtimeMs||destinationBefore.size!==destinationAfter.size||destinationBefore.mtimeMs!==destinationAfter.mtimeMs)result.errors.push('files-changed-during-audit');
   if(sourceHash!==job.import.sha256||destinationHash!==job.import.sha256)result.errors.push('checksum-mismatch');
   if(sourceAfter.size!==job.import.size||destinationAfter.size!==job.import.size)result.errors.push('size-mismatch');
   result.filesVerified=result.errors.length===0;
  }catch{result.errors.push('file-unavailable');}
  if(job.protocol==='torrent')try{
   const torrent=await qbit.get(job.id);
   if(!torrent)result.errors.push('torrent-missing');
   else{result.torrentState=torrent.state;
    if(torrent.progress!==1||torrent.amount_left!==0)result.errors.push('torrent-incomplete');
    if(torrent.clientKind==='transmission'){if(torrent.activity!=='seeding'||torrent.paused)result.errors.push('torrent-not-seed-capable');if(Number(torrent.seedRatioMode)!==2||Number(torrent.seedIdleMode)!==2)result.errors.push('torrent-sharing-limit-not-unlimited');}
    else if(torrent.clientKind==='deluge'){if(torrent.activity!=='seeding'||torrent.paused)result.errors.push('torrent-not-seed-capable');if(torrent.stop_at_ratio!==false||torrent.remove_at_ratio!==false)result.errors.push('torrent-sharing-limit-not-unlimited');}
    else if(torrent.clientKind==='rtorrent'){if(torrent.activity!=='seeding'||torrent.paused)result.errors.push('torrent-not-seed-capable');if(torrent.magarrRatio!==null&&torrent.magarrRatio!==''&&torrent.magarrRatio!==undefined||torrent.magarrMinutes!==null&&torrent.magarrMinutes!==''&&torrent.magarrMinutes!==undefined)result.errors.push('torrent-sharing-limit-not-unlimited');}
    else if(torrent.clientKind==='aria2'){if(torrent.activity!=='seeding'||torrent.paused)result.errors.push('torrent-not-seed-capable');if(Number(torrent.seedRatioOption)!==0||torrent.seedTimeOption!=null&&torrent.seedTimeOption!=='')result.errors.push('torrent-sharing-limit-not-unlimited');}
    else if(torrent.clientKind==='flood'){if(torrent.activity!=='seeding'||torrent.paused)result.errors.push('torrent-not-seed-capable');if(torrent.magarrRatio!==null&&torrent.magarrRatio!==''&&torrent.magarrRatio!==undefined||torrent.magarrMinutes!==null&&torrent.magarrMinutes!==''&&torrent.magarrMinutes!==undefined)result.errors.push('torrent-sharing-limit-not-unlimited');}
    else{if(!['uploading','stalledUP','forcedUP','queuedUP'].includes(torrent.state))result.errors.push('torrent-not-seed-capable');if(['ratio_limit','seeding_time_limit','inactive_seeding_time_limit'].some(k=>torrent[k]!==-1))result.errors.push('torrent-sharing-limit-not-unlimited');}
    result.torrentVerified=!result.errors.some(e=>e.startsWith('torrent-'));
   }
  }catch{result.errors.push('torrent-client-unavailable');}
  items.push(result);
 }
 return {checkedAt:new Date().toISOString(),scope:'Recorded imported jobs only; read-only file hashes and torrent state',imports:items.length,passed:items.length>0&&items.every(i=>i.filesVerified&&i.torrentVerified!==false),items};
}
