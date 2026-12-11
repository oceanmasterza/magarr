import { DatabaseSync } from 'node:sqlite';

export const metadataFields = {
  publication: ['title','aliases','publisher','summary','status'],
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

// Dedicated metadata database: assessment observations and client jobs have separate stores.
export class MetadataStore {
  constructor(filename) {
    this.db=new DatabaseSync(filename);
    this.db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL;');
    const version=this.db.prepare('PRAGMA user_version').get().user_version;
    if(version>1){this.db.close();throw new Error('Unsupported future metadata schema');}
    if(version===0)this.db.exec(`BEGIN IMMEDIATE;
      CREATE TABLE records(kind TEXT NOT NULL,id TEXT NOT NULL,base TEXT NOT NULL,overrides TEXT NOT NULL DEFAULT '{}',revision INTEGER NOT NULL,PRIMARY KEY(kind,id));
      CREATE TABLE changes(sequence INTEGER PRIMARY KEY AUTOINCREMENT,kind TEXT NOT NULL,id TEXT NOT NULL,revision INTEGER NOT NULL,action TEXT NOT NULL,document TEXT NOT NULL,evidence TEXT NOT NULL,created_at TEXT NOT NULL);
      PRAGMA user_version=1; COMMIT;`);
  }
  close(){this.db.close();}
  insertBatch(records,provenance){
    const source=evidence(provenance);this.db.exec('BEGIN IMMEDIATE');
    try{for(const {kind,id,document} of records){
      if(this.get(kind,id))throw new Error('Metadata revision conflict');
      validate(kind,id,document);this.checkParent(kind,document);
      this.db.prepare('INSERT INTO records(kind,id,base,overrides,revision) VALUES(?,?,?,?,1)').run(kind,id,JSON.stringify(document),'{}');
      this.db.prepare('INSERT INTO changes(kind,id,revision,action,document,evidence,created_at) VALUES(?,?,1,?,?,?,?)').run(kind,id,'import',JSON.stringify({base:document,overrides:{}}),JSON.stringify(source),new Date().toISOString());
    }this.db.exec('COMMIT');return records.length;}catch(error){this.db.exec('ROLLBACK');throw error;}
  }
  get(kind,id) {
    const row=this.db.prepare('SELECT * FROM records WHERE kind=? AND id=?').get(kind,id);
    if(!row)return null;
    const base=JSON.parse(row.base),overrides=JSON.parse(row.overrides);
    return {schemaVersion:1,kind,id,revision:row.revision,base,overrides,document:{...base,...overrides}};
  }
  list(kind) {
    if(!fields[kind])throw new Error('Invalid metadata kind');
    return this.db.prepare('SELECT id FROM records WHERE kind=? ORDER BY id').all(kind).map(row=>this.get(kind,row.id));
  }
  checkParent(kind,document) {
    const parent=kind==='edition'?['publication',document.publicationId]:kind==='issue'?['edition',document.editionId]:null;
    if(parent&&!this.get(...parent))throw new Error('Metadata parent does not exist');
  }
  mutate(kind,id,action,edit,provenance,expectedRevision) {
    const source=evidence(provenance);
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const old=this.get(kind,id);
      if(!Number.isInteger(expectedRevision)||expectedRevision!==(old?.revision||0))throw new Error('Metadata revision conflict');
      const {base,overrides}=edit(old);
      validate(kind,id,base);validate(kind,id,{...base,...overrides});this.checkParent(kind,base);this.checkParent(kind,{...base,...overrides});
      const revision=(old?.revision||0)+1;
      this.db.prepare(`INSERT INTO records(kind,id,base,overrides,revision) VALUES(?,?,?,?,?) ON CONFLICT(kind,id) DO UPDATE SET base=excluded.base,overrides=excluded.overrides,revision=excluded.revision`).run(kind,id,JSON.stringify(base),JSON.stringify(overrides),revision);
      this.db.prepare('INSERT INTO changes(kind,id,revision,action,document,evidence,created_at) VALUES(?,?,?,?,?,?,?)').run(kind,id,revision,action,JSON.stringify({base,overrides}),JSON.stringify(source),new Date().toISOString());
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
  changes(after=0,limit=100) {
    if(!Number.isSafeInteger(after)||after<0||!Number.isInteger(limit)||limit<1||limit>500)throw new Error('Invalid change cursor');
    return this.db.prepare('SELECT * FROM changes WHERE sequence>? ORDER BY sequence LIMIT ?').all(after,limit).map(row=>({...row,document:JSON.parse(row.document),evidence:JSON.parse(row.evidence)}));
  }
}
