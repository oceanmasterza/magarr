import {createHash} from 'node:crypto';
import {calendarDay} from '../web/calendar.mjs';
const validDay=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value+'T00:00:00Z'))&&new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value;
const escape=value=>String(value??'').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,'').replace(/\\/g,'\\\\').replace(/\r\n|\r|\n/g,'\\n').replace(/;/g,'\\;').replace(/,/g,'\\,');
function fold(line){const result=[];let part='',bytes=0;for(const char of line){const size=Buffer.byteLength(char);if(bytes+size>75){result.push(part);part=' ';bytes=1;}part+=char;bytes+=size;}result.push(part);return result.join('\r\n');}
const invalid=()=>Object.assign(Error('invalid_calendar_export'),{status:400,code:'invalid_calendar_export'});
// A whole number of days from a feed address, or null when the address does not give one.
export function calendarDays(value){
 if(value===null||value===undefined||value==='')return null;
 const days=Number(value);
 if(!/^\d{1,4}$/.test(String(value))||days>3660)throw invalid();
 return days;
}
const shifted=(day,days)=>{const date=new Date(day+'T00:00:00Z');date.setUTCDate(date.getUTCDate()+days);return date.toISOString().slice(0,10);};
// The calendar as an iCal feed. Like the Calendar page it lists an issue on its exact cover date, a monthly issue on
// the first of its month, or on its release date; a date that is an estimate says so in the event.
export function exportMagazineCalendar({metadata,monitors,basis='cover',includeUnmonitored=true,pastDays=null,futureDays=null,now=new Date()}={}){
 if(!['cover','release'].includes(basis)||typeof includeUnmonitored!=='boolean'||!Number.isFinite(+new Date(now)))throw invalid();
 for(const days of [pastDays,futureDays])if(days!==null&&(!Number.isInteger(days)||days<0||days>3660))throw invalid();
 const skipped={impreciseOrUnconfirmed:0,unmonitored:0,missingIdentity:0,outsideRange:0},events=[],stamp=new Date(now).toISOString().replace(/[-:]/g,'').replace(/\.\d{3}Z$/,'Z');
 const rows=metadata.list('issue');if(rows.length>20000)throw Object.assign(Error('calendar_export_limit'),{status:413,code:'calendar_export_limit'});
 const today=new Date(now).toISOString().slice(0,10),from=pastDays===null?null:shifted(today,-pastDays),until=futureDays===null?null:shifted(today,futureDays);
 const enabled=monitors?.enabled&&new Set(monitors.enabled().map(monitor=>monitor.issueId));
 const editions=new Map(),publications=new Map();
 const cached=(map,kind,id)=>{if(!map.has(id))map.set(id,metadata.get(kind,id)||null);return map.get(id);};
 for(const issue of rows){
  const monitored=enabled?enabled.has(issue.id):monitors?.isEnabled?.(monitors?.get?.(issue.id))===true;
  if(!includeUnmonitored&&!monitored){skipped.unmonitored++;continue;}
  const doc=issue.document,release=basis==='release';
  const date=release?(['confirmed','estimated'].includes(doc.releaseDateStatus)?doc.releaseDate:null):calendarDay(doc);
  if(!validDay(date)){skipped.impreciseOrUnconfirmed++;continue;}
  if(from&&date<from||until&&date>until){skipped.outsideRange++;continue;}
  const edition=cached(editions,'edition',doc.editionId),publication=edition&&cached(publications,'publication',edition.document.publicationId);
  if(!publication){skipped.missingIdentity++;continue;}
  const next=shifted(date,1);if(Number(next.slice(0,4))>9999||next.startsWith('+')){skipped.impreciseOrUnconfirmed++;continue;}
  const estimated=release?doc.releaseDateStatus==='estimated':doc.status==='forecast';
  const meaning=release?(estimated?'Estimated release date.':'Release date.'):doc.datePrecision==='month'?(estimated?'Estimated monthly cover date; shown on the first of the month.':'Monthly cover date; shown on the first of the month.'):estimated?'Estimated cover date.':'Cover date.';
  const uid=createHash('sha256').update(issue.id+'|'+basis).digest('hex')+'@magarr';
  events.push(['BEGIN:VEVENT','UID:'+uid,'DTSTAMP:'+stamp,'DTSTART;VALUE=DATE:'+date.replaceAll('-',''),'DTEND;VALUE=DATE:'+next.replaceAll('-',''),'SUMMARY:'+escape([publication.document.title,doc.coverLabel].filter(Boolean).join(' — ')),'DESCRIPTION:'+escape(meaning+' Edition: '+(edition.document.label||'')+'. '+(monitored?'Monitored.':'Unmonitored.')),'TRANSP:TRANSPARENT','END:VEVENT']);
 }
 const notice='Magazine issues by '+basis+' date. A monthly issue is on the first of its month.';
 const lines=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Magarr//Magazine Calendar//EN','CALSCALE:GREGORIAN','X-WR-CALNAME:Magarr magazines','X-WR-CALDESC:'+escape(notice),...events.flat(),'END:VCALENDAR'];
 return {text:lines.map(fold).join('\r\n')+'\r\n',eventCount:events.length,skipped,notice};
}
