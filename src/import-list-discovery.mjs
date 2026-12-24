import {createHash} from 'node:crypto';
const fail=(status,code)=>Object.assign(Error(code),{status,code});
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const listDefaultFields=['profileId','rootFolderId','monitorMode','protocol','searchOnAdd','enableMetadataRefresh'];
export function validateListDefaults(item){
 const supplied=listDefaultFields.filter(k=>item[k]!==undefined);if(!supplied.length)return;
 if(supplied.length!==listDefaultFields.length||typeof item.profileId!=='string'||!/^[a-z0-9][a-z0-9-]{0,63}$/.test(item.profileId)||typeof item.rootFolderId!=='string'||!(/^(configured-library|root-[a-zA-Z0-9_-]{1,80})$/).test(item.rootFolderId)||!['latest','all','missing','future','none'].includes(item.monitorMode)||!['auto','torrent','usenet'].includes(item.protocol)||typeof item.searchOnAdd!=='boolean'||typeof item.enableMetadataRefresh!=='boolean')throw fail(400,'invalid_list_add_defaults');
}
export class ImportListDiscovery{
 constructor({drafts,workflow,profiles,rootFolders,clock=Date.now}){Object.assign(this,{drafts,workflow,profiles,rootFolders,clock});}
 defaults(item){validateListDefaults(item);if(item.profileId===undefined)throw fail(400,'list_add_defaults_required');if(!this.profiles.list().some(p=>p.document.id===item.profileId)||!this.rootFolders.list().some(r=>r.id===item.rootFolderId))throw fail(409,'list_add_defaults_unavailable');return Object.fromEntries(listDefaultFields.map(k=>[k,item[k]]));}
 key(list,entry){return 'list-'+digest([list.id,entry.candidateId]).slice(0,48);}
 async prepare(list,document){
  this.defaults(list);
  if(!document||document.schemaVersion!==1||document.format!=='magarr-title-list'||Object.keys(document).some(k=>!['schemaVersion','format','items'].includes(k))||!Array.isArray(document.items)||document.items.length>10)throw fail(400,'invalid_title_list');
  const seen=new Set();for(const entry of document.items){if(!entry||Object.keys(entry).some(k=>!['id','query','candidateId','editionOptionId'].includes(k))||typeof entry.id!=='string'||!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/.test(entry.id)||typeof entry.query!=='string'||entry.query.trim().length<2||entry.query.length>100||typeof entry.candidateId!=='string'||!entry.candidateId||entry.candidateId.length>150||entry.editionOptionId!==undefined&&(typeof entry.editionOptionId!=='string'||entry.editionOptionId.length>100)||seen.has(entry.id)||seen.has('candidate:'+entry.candidateId))throw fail(400,'invalid_title_list_entry');seen.add(entry.id);seen.add('candidate:'+entry.candidateId);}
  const rows=[];for(const entry of document.items){if(list.exclusions.includes('title:'+entry.id))continue;const operationId=this.key(list,entry),operation=this.workflow.operations.get(operationId);
   if(operation){rows.push({id:entry.id,title:operation.plan.publication.title,state:operation.done?'existing':'resume',operationId,editionOptions:[],input:operation.input});continue;}
   try{const draft=await this.drafts.prepare({query:entry.query,candidateId:entry.candidateId},{wait:true});if(draft.alreadyAdded){rows.push({id:entry.id,title:draft.title,state:'existing',editionOptions:[]});continue;}
    // Keep a private immutable preview snapshot for restart recovery, not an extended expiry.
    const option=entry.editionOptionId?draft.editionOptions.find(e=>e.id===entry.editionOptionId):draft.editionOptions.length===1?draft.editionOptions[0]:null;
    this.drafts.drafts.delete(draft.draftId);draft.draftId=operationId;
    rows.push({id:entry.id,title:draft.title,state:option?'ready':'needs-edition',operationId,editionOptions:draft.editionOptions.map(({id,label})=>({id,label})),editionOptionId:option?.id||null,issueCount:draft.issueCount,coverage:draft.coverage,draft});
   }catch{rows.push({id:entry.id,title:entry.query,state:'failed',editionOptions:[]});}
  }
  const prepared={kind:'titles',rows,createdAt:this.clock(),defaults:this.defaults(list)};prepared.previewDigest=digest(prepared);return prepared;
 }
 publicPreview(prepared){return {kind:'titles',previewDigest:prepared.previewDigest,items:prepared.rows.map(({draft,input,operationId,...row})=>row),additions:prepared.rows.filter(r=>['ready','needs-edition','resume'].includes(r.state)).map(r=>({kind:'publication',id:r.id})),conflicts:[],unchanged:prepared.rows.filter(r=>r.state==='existing').map(r=>({kind:'publication',id:r.id}))};}
 async apply(list,prepared,{previewDigest,confirmed,selectedItems,automatic=false,shouldContinue=()=>true}={}){
  if(confirmed!==true||previewDigest!==prepared?.previewDigest)throw fail(409,'import_list_preview_changed');
  const defaults=this.defaults(list);if(digest(defaults)!==digest(prepared.defaults))throw fail(409,'import_list_defaults_changed');
  const selections=selectedItems??prepared.rows.filter(r=>['ready','resume'].includes(r.state)).map(r=>({id:r.id,editionOptionId:r.editionOptionId}));
  if(!Array.isArray(selections)||selections.length>10||new Set(selections.map(r=>r?.id)).size!==selections.length||selections.some(r=>!r||Object.keys(r).some(k=>!['id','editionOptionId'].includes(k))||!prepared.rows.some(row=>row.id===r.id)))throw fail(400,'invalid_title_list_selection');
  const results=[];
  for(const selected of selections){if(!shouldContinue())break;const row=prepared.rows.find(r=>r.id===selected.id);if(row.state==='existing'){results.push({id:row.id,state:'existing'});continue;}if(row.state==='failed'||automatic&&row.state==='needs-edition')continue;
   try{const operation=this.workflow.operations.get(row.operationId);if(operation?.done){results.push({id:row.id,state:'existing',publicationId:operation.result?.publicationId});continue;}let input;
    if(operation)input=operation.input;
    else{const editionOptionId=selected.editionOptionId||row.editionOptionId;if(!row.draft?.editionOptions.some(e=>e.id===editionOptionId))throw fail(400,'list_edition_selection_required');if(row.draft.expiresAt<=this.clock())throw fail(409,'list_draft_expired_refresh_required');this.drafts.drafts.set(row.operationId,structuredClone(row.draft));input={draftId:row.operationId,editionOptionId,...defaults,confirmed:true};}
    const result=await this.workflow.add(input);results.push({id:row.id,state:'added',publicationId:result.publicationId,editionId:result.editionId});
   }catch(error){results.push({id:row.id,state:'failed',error:['list_edition_selection_required','list_draft_expired_refresh_required','add_recovery_suspended'].includes(error.code)?error.code:'list_add_needs_attention'});}
  }
  return {kind:'titles',imported:results.filter(r=>r.state==='added').length,items:results,requiresVerification:false};
 }
}
