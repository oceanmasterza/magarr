import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {MetadataStore} from './metadata-store.mjs';
export function importCatalogue(metadata,{catalogue,confirmed=false,previewDigest}){
 const keys=['schemaVersion','format','purpose','redistributionApproved','publications','editions','issues'];
 if(!catalogue||typeof catalogue!=='object'||Array.isArray(catalogue)||Object.keys(catalogue).some(k=>!keys.includes(k))||catalogue.schemaVersion!==1||catalogue.format!=='magarr-catalogue'||catalogue.purpose!=='local-transfer'||catalogue.redistributionApproved!==false||typeof confirmed!=='boolean')throw new Error('Invalid catalogue transfer');
 const records=[],staging=new MetadataStore(':memory:'),source={provider:'local-transfer',record:'local:catalogue-transfer',retrievedAt:new Date().toISOString()};
 try{for(const kind of ['publication','edition','issue']){
  const list=catalogue[kind+'s'];if(!Array.isArray(list)||!list.length||list.length>1000)throw new Error('Invalid catalogue collection');
  for(const record of list){
   if(!record||typeof record!=='object'||Array.isArray(record)||Object.keys(record).some(k=>!['id','document'].includes(k))||typeof record.id!=='string')throw new Error('Invalid catalogue record');
   if(staging.get(kind,record.id))throw new Error('Invalid duplicate catalogue ID');
   staging.refresh(kind,record.id,record.document,source,0);records.push({kind,id:record.id,document:record.document});
  }
 }}finally{staging.close();}
 const additions=[],conflicts=[],unchanged=[];
 for(const record of records){
  const existing=metadata.get(record.kind,record.id),document={...record.document,status:'local-import-unverified'};
  if(!existing)additions.push({...record,document});
  else if(isDeepStrictEqual(existing.document,record.document)||isDeepStrictEqual(existing.document,document))unchanged.push({kind:record.kind,id:record.id});
  else conflicts.push({kind:record.kind,id:record.id,revision:existing.revision});
 }
 const digest=createHash('sha256').update(JSON.stringify({catalogue,additions,conflicts,unchanged})).digest('hex');
 const result={previewDigest:digest,additions:additions.map(({kind,id})=>({kind,id})),conflicts,unchanged,imported:0,requiresVerification:true};
 if(!confirmed)return result;
 if(previewDigest!==digest)throw Object.assign(new Error('import_preview_changed'),{status:409,code:'import_preview_changed'});
 if(conflicts.length)throw Object.assign(new Error('catalogue_import_conflicts'),{status:409,code:'catalogue_import_conflicts'});
 result.imported=metadata.insertBatch(additions,{...source,record:'local:catalogue-transfer/'+digest});return result;
}
