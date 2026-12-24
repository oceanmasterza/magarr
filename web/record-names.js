// The name people know a catalogue record by. Nothing here returns an internal id.
const actions={import:'Added',refresh:'Updated from its source',override:'Edited'};
const kinds={publication:'magazine',edition:'edition',issue:'issue'};
const providers={pocketmags:'Pocketmags','local-user':'Entered here','internet-archive':'Internet Archive',magarr:'Magarr title database'};
const byId=list=>new Map((list?.items||list||[]).map(record=>[record.id,record.document]));
export function catalogueIndex({publications,editions,issues}={}){return {publication:byId(publications),edition:byId(editions),issue:byId(issues)};}
// A change keeps the record as {base, overrides}; a list gives the document itself.
const merged=document=>document&&typeof document==='object'&&document.base&&typeof document.base==='object'?{...document.base,...(document.overrides||{})}:document;
export function recordName(kind,id,document,index){
 const doc=merged(document)||index?.[kind]?.get(id)||{};
 if(kind==='publication')return doc.title||'Magazine no longer in the library';
 if(kind==='edition'){const publication=index?.publication.get(doc.publicationId);return [publication?.title,doc.label].filter(Boolean).join(' · ')||'Edition no longer in the library';}
 if(kind==='issue'){const edition=index?.edition.get(doc.editionId),publication=index?.publication.get(edition?.publicationId);return [publication?.title,doc.coverLabel||doc.title||doc.coverDate].filter(Boolean).join(' · ')||'Issue no longer in the library';}
 return doc.title||doc.name||doc.label||'Record';
}
export function changeTitle(change,index){return (actions[change.action]||'Changed')+' '+(kinds[change.kind]||'record')+' · '+recordName(change.kind,change.id,change.document,index);}
// A source by its name; a source that only has an internal id is called by what it is.
export function sourceName(provider){
 if(typeof provider!=='string'||!provider.trim())return 'Not recorded';
 const known=providers[provider.toLowerCase()];if(known)return known;
 return /^[a-z]+-[0-9a-f]{8,}$/i.test(provider)||/^[0-9a-f-]{16,}$/i.test(provider)?'Magazine source':provider;
}
