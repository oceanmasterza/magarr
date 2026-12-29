import { DatabaseSync } from 'node:sqlite';
import {RowCache,addIndexes,copyJson,parseDocument} from './row-cache.mjs';

export const metadataFields = {
  publication: ['title','aliases','publisher','summary','frequency','status'],
  edition: ['publicationId','label','language','market','issn','issnL','status'],
  issue: ['editionId','number','volume','coverDate','coverLabel','datePrecision','releaseDate','releaseDateStatus','summary','kind','status'],
};
const fields=metadataFields;
const idPattern=/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;
export function validateMetadata(kind,id,document) {
  if(!fields[kind] || !idPattern.test(id))throw new Error('Invalid metadata identity');
  if(!document || typeof document!=='object' || Array.isArray(document))throw new Error('Invalid metadata document');
  for(const [key,value] of Object.entries(document)) {
    if(!fields[kind].includes(key))throw new Error(`Unsupported metadata field: ${key}`);
    if(key==='aliases') {
      if(!Array.isArray(value)||value.length>100||value.some(v=>typeof v!=='string'||v.length>300))throw new Error('Invalid aliases');
    } else if(value!==null && (typeof value!=='string'||value.length>1000))throw new Error(`Invalid ${key}`);
  }
  for(const key of kind==='publication'?['title']:kind==='edition'?['publicationId','label','language']:['editionId','coverLabel','datePrecision','kind','status']) {
    if(typeof document[key]!=='string'||!document[key].trim())throw new Error(`Missing ${key}`);
  }
  if(kind==='issue') {
    if(document.releaseDateStatus!=null&&!['unknown','estimated','confirmed'].includes(document.releaseDateStatus))throw new Error('Invalid release date status');
    if(document.releaseDate){
      if(!/^\d{4}-\d{2}-\d{2}$/.test(document.releaseDate)||!Number.isFinite(Date.parse(document.releaseDate))||new Date(document.releaseDate+'T00:00:00Z').toISOString().slice(0,10)!==document.releaseDate)throw new Error('Invalid release date');
      if(!['estimated','confirmed'].includes(document.releaseDateStatus))throw new Error('Invalid release date: estimated or confirmed status required');
    }else if(['estimated','confirmed'].includes(document.releaseDateStatus))throw new Error('Invalid release date: date required');
    if(!['unknown','year','month','day','season','range'].includes(document.datePrecision))throw new Error('Invalid date precision');
    if(!['regular','special','supplement','combined'].includes(document.kind))throw new Error('Invalid issue kind');
    if(document.coverDate) {
      const pattern={year:/^\d{4}$/,month:/^\d{4}-(0[1-9]|1[0-2])$/,day:/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/}[document.datePrecision];
      if(!pattern?.test(document.coverDate))throw new Error('Cover date disagrees with precision');
      if(document.datePrecision==='day'&&new Date(document.coverDate+'T00:00:00Z').toISOString().slice(0,10)!==document.coverDate)throw new Error('Invalid calendar day');
    } else if(['year','month','day'].includes(document.datePrecision))throw new Error('Cover date required for precision');
  }
  for(const key of ['issn','issnL'])if(document[key]){
    if(!/^\d{4}-\d{3}[\dX]$/.test(document[key]))throw new Error('Invalid ISSN');
    const digits=document[key].replace('-','');let sum=0;for(let i=0;i<8;i++)sum+=(digits[i]==='X'?10:Number(digits[i]))*(8-i);
    if(sum%11)throw new Error('Invalid ISSN checksum');
  }
}
const validate=validateMetadata;
function evidence(value) {
  if(!value||typeof value.provider!=='string'||!value.provider.trim()||typeof value.record!=='string'||!value.record.trim()||!Number.isFinite(Date.parse(value.retrievedAt)))throw new Error('Source provenance required');
  if(value.provider.length>200||value.record.length>2000)throw new Error('Provenance too long');
  if(value.fields!==undefined&&(!Array.isArray(value.fields)||value.fields.length>30||value.fields.some(key=>typeof key!=='string'||!Object.values(fields).some(list=>list.includes(key)))))throw new Error('Invalid provenance fields');
  return {provider:value.provider,record:value.record,retrievedAt:value.retrievedAt,...(value.fields?{fields:[...new Set(value.fields)]}: {})};
}

const parentField={edition:'publicationId',issue:'editionId'};
// Records of `kind` whose parent is one of `parentIds`, in the order list() gives them.
export function childRecords(metadata,kind,parentIds){
  const parents=new Set(parentIds);
  return metadata.children?metadata.children(kind,parents):metadata.list(kind).filter(record=>parents.has(record.document[parentField[kind]]));
}

// Dedicated metadata database: assessment observations and client jobs have separate stores.
export class MetadataStore {
  constructor(filename) {
    this.db=new DatabaseSync(filename);
    this.db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;');
    const version=this.db.prepare('PRAGMA user_version').get().user_version;
    if(version>1){this.db.close();throw new Error('Unsupported future metadata schema');}
    if(version===0)this.db.exec(`BEGIN IMMEDIATE;
      CREATE TABLE records(kind TEXT NOT NULL,id TEXT NOT NULL,base TEXT NOT NULL,overrides TEXT NOT NULL DEFAULT '{}',revision INTEGER NOT NULL,PRIMARY KEY(kind,id));
      CREATE TABLE changes(sequence INTEGER PRIMARY KEY AUTOINCREMENT,kind TEXT NOT NULL,id TEXT NOT NULL,revision INTEGER NOT NULL,action TEXT NOT NULL,document TEXT NOT NULL,evidence TEXT NOT NULL,created_at TEXT NOT NULL);
      PRAGMA user_version=1; COMMIT;`);
    addIndexes(this.db,'CREATE INDEX IF NOT EXISTS changes_by_record ON changes(kind,id,revision)');
    this.cache=new RowCache(this.db,{table:'records',group:'kind',key:'id',decode:row=>{
      const base=parseDocument(row.base),overrides=parseDocument(row.overrides);
      return {schemaVersion:1,kind:row.kind,id:row.id,revision:row.revision,base,overrides,document:{...base,...overrides}};
    }});
    this.exists=this.db.prepare('SELECT 1 FROM records WHERE kind=? AND id=?');
    this.putRecord=this.db.prepare('INSERT INTO records(kind,id,base,overrides,revision) VALUES(?,?,?,?,?) ON CONFLICT(kind,id) DO UPDATE SET base=excluded.base,overrides=excluded.overrides,revision=excluded.revision');
    this.putChange=this.db.prepare('INSERT INTO changes(kind,id,revision,action,document,evidence,created_at) VALUES(?,?,?,?,?,?,?)');
  }
  close(){this.db.close();}
  insertBatch(records,provenance){
    const source=evidence(provenance);this.db.exec('BEGIN IMMEDIATE');
    try{for(const {kind,id,document} of records){
      if(this.exists.get(kind,id))throw new Error('Metadata revision conflict');
      validate(kind,id,document);this.checkParent(kind,document);
      this.putRecord.run(kind,id,JSON.stringify(document),'{}',1);
      this.putChange.run(kind,id,1,'import',JSON.stringify({base:document,overrides:{}}),JSON.stringify(source),new Date().toISOString());
    }this.db.exec('COMMIT');return records.length;}catch(error){this.db.exec('ROLLBACK');throw error;}
  }
  // A damaged record reads as missing and is left out of lists, so one bad row cannot stop every screen and
  // worker. It is reported once, listed by damagedRecords(), and refuses to be overwritten by mutate().
  get(kind,id) {
    const value=this.cache.find(id,kind)?.value;
    return value?copyJson(value):null;
  }
  list(kind) {
    if(!fields[kind])throw new Error('Invalid metadata kind');
    return this.cache.entries(kind).map(entry=>copyJson(entry.value));
  }
  children(kind,parentIds) {
    const byParent=this.cache.derive(kind,'byParent',view=>Map.groupBy(view.ordered.filter(entry=>entry.value),entry=>entry.value.document[parentField[kind]]));
    const parents=new Set(parentIds),found=[...parents].flatMap(id=>byParent.get(id)||[]);
    if(parents.size>1)found.sort(this.cache.compare);
    return found.map(entry=>copyJson(entry.value));
  }
  damagedRecords() {
    return Object.keys(fields).flatMap(kind=>this.cache.view(kind).ordered.filter(entry=>entry.damaged).map(entry=>({kind,id:entry.key})));
  }
  // Who supplied the newest revision of these records.
  latestProviders(kind,ids) {
    this.providers??=this.db.prepare(`SELECT DISTINCT CASE WHEN json_valid(evidence) THEN json_extract(evidence,'$.provider') END AS provider
      FROM (SELECT (SELECT evidence FROM changes WHERE kind=? AND id=wanted.value ORDER BY revision DESC LIMIT 1) AS evidence FROM json_each(?) AS wanted)`);
    return this.providers.all(kind,JSON.stringify(ids)).map(row=>row.provider).filter(Boolean);
  }
  checkParent(kind,document) {
    const parent=kind==='edition'?['publication',document.publicationId]:kind==='issue'?['edition',document.editionId]:null;
    if(parent&&!this.exists.get(...parent))throw new Error('Metadata parent does not exist');
  }
  mutate(kind,id,action,edit,provenance,expectedRevision) {
    const source=evidence(provenance);
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const entry=this.cache.find(id,kind);
      if(entry?.damaged)throw Object.assign(new Error('Metadata record is damaged'),{status:409,code:'metadata_record_damaged'});
      const old=entry?copyJson(entry.value):null;
      if(!Number.isInteger(expectedRevision)||expectedRevision!==(old?.revision||0))throw new Error('Metadata revision conflict');
      const {base,overrides}=edit(old);
      validate(kind,id,base);validate(kind,id,{...base,...overrides});this.checkParent(kind,base);this.checkParent(kind,{...base,...overrides});
      const revision=(old?.revision||0)+1;
      this.putRecord.run(kind,id,JSON.stringify(base),JSON.stringify(overrides),revision);
      this.putChange.run(kind,id,revision,action,JSON.stringify({base,overrides}),JSON.stringify(source),new Date().toISOString());
      this.db.exec('COMMIT');return this.get(kind,id);
    }catch(error){this.db.exec('ROLLBACK');throw error;}
  }
  refresh(kind,id,document,provenance,expectedRevision) {
    return this.mutate(kind,id,'refresh',old=>({base:document,overrides:old?.overrides||{}}),provenance,expectedRevision);
  }
  override(kind,id,patch,provenance,expectedRevision) {
    return this.mutate(kind,id,'override',old=>{
      if(!old)throw new Error('Metadata record missing');
      if(!patch||typeof patch!=='object'||Array.isArray(patch))throw new Error('Invalid override patch');
      return {base:old.base,overrides:{...old.overrides,...patch}};
    },provenance,expectedRevision);
  }
  clearOverrides(kind,id,keys,provenance,expectedRevision) {
    return this.mutate(kind,id,'clear-overrides',old=>{
      if(!old||!Array.isArray(keys)||keys.some(k=>!fields[kind].includes(k)))throw new Error('Invalid override fields');
      const overrides={...old.overrides};for(const key of keys)delete overrides[key];
      return {base:old.base,overrides};
    },provenance,expectedRevision);
  }
  // In the order they were made: the first ones after the cursor, or with latest the newest ones.
  changes(after=0,limit=100,latest=false) {
    if(!Number.isSafeInteger(after)||after<0||!Number.isInteger(limit)||limit<1||limit>500)throw new Error('Invalid change cursor');
    // A damaged entry keeps its place with null contents, so a reader's cursor can move past it.
    const parse=text=>{try{return JSON.parse(text);}catch{return null;}};
    const rows=this.db.prepare(`SELECT * FROM changes WHERE sequence>? ORDER BY sequence ${latest?'DESC':'ASC'} LIMIT ?`).all(after,limit);if(latest)rows.reverse();return rows.map(row=>({...row,document:parse(row.document),evidence:parse(row.evidence)}));
  }
}
