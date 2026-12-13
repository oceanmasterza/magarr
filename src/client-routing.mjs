const fail=(code,status=400)=>Object.assign(Error(code),{code,status});
const infohash=value=>typeof value==='string'&&/^[a-f0-9]{40}$/i.test(value);
function torrentJob(jobs,hash){if(!infohash(hash))throw fail('invalid_client_hash');const job=jobs.get(hash)||jobs.get(hash.toLowerCase());if(!job||job.protocol!=='torrent'||job.id.toLowerCase()!==hash.toLowerCase())throw fail('client_job_not_found',404);return job;}

// Writes are add, the configured seed policy, and removal of one imported
// magarr torrent after its ratio or seed-time goal. Generic request stays read-only.
export function createTorrentRouter({registry,jobs}){
 const client=hash=>registry.forJob(torrentJob(jobs,hash));
 return {
  submit(bytes,options={}){return client(options.hash).submit(bytes,options);},
  get(hash){return client(hash).get(hash);},
  files(hash){return client(hash).files(hash);},
  preserveForever(hash){return client(hash).preserveForever(hash);},
  enforceSeedPolicy(hash){return client(hash).enforceSeedPolicy(hash);},
  removalDecision(hash,torrent){if(torrent?.hash&&String(torrent.hash).toLowerCase()!==String(hash).toLowerCase())throw fail('invalid_client_hash');return client(hash).removalDecision(torrent);},
  removeAfterImport(hash,torrent){return client(hash).removeAfterImport(hash,torrent);},
  mapSavePath(savePath,fallback,hash){return client(hash).mapSavePath(savePath,fallback);},
  async request(route,params={},method='GET'){
   if(route!=='torrents/info'||method!=='GET'||!params||Object.keys(params).some(k=>k!=='hashes')||typeof params.hashes!=='string')throw fail('client_route_not_allowed');
   const hashes=params.hashes.split('|');if(!hashes.length||hashes.length>200||hashes.some(h=>!infohash(h))||new Set(hashes.map(h=>h.toLowerCase())).size!==hashes.length)throw fail('invalid_client_hashes');
   const selected=hashes.map(hash=>torrentJob(jobs,hash)),groups=registry.groups(selected);
   // Resolve every binding before any request; never fall back to another client.
   const routes=groups.map(group=>({...group,client:registry.forJob(group.jobs[0])})),rows=[];
   for(const group of routes){const allowed=new Set(group.jobs.map(j=>j.id.toLowerCase())),response=typeof group.client.listTorrents==='function'?await group.client.listTorrents(group.jobs.map(j=>j.id)):await group.client.request('torrents/info',{hashes:group.jobs.map(j=>j.id).join('|')},'GET');if(!Array.isArray(response)||response.length>1000)throw fail('invalid_client_response',502);for(const row of response)if(infohash(row?.hash)&&allowed.has(row.hash.toLowerCase()))rows.push({...row,downloadClientId:group.downloadClientId});}
   return rows;
  }
 };
}

// SAB nzo_id values are unique only within one SAB instance. Keep snapshots
// grouped; callers must never concatenate then match solely by nzo_id or name.
export async function readSabSnapshots({registry,jobs}){
 if(!Array.isArray(jobs)||jobs.length>1000||jobs.some(job=>job?.protocol!=='usenet'))throw fail('invalid_sab_jobs');
 const grouped=new Map();for(const job of jobs){const key=job.downloadClientId||'legacy-sabnzbd';if(!grouped.has(key))grouped.set(key,[]);grouped.get(key).push(job);}
 const result=[];for(const [downloadClientId,members]of grouped){try{
  const client=registry.forJob(members[0]);
  // Check every member's binding even if a caller supplied a malformed group.
  for(const job of members)if(registry.entryForJob(job).id!==downloadClientId)throw fail('invalid_sab_binding');
  const [queue,history]=await Promise.all([client.queue(),client.history()]);if(!Array.isArray(queue?.slots)||!Array.isArray(history?.slots)||queue.slots.length>1000||history.slots.length>1000)throw fail('invalid_sab_response');
  result.push({downloadClientId,jobs:members,queue:{slots:queue.slots.map(row=>({...row,downloadClientId}))},history:{slots:history.slots.map(row=>({...row,downloadClientId}))},error:null});
 }catch{result.push({downloadClientId,jobs:members,queue:null,history:null,error:'sab-unavailable'});}}
 return result;
}

export function sabRowsForJob(snapshot,job){const id=job.downloadClientId||'legacy-sabnzbd';if(!snapshot||snapshot.downloadClientId!==id||!snapshot.jobs.some(member=>member.id===job.id))throw fail('sab_snapshot_binding_mismatch');if(snapshot.error)throw fail('sab-unavailable',502);const matches=(rows,nameKey)=>rows.filter(row=>row.downloadClientId===id&&(job.clientId?row.nzo_id===job.clientId:typeof job.name==='string'&&row[nameKey]===job.name));return {queued:matches(snapshot.queue.slots,'filename'),completed:matches(snapshot.history.slots,'name')};}
