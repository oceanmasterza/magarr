import {createHash} from 'node:crypto';
const fail=code=>Object.assign(Error(code),{status:400,code});
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
function safeName(name){return typeof name==='string'&&name.length<=1000&&!name.startsWith('/')&&!name.startsWith('\\')&&name.split(/[\\/]/).every(part=>part&&!['.','..'].includes(part)&&!/[\x00-\x1f:]/.test(part));}
// Input inventory must come from the server's pinned-client completed-file scan,
// never directly from browser claims. This pure module makes no filesystem calls.
export function packInventoryFingerprint({parent,files}){
 if(parent?.protocol!=='torrent'||parent.pack!==true||!Array.isArray(files)||!files.length||files.length>200||typeof parent.id!=='string')throw fail('invalid_pack_inventory');
 const names=new Set();for(const file of files){const name=file.name?.replaceAll('\\','/').toLowerCase();if(!safeName(file.name)||names.has(name)||!Number.isSafeInteger(file.size)||file.size<1||file.size>2147483648||!/^[a-f0-9]{64}$/.test(file.sha256||''))throw fail('invalid_pack_inventory');names.add(name);}
 return hash([parent.id,parent.downloadClientId||'legacy-qbittorrent',files.map(file=>[file.name,file.size,file.sha256]).sort((a,b)=>a[0].localeCompare(b[0]))]);
}
export function planPackImports({parent,files,mappings,expectedFingerprint,confirmed,metadata}){
 const fingerprint=packInventoryFingerprint({parent,files});if(confirmed!==true||expectedFingerprint!==fingerprint)throw fail('pack_review_changed');
 if(!Array.isArray(mappings)||!mappings.length||mappings.length>200||new Set(mappings.map(m=>m?.name)).size!==mappings.length||new Set(mappings.map(m=>m?.issueId)).size!==mappings.length)throw fail('invalid_pack_mappings');
 const children=mappings.map(mapping=>{const file=files.find(file=>file.name===mapping.name),issue=metadata.get('issue',mapping.issueId),edition=issue&&metadata.get('edition',issue.document.editionId),publication=edition&&metadata.get('publication',edition.document.publicationId);
  if(!file||file.progress!==1||file.inspected!==true||!['pdf','epub','cbz','cbr'].includes(file.format)||!publication||!['publisher-verified','user-verified'].includes(issue.document.status))throw fail('pack_file_or_identity_requires_review');
  return {id:'pack-file-'+hash([parent.id,file.name,file.sha256,issue.id]),parentTorrentId:parent.id,downloadClientId:parent.downloadClientId||'legacy-qbittorrent',issueId:issue.id,publicationId:publication.id,relativePath:file.name,sha256:file.sha256,size:file.size,format:file.format};
 });
 return {parentTorrentId:parent.id,fingerprint,children,unmappedFiles:files.filter(file=>!mappings.some(mapping=>mapping.name===file.name)).map(file=>file.name),retention:'Parent torrent and every source file remain unchanged; import copies only.'};
}
