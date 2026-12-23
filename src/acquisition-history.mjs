import {createHash} from 'node:crypto';
import {eventSnapshot} from './event-snapshot.mjs';
import {childRecords} from './metadata-store.mjs';
export const acquisitionEventTypes=['grab','download','import','review','retry','failure','cancel','other'];
export function acquisitionEventType(event){
 const value=String(event).toLowerCase();
 if(/cancel/.test(value))return 'cancel';
 if(/attempt \d+:|failed|failure|outcome uncertain|transfer stopped/.test(value))return 'failure';
 if(/retry|retried|resume|reconcil/.test(value))return 'retry';
 if(/identity inspection|confirmation required|requires review/.test(value))return 'review';
 if(/import|sha-256 verified/.test(value))return 'import';
 if(/submission|release prepared/.test(value))return 'grab';
 if(/download|transfer|receiving|torrent present/.test(value))return 'download';
 return 'other';
}
const invalid=()=>Object.assign(Error('Invalid history query'),{status:400,code:'invalid_history_query'});
// A damaged job says nothing about itself; its events stay in the history.
const readable=text=>{try{return JSON.parse(text||'{}');}catch{return {};}};
export class AcquisitionHistory{
 constructor({jobs,metadata}){Object.assign(this,{jobs,metadata});jobs.db.function('magarr_event_type',{deterministic:true},acquisitionEventType);}
 list({eventType='all',publicationId='',cursor=null,pageSize=50}={}){
  if(!['all',...acquisitionEventTypes].includes(eventType)||typeof publicationId!=='string'||publicationId.length>128||!Number.isInteger(pageSize)||pageSize<1||pageSize>100)throw invalid();
  const publications=this.metadata.list('publication').map(p=>({id:p.id,title:p.document.title}));
  if(publicationId&&!publications.some(p=>p.id===publicationId))throw invalid();
  const signature=createHash('sha256').update(JSON.stringify([eventType,publicationId,pageSize])).digest('hex');
  let position={snapshot:this.jobs.db.prepare('SELECT COALESCE(MAX(id),0) AS id FROM events').get().id,at:null,id:null};
  if(cursor){try{if(typeof cursor!=='string'||cursor.length>1024)throw invalid();position=JSON.parse(Buffer.from(cursor,'base64url').toString());if(position.signature!==signature||!Number.isSafeInteger(position.snapshot)||position.snapshot<0||!Number.isSafeInteger(position.id)||position.id<1||position.id>position.snapshot||typeof position.at!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(position.at))throw invalid();}catch{throw invalid();}}
  const titles=new Map(publications.map(p=>[p.id,p.title])),publicationOf=issueId=>{const issue=issueId&&this.metadata.get('issue',issueId),edition=issue&&this.metadata.get('edition',issue.document.editionId);return edition?.document.publicationId||null;};
  const issueIds=publicationId?childRecords(this.metadata,'issue',childRecords(this.metadata,'edition',[publicationId]).map(e=>e.id)).map(i=>i.id):[];
  const rows=this.jobs.db.prepare(`SELECT e.id,e.job_id,e.at,e.event,s.document AS snapshot_document,j.document AS current_document FROM events e LEFT JOIN jobs j ON j.id=e.job_id LEFT JOIN event_snapshots s ON s.event_id=e.id WHERE e.id<=? AND (?='all' OR magarr_event_type(e.event)=?) AND (?='' OR CASE WHEN json_valid(COALESCE(s.document,j.document)) THEN json_extract(COALESCE(s.document,j.document),'$.issueId') END IN (SELECT value FROM json_each(?))) AND (? IS NULL OR e.at<? OR (e.at=? AND e.id<?)) ORDER BY e.at DESC,e.id DESC LIMIT ?`).all(position.snapshot,eventType,eventType,publicationId,JSON.stringify(issueIds),position.at,position.at,position.at,position.id,pageSize+1);
  const more=rows.length>pageSize,items=rows.slice(0,pageSize).map(row=>{const context=row.snapshot_document?readable(row.snapshot_document):eventSnapshot(readable(row.current_document)),pubId=publicationOf(context.issueId);return {id:row.id,jobId:row.job_id,at:row.at,event:row.event,eventType:acquisitionEventType(row.event),title:context.title||context.issueId||'Magazine job',protocol:context.protocol,issueId:context.issueId,publicationId:pubId,publicationTitle:titles.get(pubId)||null,contextKind:row.snapshot_document?'event-snapshot':'current-job-legacy',quality:{profile:context.profileName,format:context.format,size:context.size,pages:context.pages},source:{indexerId:context.indexerId,provider:context.provider},client:context.client};}),last=items.at(-1);
  return {items,nextCursor:more?Buffer.from(JSON.stringify({snapshot:position.snapshot,at:last.at,id:last.id,signature})).toString('base64url'):null,snapshot:position.snapshot,eventTypes:acquisitionEventTypes,publications,typeNotice:'Event categories are inferred from historical messages. Original event messages are preserved.'};
 }
}
