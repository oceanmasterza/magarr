import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {metadataFields,validateMetadata} from './metadata-store.mjs';
import {readBoundedResponse} from './bounded-response.mjs';
const fail=(status,code)=>Object.assign(Error(code),{status,code});
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const identityFields=['publicationId','editionId'];
function source(value){
 if(!value||typeof value.provider!=='string'||!value.provider.trim()||value.provider.length>200||typeof value.record!=='string'||!value.record.trim()||value.record.length>2000||!Number.isFinite(Date.parse(value.retrievedAt)))throw fail(400,'metadata_source_required');
 return {provider:value.provider,record:value.record,retrievedAt:value.retrievedAt};
}
function patchFields(kind,patch){
 if(!patch||typeof patch!=='object'||Array.isArray(patch)||!Object.keys(patch).length||Object.keys(patch).some(key=>!metadataFields[kind]?.includes(key)||identityFields.includes(key)||key==='status'))throw fail(400,'invalid_metadata_patch');
 return Object.fromEntries(Object.entries(patch).sort(([a],[b])=>a.localeCompare(b)));
}
export class MetadataReconciliation{
 constructor(metadata,{fetcher=fetch,clock=Date.now}={}){Object.assign(this,{metadata,fetcher,clock});this.lastArchive=0;}
 record(kind,id){if(!metadataFields[kind]||typeof id!=='string'||!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(id))throw fail(400,'invalid_metadata_identity');const record=this.metadata.get(kind,id);if(!record)throw fail(404,'metadata_record_missing');return record;}
 inspect(kind,id){
  const record=this.record(kind,id),rows=this.metadata.db.prepare('SELECT revision,action,document,evidence,created_at FROM changes WHERE kind=? AND id=? ORDER BY revision').all(kind,id);
  const provenance={};let previous={base:{},overrides:{}};
  for(const row of rows){const current=JSON.parse(row.document),evidence=JSON.parse(row.evidence);for(const key of metadataFields[kind]){
   provenance[key]??={};
   if(Object.hasOwn(current.base,key)&&(row.action==='refresh'||row.action==='import'||(row.action==='reconcile-refresh'&&evidence.fields?.includes(key))||!isDeepStrictEqual(previous.base[key],current.base[key])))provenance[key].base=evidence;
   if(Object.hasOwn(current.overrides,key)&&(!Object.hasOwn(previous.overrides,key)||!isDeepStrictEqual(previous.overrides[key],current.overrides[key])))provenance[key].override=evidence;
   if(!Object.hasOwn(current.overrides,key))delete provenance[key].override;
  }previous=current;}
  return {...record,fields:metadataFields[kind].filter(key=>!identityFields.includes(key)&&key!=='status').map(key=>({key,base:record.base[key]??null,value:record.document[key]??null,locked:Object.hasOwn(record.overrides,key),provenance:provenance[key]||{}})),history:rows.slice(-100).reverse().map(row=>({revision:row.revision,action:row.action,createdAt:row.created_at,provenance:JSON.parse(row.evidence)})),historyTruncated:rows.length>100};
 }
 preview({kind,id,patch,provenance,expectedRevision}){
  const old=this.record(kind,id);if(old.revision!==expectedRevision)throw fail(409,'metadata_revision_conflict');
  patch=patchFields(kind,patch);provenance=source(provenance);const base={...old.base,...patch};validateMetadata(kind,id,base);validateMetadata(kind,id,{...base,...old.overrides});
  const input={kind,id,patch,provenance,expectedRevision},changes=Object.entries(patch).map(([field,incoming])=>({field,current:old.document[field]??null,previousSource:old.base[field]??null,incoming,locked:Object.hasOwn(old.overrides,field),effective:Object.hasOwn(old.overrides,field)?old.overrides[field]:incoming,changed:!isDeepStrictEqual(old.base[field],incoming)}));
  return {...input,previewDigest:digest(input),changes,requiresConfirmation:true};
 }
 apply(input){if(input.confirmed!==true)throw fail(400,'metadata_confirmation_required');const preview=this.preview(input);if(input.previewDigest!==preview.previewDigest)throw fail(409,'metadata_preview_changed');this.metadata.mutate(input.kind,input.id,'reconcile-refresh',old=>({base:{...old.base,...preview.patch},overrides:old.overrides}),{...preview.provenance,fields:Object.keys(preview.patch)},input.expectedRevision);return this.inspect(input.kind,input.id);}
 edit({kind,id,patch={},unlock=[],reason,expectedRevision}){
  const old=this.record(kind,id);if(old.revision!==expectedRevision)throw fail(409,'metadata_revision_conflict');
  if(!patch||typeof patch!=='object'||Array.isArray(patch)||typeof reason!=='string'||!reason.trim()||reason.length>1000||!Array.isArray(unlock)||unlock.some(key=>!metadataFields[kind].includes(key)||identityFields.includes(key)||key==='status')||unlock.some(key=>Object.hasOwn(patch,key)))throw fail(400,'metadata_edit_reason_required');
  if(Object.keys(patch).length)patch=patchFields(kind,patch);else if(!unlock.length)throw fail(400,'empty_metadata_edit');
  const evidence={provider:'local-user',record:reason.trim(),retrievedAt:new Date(this.clock()).toISOString()};
  this.metadata.mutate(kind,id,'reconcile-edit',record=>{const overrides={...record.overrides,...patch};for(const key of unlock)delete overrides[key];return {base:record.base,overrides};},evidence,expectedRevision);
  return this.inspect(kind,id);
 }
 async archive({kind,id,identifier,expectedRevision}){
  this.record(kind,id);if(kind!=='issue'||typeof identifier!=='string'||!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/.test(identifier))throw fail(400,'invalid_archive_identifier');
  if(this.archiveBusy||this.clock()-this.lastArchive<5000)throw fail(429,'metadata_provider_rate_limited');this.archiveBusy=true;this.lastArchive=this.clock();
  try{const response=await this.fetcher('https://archive.org/metadata/'+encodeURIComponent(identifier),{redirect:'error',signal:AbortSignal.timeout(15000),headers:{Accept:'application/json'}});if(!response.ok){await response.body?.cancel();throw fail(502,'metadata_provider_unavailable');}
   const raw=JSON.parse((await readBoundedResponse(response,2*1024*1024)).toString('utf8')),m=raw.metadata;
   if(!m||m.identifier!==identifier)throw fail(502,'metadata_provider_invalid');
   const first=value=>Array.isArray(value)?value[0]:value,patch={};
   if(typeof first(m.title)==='string')patch.coverLabel=first(m.title).slice(0,1000);
   if(typeof first(m.volume)==='string')patch.volume=first(m.volume).slice(0,1000);
   if(typeof first(m.issue)==='string')patch.number=first(m.issue).slice(0,1000);
   // Archive date/upload date does not establish the publisher's release date.
   if(!Object.keys(patch).length)throw fail(422,'metadata_provider_no_fields');
   return {...this.preview({kind,id,expectedRevision,patch,provenance:{provider:'Internet Archive (unverified item metadata)',record:'https://archive.org/details/'+identifier,retrievedAt:new Date(this.clock()).toISOString()}}),warning:'Verify publication, edition and issue identity. Archive dates are not imported as release dates.'};
  }catch(error){if(error.status)throw error;throw fail(502,'metadata_provider_invalid');}finally{this.archiveBusy=false;}
 }
}
