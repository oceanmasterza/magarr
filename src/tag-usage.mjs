// Where each tag is used, for Settings → Tags. A tag that a setting still refers to cannot be deleted:
// the setting would be left pointing at nothing and would quietly stop matching anything.
const readers={
 delayProfiles:stores=>stores.delayProfiles?.settings().items,
 connections:stores=>stores.connect?.status().items,
 downloadClients:stores=>stores.downloadClients?.status().items,
 indexers:stores=>stores.sourcePolicy?.settings().items
};
function references(stores){
 const counts=new Map();
 for(const [kind,read] of Object.entries(readers)){
  let items;try{items=read(stores);}catch{items=null;}
  for(const item of Array.isArray(items)?items:[])for(const id of new Set(Array.isArray(item?.tagIds)?item.tagIds:[])){const row=counts.get(id)||{};row[kind]=(row[kind]||0)+1;counts.set(id,row);}
 }
 return counts;
}
export function tagUsage(tags,stores={}){
 const counts=references(stores);
 return tags.get().items.map(tag=>{const used=counts.get(tag.id)||{},row={id:tag.id,label:tag.label,publications:tag.publicationIds.length,delayProfiles:used.delayProfiles||0,connections:used.connections||0,downloadClients:used.downloadClients||0,indexers:used.indexers||0};return {...row,inUse:row.publications+row.delayProfiles+row.connections+row.downloadClients+row.indexers>0};});
}
// Refuses a save that drops a tag a delay profile, connection, download client or indexer still uses.
export function refuseRemovingUsedTags(tags,stores,input){
 if(!input||typeof input!=='object'||!Array.isArray(input.items))return;
 const kept=new Set(input.items.map(item=>item?.id)),counts=references(stores);
 if(tags.get().items.some(tag=>!kept.has(tag.id)&&counts.has(tag.id)))throw Object.assign(Error('Tag is in use'),{status:409,code:'tag_in_use'});
}
