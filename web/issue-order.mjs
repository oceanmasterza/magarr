// Order, release state and date text of magazine issues. Used by the pages and by the server's Wanted list.
const validDate=/^\d{4}(?:-(?:0[1-9]|1[0-2])(?:-(?:0[1-9]|[12]\d|3[01]))?)?$/;
const details=issue=>issue?.document||issue||{};
function knownDate(value){return typeof value==='string'&&validDate.test(value)?value:'';}
// The cover period as text that sorts: a year or a month sorts before the days inside it.
export function issueDateKey(issue){
 const date=knownDate(details(issue).coverDate)||knownDate(details(issue).releaseDate);
 return date?(date+'-00-00').slice(0,10):'';
}
const numberOf=issue=>{const value=String(details(issue).number??'').match(/\d+/);return value?Number(value[0]):null;};
// Newest cover date first. Issues without a date follow, highest issue number first; the rest keep the order given.
// By date alone, for a list across magazines, whose issue numbers do not compare.
export function compareDateNewestFirst(a,b){
 const left=issueDateKey(a),right=issueDateKey(b);
 if(left===right)return 0;if(!left)return 1;if(!right)return -1;return left<right?1:-1;
}
export function compareNewestFirst(a,b){
 const dated=compareDateNewestFirst(a,b);
 if(dated)return dated;
 const first=numberOf(a),second=numberOf(b);
 if(first!==second){if(first===null)return 1;if(second===null)return -1;return second-first;}
 return 0;
}
// Each issue's date and number are worked out once, so a list of every issue sorts quickly.
export function sortNewestFirst(issues){
 return issues.map(issue=>({issue,date:issueDateKey(issue),number:numberOf(issue)})).sort((a,b)=>{
  if(a.date!==b.date){if(!a.date)return 1;if(!b.date)return -1;return a.date<b.date?1:-1;}
  if(a.number!==b.number){if(a.number===null)return 1;if(b.number===null)return -1;return b.number-a.number;}
  return 0;
 }).map(entry=>entry.issue);
}
// The same for a list across magazines: by date alone.
export function sortByDateNewestFirst(issues){
 return issues.map(issue=>({issue,date:issueDateKey(issue)})).sort((a,b)=>a.date===b.date?0:!a.date?1:!b.date?-1:a.date<b.date?1:-1).map(entry=>entry.issue);
}
// The date a calendar and a release check use: the release date when one is recorded, otherwise the cover date.
export function issueDueDate(issue){const d=details(issue);return (['confirmed','estimated'].includes(d.releaseDateStatus)&&/^\d{4}-\d{2}-\d{2}$/.test(d.releaseDate||'')?d.releaseDate:'')||knownDate(d.coverDate);}
export function localDate(now=new Date()){return [now.getFullYear(),String(now.getMonth()+1).padStart(2,'0'),String(now.getDate()).padStart(2,'0')].join('-');}
// An issue is out once its date has begun. An issue without a date is taken as out: nothing says it is still to come.
export function issueReleased(issue,today=localDate()){
 const date=issueDueDate(issue);
 if(!date)return true;
 return date<=today.slice(0,date.length);
}
// One word for the Status column, as Sonarr shows a file's quality, Missing or an air date still to come.
export function issueStatus({issue,files=0,downloading=false,today=localDate()}={}){
 if(files>0)return {id:'downloaded',label:'Downloaded'};
 if(downloading)return {id:'downloading',label:'Downloading'};
 if(!issueReleased(issue,today))return {id:'not-released',label:'Not released'};
 return {id:'missing',label:'Missing'};
}
const pad=value=>String(value).padStart(2,'0');
// A cover or release date in the date format chosen under Settings > UI. A month or a year keeps its own precision.
export function formatIssueDate(value,settings={},{locale}={}){
 const date=knownDate(value);
 if(!date)return '—';
 const [year,month,day]=date.split('-').map(Number);
 if(!month)return String(year);
 const utc=new Date(Date.UTC(year,month-1,day||1));
 if(!day)return new Intl.DateTimeFormat(locale,{month:'long',year:'numeric',timeZone:'UTC'}).format(utc);
 if(utc.getUTCDate()!==day)return '—';
 if(settings.date==='iso')return date;
 if(settings.date==='dmy')return pad(day)+'/'+pad(month)+'/'+year;
 if(settings.date==='mdy')return pad(month)+'/'+pad(day)+'/'+year;
 return new Intl.DateTimeFormat(locale,{year:'numeric',month:'short',day:'numeric',timeZone:'UTC'}).format(utc);
}
export const plural=(count,one,many=one+'s')=>count+' '+(count===1?one:many);
// Bytes as Sonarr writes a size: 1.5 GiB, 320.0 MiB.
export function formatSize(bytes){
 if(!Number.isFinite(bytes)||bytes<0)return '—';
 const units=['B','KiB','MiB','GiB','TiB'];let value=bytes,unit=0;
 while(value>=1024&&unit<units.length-1){value/=1024;unit++;}
 return (unit?value.toFixed(1):String(value))+' '+units[unit];
}
