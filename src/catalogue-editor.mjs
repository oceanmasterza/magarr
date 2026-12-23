import {validIssn} from './magazine-identity.mjs';
function reviewedIssn(value){
 if(!value)return {};
 const issn=String(value).trim().toUpperCase();
 if(!validIssn(issn)||issn==='0000-0000')throw fail('Invalid ISSN');
 return {issn};
}
import {randomUUID} from 'node:crypto';
const fail=message=>Object.assign(Error(message),{status:400,code:message});
function text(value,label,max=200){if(typeof value!=='string'||!value.trim()||value.trim().length>max)throw fail('Invalid '+label);return value.trim();}
export function addPublication(metadata,input){
 const title=text(input.title,'publication title'),label=text(input.label,'edition label'),language=text(input.language,'language',20).toLowerCase();
 if(!/^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/.test(language))throw fail('Invalid language code');
 const normalize=s=>s.normalize('NFKC').trim().toLowerCase();
 if(metadata.list('publication').some(p=>normalize(p.document.title)===normalize(title)))throw Object.assign(Error('Publication already exists'),{status:409,code:'Publication already exists'});
 let evidence='Created through Add New';if(input.source){const source=text(input.source,'source URL',2000);let url;try{url=new URL(source);}catch{throw fail('Invalid source URL');}if(url.protocol!=='https:'||url.username||url.password)throw fail('Invalid source URL');evidence='User reviewed magazine discovery source: '+url.href;}
 const publicationId='publication-'+randomUUID(),editionId='edition-'+randomUUID();
 const aliases=input.aliases??[];if(!Array.isArray(aliases)||aliases.length>30||aliases.some(a=>typeof a!=='string'||!a.trim()||a.length>200))throw fail('Invalid aliases');
 metadata.insertBatch([{kind:'publication',id:publicationId,document:{title,aliases:aliases.map(a=>a.trim()),publisher:input.publisher?text(input.publisher,'publisher'):null,status:'local-created'}},{kind:'edition',id:editionId,document:{publicationId,label,language,...reviewedIssn(input.issn),market:input.market?text(input.market,'market',20):null,status:'local-created'}}],{provider:'local-user',record:evidence,retrievedAt:new Date().toISOString()});
 return {publicationId,editionId};
}
export function addIssue(metadata,input){
 const editionId=text(input.editionId,'edition identity'),coverLabel=text(input.coverLabel,'cover label'),number=input.number?text(input.number,'issue number',50):null;
 if(!metadata.get('edition',editionId))throw fail('Unknown edition');
 if(input.verified!==undefined&&typeof input.verified!=='boolean')throw fail('Invalid verification');
 const note=text(input.evidence,'evidence note',1000);if(input.verified&&note.length<10)throw fail('Describe the evidence used to verify this issue');
 const document={editionId,coverLabel,number,coverDate:input.coverDate||null,datePrecision:input.datePrecision||'unknown',kind:input.kind||'regular',status:input.verified?'user-verified':'local-unverified'};
 if(metadata.list('issue').some(i=>i.document.editionId===editionId&&(number&&i.document.number===number||i.document.coverLabel.toLowerCase()===coverLabel.toLowerCase())))throw Object.assign(Error('Issue already exists'),{status:409,code:'Issue already exists'});
 const id='issue-'+randomUUID();metadata.insertBatch([{kind:'issue',id,document}],{provider:'local-user',record:note,retrievedAt:new Date().toISOString()});return metadata.get('issue',id);
}
export function addEdition(metadata,input){
 const publicationId=text(input.publicationId,'publication identity'),label=text(input.label,'edition label'),language=text(input.language,'language',20).toLowerCase();
 if(!metadata.get('publication',publicationId))throw fail('Unknown publication');
 if(!/^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/.test(language))throw fail('Invalid language code');
 const market=input.market?text(input.market,'market',20):null;
 if(metadata.list('edition').some(e=>e.document.publicationId===publicationId&&e.document.label.toLowerCase()===label.toLowerCase()))throw Object.assign(Error('Edition already exists'),{status:409,code:'Edition already exists'});
 const id='edition-'+randomUUID();metadata.insertBatch([{kind:'edition',id,document:{publicationId,label,language,...reviewedIssn(input.issn),market,status:'local-created'}}],{provider:'local-user',record:'Created through publication details',retrievedAt:new Date().toISOString()});return metadata.get('edition',id);
}
