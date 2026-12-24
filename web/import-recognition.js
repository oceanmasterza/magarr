const norm=s=>String(s??'').normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/&/g,' and ').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const titleKey=s=>norm(s).replace(/ magazine$/,'').split(' ').filter(t=>!['the','a','an','and'].includes(t)).join(' ');
const pad=value=>String(value).padStart(2,'0');
const fold=value=>String(value).normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase();
// Month names as they are printed on covers and typed into file names, in the languages magazines are most often filed in.
const monthNumbers=new Map();
for(const [number,names] of [
 [1,'january jan janvier januar janner jaenner enero gennaio janeiro januari январь января'],
 [2,'february feb fevrier februar febrero febbraio fevereiro februari февраль февраля'],
 [3,'march mar mars marz maerz marzo marco maart март марта'],
 [4,'april apr avril abril aprile апрель апреля'],
 [5,'may mai mayo maggio maio mei май мая'],
 [6,'june jun juin juni junio giugno junho июнь июня'],
 [7,'july jul juillet juli julio luglio julho июль июля'],
 [8,'august aug aout agosto augustus август августа'],
 [9,'september sep sept septembre septiembre setiembre settembre setembro сентябрь сентября'],
 [10,'october oct octobre oktober octubre ottobre outubro октябрь октября'],
 [11,'november nov novembre noviembre novembro ноябрь ноября'],
 [12,'december dec decembre dezember diciembre dicembre dezembro декабрь декабря']
])for(const name of names.split(' '))monthNumbers.set(fold(name),number);
const monthOf=token=>monthNumbers.get(fold(token).replace(/[.,]+$/,''))||0;
const yearToken=/^(?:19\d\d|20[0-3]\d)$/;
const yearLed=/^(?:19\d\d|20[0-3]\d)(?:[-\/]\d{1,4}){0,2}$/;
const numericDate=/^\d{1,2}[-\/]\d{1,2}[-\/](?:19\d\d|20[0-3]\d)$/;
const numberWord=/^(?:issue|iss|no|nr|number|num|numero|prog|heft|ausgabe)$/;
const volumeWord=/^(?:vol|volume|jahrgang|annee|anno)$/;
const seasonWord=/^(?:spring|summer|autumn|fall|winter|christmas|xmas|holiday)$/;
const plain=token=>fold(token).replace(/^[#(\[]+|[.,;:)\]]+$/g,'');
const dayOf=token=>{const match=/^(\d{1,2})(?:st|nd|rd|th)?[.,]?$/i.exec(token);return match&&Number(match[1])>=1&&Number(match[1])<=31?Number(match[1]):0;};
const validDay=(year,month,day)=>{const value=year+'-'+pad(month)+'-'+pad(day),date=new Date(value+'T00:00:00Z');return !Number.isNaN(+date)&&date.toISOString().startsWith(value)?value:'';};
// Where the issue details begin: the first word after the title that starts a date, a season or an issue number.
function detailStart(tokens){
 const words=tokens.map(plain),year=index=>yearToken.test(words[index]||''),dateAt=index=>year(index)||yearLed.test(words[index]||'')||numericDate.test(words[index]||'');
 const monthDate=index=>{if(!monthOf(words[index]))return false;for(let ahead=index+1;ahead<=index+4&&ahead<words.length;ahead++){if(dateAt(ahead))return true;if(!monthOf(words[ahead])&&!/^\d{1,2}(?:st|nd|rd|th)?(?:[-–&+\/]\d{1,2})?$|^[-–&+\/]$|^and$/.test(words[ahead]))return false;}return false;};
 const starts=index=>dateAt(index)||monthDate(index)||dayOf(tokens[index])&&monthDate(index+1)||seasonWord.test(words[index])&&year(index+1)||words[index]==='new'&&words[index+1]==='year'&&year(index+2);
 for(let index=1;index<tokens.length;index++){
  const word=words[index],next=words[index+1]||'';
  if((numberWord.test(word)||volumeWord.test(word))&&/^#?\d/.test(next))return index;
  if(/^(?:#|n°|nº)\d+$/.test(fold(tokens[index]))||/^(?:issue|no|nr|prog)\d+$/.test(word))return index;
  if(starts(index))return index;
  // A bare number just before the date is the issue number, or the month before a year.
  if(/^\d{1,4}$/.test(word)&&!year(index)&&index+1<tokens.length&&(starts(index+1)||/^\d{1,2}$/.test(next)&&year(index+2)))return index;
 }
 return -1;
}
// The date a label states. A range of months or days is reported as a range and never shortened to one date.
function labelDate(label){
 const tokens=label.replace(/[,;]/g,' ').replace(/(\d)(?:st|nd|rd|th)\b/gi,'$1').replace(/(\p{L})\s*[-–—\/]\s*(?=\p{L})/gu,'$1 ').split(/\s+/).filter(Boolean),none={coverDate:'',datePrecision:'unknown'};
 // "Winter 2026-27" and "2026/27" name the first year.
 const words=tokens.map(plain).map(word=>{const span=/^((?:19\d\d|20[0-3]\d))[-\/](\d{2}|\d{4})$/.exec(word);return span&&!(Number(span[2])>=1&&Number(span[2])<=12)?span[1]:word;});
 const yearAt=words.findIndex(word=>yearToken.test(word));
 let match;
 for(const word of words){
  if((match=/^((?:19\d\d|20[0-3]\d))-(\d{2})-(\d{2})$/.exec(word))){const value=validDay(match[1],Number(match[2]),Number(match[3]));return value?{coverDate:value,datePrecision:'day'}:none;}
  if((match=/^((?:19\d\d|20[0-3]\d))[-\/](0[1-9]|1[0-2])$/.exec(word)))return {coverDate:match[1]+'-'+match[2],datePrecision:'month'};
  if((match=/^(\d{1,2})[-\/](\d{1,2})[-\/]((?:19\d\d|20[0-3]\d))$/.exec(word))){const first=Number(match[1]),second=Number(match[2]);
   // 20-11-2026 can only be day then month; 10-11-2026 could be either, so only the year is taken.
   const value=first>12&&second<=12?validDay(match[3],second,first):second>12&&first<=12?validDay(match[3],first,second):first===second?validDay(match[3],first,second):'';
   return value?{coverDate:value,datePrecision:'day'}:first<=31&&second<=31?{coverDate:match[3],datePrecision:'year'}:none;}
 }
 const monthsAt=words.map((word,index)=>monthOf(word)?index:-1).filter(index=>index>=0);
 if(monthsAt.length&&yearAt>=0){
  const year=words[yearAt],first=monthsAt[0],month=monthOf(words[first]);
  if(monthsAt.length>=2&&monthsAt[1]-first<=2&&monthOf(words[monthsAt[1]])!==month){const other=monthOf(words[monthsAt[1]]);return {...none,dateRange:{start:year+'-'+pad(month),end:(other<month?Number(year)+1:year)+'-'+pad(other),precision:'month'}};}
  const before=first>0?words[first-1]:'',after=words[first+1]||'';
  const days=text=>/^\d{1,2}(?:[-–&+\/]\d{1,2})?$/.test(text)?text.split(/[-–&+\/]/).map(Number):null;
  let listed=days(after)&&first+1!==yearAt?days(after):days(before)&&first-1!==yearAt?days(before):null;
  if(listed&&listed.length===1&&days(after)&&['&','-','–','+','and'].includes(words[first+2])&&days(words[first+3]||''))listed=[listed[0],...days(words[first+3])];
  if(listed&&listed.length===1&&days(after)&&days(words[first+2]||'')&&first+2!==yearAt)listed=[listed[0],...days(words[first+2])];
  // "2026 11 November": the number between the year and the month name repeats the month.
  if(yearAt===first-2&&Number(before)===month)listed=null;
  if(listed){
   if(listed.length>1){const start=validDay(year,month,listed[0]),end=validDay(year,month,listed[1]);return start&&end?{...none,dateRange:{start,end,precision:'day'}}:none;}
   const value=validDay(year,month,listed[0]);return value?{coverDate:value,datePrecision:'day'}:none;
  }
  return {coverDate:year+'-'+pad(month),datePrecision:'month'};
 }
 if(yearAt>=0){
  const year=words[yearAt],after=words[yearAt+1]||'',later=words[yearAt+2]||'',before=yearAt>0?words[yearAt-1]:'',earlier=yearAt>1?words[yearAt-2]:'';
  if(/^(?:0[1-9]|1[0-2])$/.test(after)){if(/^\d{2}$/.test(later)){const value=validDay(year,Number(after),Number(later));if(value)return {coverDate:value,datePrecision:'day'};}return {coverDate:year+'-'+after,datePrecision:'month'};}
  if(/^\d{1,2}$/.test(before)&&/^\d{1,2}$/.test(earlier)){const first=Number(earlier),second=Number(before),value=first>12&&second<=12?validDay(year,second,first):second>12&&first<=12?validDay(year,first,second):'';return value?{coverDate:value,datePrecision:'day'}:{coverDate:year,datePrecision:'year'};}
  if(/^(?:0[1-9]|1[0-2])$/.test(before))return {coverDate:year+'-'+before,datePrecision:'month'};
  return {coverDate:year,datePrecision:'year'};
 }
 return none;
}
function labelNumber(label,bare){
 const text=fold(label);
 const marked=/(?:^|[\s(])(?:issue|iss|no|nr|number|num|numero|prog|heft|ausgabe)[\s.:#]*(\d{1,6})\b/.exec(text)||/(?:^|\s)(?:#|n°|nº)\s*(\d{1,6})\b/.exec(text);
 return marked?marked[1]:bare||'';
}
// What a file name says about its magazine, issue and date. Nothing here is verified; the user checks it before importing.
export function parseImportFilename(name){
 let stem=String(name).split(/[\\/]/).pop();
 while(/\.(pdf|epub|cbz|cbr)$/i.test(stem))stem=stem.replace(/\.(pdf|epub|cbz|cbr)$/i,'');
 stem=stem.replace(/^\d+\s+-\s+/,'').replace(/((?:19|20)\d\d)\s*年\s*(\d{1,2})\s*月(?:\s*(\d{1,2})\s*日)?\s*号?/g,(all,year,month,day)=>' '+year+'-'+pad(month)+(day?'-'+pad(day):'')+' ');
 stem=stem.replace(/\s*\((?:[1-9]|copy)\)\s*$/i,'').replace(/[._]+/g,' ').replace(/[\[\](){}]/g,' ').replace(/\s+-\s+copy(?:\s+\d+)?\s*$/i,'').replace(/\s+(?:hybrid|true\s?pdf|retail|ebook|scan|ocr|hq)\b.*$/i,'').replace(/\s+/g,' ').trim();
 if(!/\s/.test(stem)&&/-/.test(stem))stem=stem.replace(/-(?=\D)|(?<=\D)-/g,' ').trim();
 const glued=/^(\p{L}{3,})(\d{2,4})$/u.exec(stem);if(glued)stem=glued[1]+' #'+glued[2];
 let parts=stem.split(/\s+[-–—]\s+/).filter(Boolean);
 // "Autumn 2026 - Kinfolk": the date came first.
 if(parts.length===2&&detailStart(['x',...parts[0].split(' ')])===1&&detailStart(['x',...parts[1].split(' ')])<0)parts=[parts[1],parts[0]];
 let title=parts[0]||'',coverLabel=parts.slice(1).join(' - '),bare='';
 const tokens=title.split(' '),at=detailStart(tokens);
 if(at>0){
  let detail=tokens.slice(at);title=tokens.slice(0,at).join(' ');
  if(/^\d{1,4}$/.test(detail[0])&&!yearToken.test(detail[0])&&detail.length>1){const month=/^(?:0[1-9]|1[0-2])$/.test(detail[0])&&yearToken.test(plain(detail[1]))&&detail.length===2;if(!month&&!(/^\d{1,2}$/.test(detail[1])&&yearToken.test(plain(detail[2]||'')))&&!(monthOf(detail[1])&&dayOf(detail[0]))){bare=detail[0].replace(/^0+(?=\d)/,'');}}
  coverLabel=[detail.join(' '),coverLabel].filter(Boolean).join(' ');
 }
 title=title.replace(/[\s\-–—,]+$/,'').trim();
 const number=labelNumber(coverLabel,bare),dated=labelDate(bare?coverLabel.replace(/^\d{1,4}\s+/,''):coverLabel);
 return {title,coverLabel,coverDate:dated.coverDate,datePrecision:dated.datePrecision,number,verified:false,...(dated.dateRange?{dateRange:dated.dateRange}:{})};
}
function distance(a,b){let row=Array.from({length:b.length+1},(_,i)=>i);for(let i=1;i<=a.length;i++){const next=[i];for(let j=1;j<=b.length;j++)next[j]=Math.min(next[j-1]+1,row[j]+1,row[j-1]+(a[i-1]===b[j-1]?0:1));row=next;}return row[b.length];}
const editionWords=new Set(['uk','us','usa','au','australia','canada','india','ireland','nz','international','europe','asia','edition','special','digital']);
const withoutEdition=tokens=>{let end=tokens.length;while(end>1&&editionWords.has(tokens[end-1]))end--;return end<tokens.length?tokens.slice(0,end).join(' '):'';};
export function rankImportPublications(name,publications,{query}={}){
 const key=titleKey(query??parseImportFilename(name).title);if(!key)return [];
 return publications.map(publication=>{const doc=publication.document||publication;let score=0,reasons=[];
  for(const label of [doc.title,...(doc.aliases||[])]){const target=titleKey(label);if(!target)continue;let candidate=0,reason='';if(target===key){candidate=1;reason=label===doc.title?'Exact title':'Exact alias';}else{
   const numbers=s=>s.match(/\b\d+\b/g)?.join(',')||'';
   if(numbers(key)!==numbers(target))continue;
   const tokens=key.split(' '),other=target.split(' ');
   if(tokens.length===other.length&&[...tokens].sort().join(' ')===[...other].sort().join(' ')){candidate=0.99;reason='Same title words in a different order; review required';}
   // "PC Gamer UK" and "The Economist UK Edition" are filed under the magazine's own name.
   else if(withoutEdition(tokens)===target&&target){candidate=0.95;reason='Same title without the country or edition; review required';}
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
 for(const issue of issues){const d=issue.document,label=parsed.coverLabel&&norm(parsed.coverLabel)===norm(d.coverLabel),issueNumber=String(d.number??'').replace(/^0+(?=\d)/,''),number=parsed.number&&issueNumber===parsed.number,date=parsed.coverDate&&d.coverDate===parsed.coverDate&&d.datePrecision===parsed.datePrecision;
  if(!(label||number||date))continue;
  // A year in the file name agrees with any date in that year; only a different number or a different date is a conflict.
  if(parsed.number&&issueNumber&&issueNumber!==parsed.number||parsed.coverDate&&d.coverDate&&!d.coverDate.startsWith(parsed.coverDate)&&!parsed.coverDate.startsWith(d.coverDate)){base.conflicts.push('Filename identity conflicts with catalogue issue '+issue.id);continue;}
  matches.push(issue);
 }
 if(base.conflicts.length)return {...base,status:'conflict'};
 if(matches.length===1)return {...base,status:'matched',issueId:matches[0].id};
 if(matches.length>1)return {...base,status:'ambiguous',conflicts:['More than one catalogue issue matches.']};
 return {...base,status:'new-issue'};
}
