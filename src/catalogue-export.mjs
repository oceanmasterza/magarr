const fields={publication:['title','aliases','publisher','summary','status'],edition:['publicationId','label','language','market','issn','issnL','status'],issue:['editionId','number','volume','coverDate','coverLabel','datePrecision','releaseDate','releaseDateStatus','summary','kind','status']};
const project=(kind,record)=>({id:record.id,document:Object.fromEntries(fields[kind].filter(key=>Object.hasOwn(record.document,key)).map(key=>[key,structuredClone(record.document[key])]))});
export function exportCatalogue(metadata,{issueIds}){
 if(!Array.isArray(issueIds)||!issueIds.length||issueIds.length>1000||issueIds.some(id=>typeof id!=='string'||!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(id)))throw new Error('Invalid export issue selection');
 const issues=[...new Set(issueIds)].sort().map(id=>metadata.get('issue',id));if(issues.some(i=>!i))throw new Error('Invalid export: issue missing');
 const editions=[...new Set(issues.map(i=>i.document.editionId))].sort().map(id=>metadata.get('edition',id));if(editions.some(e=>!e))throw new Error('Invalid export: edition missing');
 const publications=[...new Set(editions.map(e=>e.document.publicationId))].sort().map(id=>metadata.get('publication',id));if(publications.some(p=>!p))throw new Error('Invalid export: publication missing');
 return {schemaVersion:1,format:'magarr-catalogue',purpose:'local-transfer',redistributionApproved:false,publications:publications.map(r=>project('publication',r)),editions:editions.map(r=>project('edition',r)),issues:issues.map(r=>project('issue',r))};
}
