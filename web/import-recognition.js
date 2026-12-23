const norm=s=>String(s??'').normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/&/g,' and ').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const titleKey=s=>norm(s).replace(/ magazine$/,'').split(' ').filter(t=>!['the','a','an','and'].includes(t)).join(' ');
const months=['january','february','march','april','may','june','july','august','september','october','november','december'];
const monthPattern=months.join('|');
export function parseImportFilename(name){
 const stem=String(name).split(/[\\/]/).pop().replace(/\.(pdf|epub|cbz|cbr)$/i,'').replace(/^\d+\s+-\s+/,'').replace(/[._]+/g,' ').replace(/\s+(?:hybrid|truepdf|retail|ebook|scan|ocr)\b.*$/i,'').trim();
 const parts=stem.split(/\s+[-–—]\s+/);let title=parts[0],coverLabel=parts.slice(1).join(' - ');
 if(!coverLabel){const suffix=title.match(new RegExp('\\s+((?:'+monthPattern+'|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)\\b.*\\b(?:19|20)\\d{2})$','i'));if(suffix){coverLabel=suffix[1];title=title.slice(0,suffix.index);}}
 if(!coverLabel){const suffix=title.match(/\s+((?:19|20)\d{2}(?:[-/]\d{2,4})?|(?:issue|no\.?|number)\s*\d+)$/i);if(suffix){coverLabel=suffix[1];title=title.slice(0,suffix.index);}}
 const numberedTitle=title.match(/\s+((?:issue|no\.?|number)\s*\d+\b.*)$/i);if(numberedTitle){coverLabel=[numberedTitle[1],coverLabel].filter(Boolean).join(' ');title=title.slice(0,numberedTitle.index);}
 if(!coverLabel){const suffix=title.match(/\s+((?:issue|no\.?|number)\s*\d+\b.*)$/i)||title.match(new RegExp('\\s+((?:'+monthPattern+'|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)\\b.*\\b(?:19|20)\\d{2})$','i'));if(suffix){coverLabel=suffix[1];title=title.slice(0,suffix.index);}}
 const originalLabel=coverLabel;coverLabel=coverLabel.replace(/\b(jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)\b/gi,word=>months.find(month=>month.startsWith(word.toLowerCase().slice(0,3))));
 let coverDate='',datePrecision='unknown',number='';const numbered=coverLabel.match(/\b(?:issue|no\.?|number|#)\s*(\d+)\b/i);if(numbered)number=numbered[1];
 let match=coverLabel.match(/^(\d{4})-(\d{2})-(\d{2})$/);
 if(match){const date=new Date(coverLabel+'T00:00:00Z');if(!Number.isNaN(+date)&&date.toISOString().startsWith(coverLabel)){coverDate=coverLabel;datePrecision='day';}}
 else if((match=coverLabel.match(new RegExp('^(?:('+monthPattern+')\\s+(\\d{1,2}),?|(\\d{1,2})\\s+('+monthPattern+'))\\s+(\\d{4})$','i')))){
  const month=months.indexOf((match[1]||match[4]).toLowerCase())+1,day=Number(match[2]||match[3]),candidate=`${match[5]}-${String(month).padStart(2,'0')}-${String(day).padStart(2,'0')}`;const date=new Date(candidate+'T00:00:00Z');if(!Number.isNaN(+date)&&date.toISOString().startsWith(candidate)){coverDate=candidate;datePrecision='day';}
 }else if((match=coverLabel.match(new RegExp('^('+monthPattern+')\\s+(\\d{4})$','i')))){coverDate=match[2]+'-'+String(months.indexOf(match[1].toLowerCase())+1).padStart(2,'0');datePrecision='month';}
 else if(/^(19|20)\d{2}$/.test(coverLabel)){coverDate=coverLabel;datePrecision='year';}
 let dateRange=null;const range=coverLabel.match(new RegExp('^('+monthPattern+')[–—-]('+monthPattern+')\\s+(\\d{4})$','i'));if(range)dateRange={start:range[3]+'-'+String(months.indexOf(range[1].toLowerCase())+1).padStart(2,'0'),end:range[3]+'-'+String(months.indexOf(range[2].toLowerCase())+1).padStart(2,'0'),precision:'month'};
 if(!coverDate&&number){const year=coverLabel.match(/\b((?:19|20)\d{2})\b/);if(year){coverDate=year[1];datePrecision='year';}}
 return {title,coverLabel:originalLabel,coverDate,datePrecision,number,verified:false,...(dateRange?{dateRange}:{})};
}
function distance(a,b){let row=Array.from({length:b.length+1},(_,i)=>i);for(let i=1;i<=a.length;i++){const next=[i];for(let j=1;j<=b.length;j++)next[j]=Math.min(next[j-1]+1,row[j]+1,row[j-1]+(a[i-1]===b[j-1]?0:1));row=next;}return row[b.length];}
export function rankImportPublications(name,publications,{query}={}){
 const key=titleKey(query??parseImportFilename(name).title);if(!key)return [];
 return publications.map(publication=>{const doc=publication.document||publication;let score=0,reasons=[];
  for(const label of [doc.title,...(doc.aliases||[])]){const target=titleKey(label);if(!target)continue;let candidate=0,reason='';if(target===key){candidate=1;reason=label===doc.title?'Exact title':'Exact alias';}else{
   const numbers=s=>s.match(/\b\d+\b/g)?.join(',')||'';
   if(numbers(key)!==numbers(target))continue;
   const tokens=key.split(' '),other=target.split(' ');
   if(tokens.length===other.length&&[...tokens].sort().join(' ')===[...other].sort().join(' ')){candidate=0.99;reason='Same title words in a different order; review required';}
   else if(query!==undefined&&tokens.every(token=>other.includes(token))&&tokens.some(token=>token.length>=4)){candidate=0.8;reason='Title contains search words; review required';}
   const edits=distance(key,target),limit=key.length>=12?2:1;
   if(key.length>=5&&edits<=limit&&1-edits/Math.max(key.length,target.length)>candidate){candidate=1-edits/Math.max(key.length,target.length);reason='Similar spelling; review required';}
  }if(candidate>score){score=candidate;reasons=[reason];}}
  return {id:publication.id,publication,score,reasons};}).filter(c=>c.score>=0.75).sort((a,b)=>b.score-a.score||a.id.localeCompare(b.id));
}
export function recognizeImport(name,catalogue){
 const parsed=parseImportFilename(name),candidates=rankImportPublications(name,catalogue.publications||[]),base={parsed,candidates,publicationId:null,issueId:null,conflicts:[],draft:{...parsed}};
 if(!candidates.length)return {...base,status:'new-publication'};
 if(candidates[0].score!==1||candidates[1]?.score===1)return {...base,status:'ambiguous'};
 base.publicationId=candidates[0].id;
 const editions=(catalogue.editions||[]).filter(e=>e.document.publicationId===base.publicationId);
 if(editions.length!==1)return {...base,status:'ambiguous',conflicts:['Choose the edition and language.']};
 const editionId=editions[0].id;base.draft.editionId=editionId;
 const issues=(catalogue.issues||[]).filter(i=>i.document.editionId===editionId),matches=[];
 for(const issue of issues){const d=issue.document,label=parsed.coverLabel&&norm(parsed.coverLabel)===norm(d.coverLabel),number=parsed.number&&String(d.number)===parsed.number,date=parsed.coverDate&&d.coverDate===parsed.coverDate&&d.datePrecision===parsed.datePrecision;
  if(!(label||number||date))continue;
  if(parsed.number&&d.number&&String(d.number)!==parsed.number||parsed.coverDate&&d.coverDate&&d.coverDate!==parsed.coverDate){base.conflicts.push('Filename identity conflicts with catalogue issue '+issue.id);continue;}
  matches.push(issue);
 }
 if(base.conflicts.length)return {...base,status:'conflict'};
 if(matches.length===1)return {...base,status:'matched',issueId:matches[0].id};
 if(matches.length>1)return {...base,status:'ambiguous',conflicts:['More than one catalogue issue matches.']};
 return {...base,status:'new-issue'};
}
