import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {MetadataStore} from './metadata-store.mjs';
import {validIssn} from './magazine-identity.mjs';
export const titleCatalogueFormat='magarr-title-catalogue',titleCatalogueLimit=200000;
// A title feed fills the local search catalogue. It never adds anything to the library.
export function parseTitleCatalogue(document){
 if(!document||typeof document!=='object'||Array.isArray(document)||document.schemaVersion!==1||document.format!==titleCatalogueFormat||!Array.isArray(document.titles)||!document.titles.length||document.titles.length>titleCatalogueLimit)throw new Error('Invalid title catalogue');
 const updatedAt=typeof document.generatedAt==='string'&&Number.isFinite(Date.parse(document.generatedAt))?new Date(document.generatedAt).toISOString():new Date().toISOString();
 const text=(value,limit)=>typeof value==='string'&&value.trim()&&value.trim().length<=limit&&!/[\u0000-\u001f\u007f]/.test(value)?value.trim():null,issn=value=>validIssn(value)?value:null,seen=new Set(),rows=[];let skipped=0;
 for(const record of document.titles){
  const title=text(record?.title,1000);if(!title||typeof record.id!=='string'||!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(record.id)||seen.has(record.id)){skipped++;continue;}seen.add(record.id);
  const url=text(record.sourceUrl,2000);rows.push(['mainstream:'+record.id,title,issn(record.issn),issn(record.issnL),text(record.publisher,1000),text(record.country,200),text(record.language,64),url?.startsWith('https://')?url:null,updatedAt]);
 }
 if(!rows.length)throw new Error('Invalid title catalogue');return {rows,skipped};
}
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
