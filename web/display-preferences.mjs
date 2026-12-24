export function preferences(storage){
 const read=(name,allowed,fallback)=>{let value;try{value=storage.getItem('magarr-'+name);}catch{return fallback;}return allowed.includes(value)?value:fallback;};
 return {longDate:read('long-date-format',['locale','dmy','mdy'],'locale'),calendarHeader:read('calendar-column-header',['weekday','weekday-dmy','weekday-mdy'],'weekday'),yearExpansion:read('year-group-expansion',['latest','all','none'],'latest'),date:read('date-format',['locale','iso','dmy','mdy'],'locale'),time:read('time-format',['locale','12','24'],'locale'),weekStart:Number(read('week-start',['0','1','6'],'1')),relative:read('relative-dates',['true','false'],'false')==='true',accessible:read('accessible-colors',['true','false'],'false')==='true'};
}
export function formatTimestamp(value,settings,now=Date.now()){
 if(value===null||value===undefined||value==='')return '—';const date=new Date(value);if(!Number.isFinite(date.getTime()))return '—';
 if(settings.relative){const seconds=(date.getTime()-now)/1000,absolute=Math.abs(seconds),unit=absolute>=86400?'day':absolute>=3600?'hour':absolute>=60?'minute':'second',scale={day:86400,hour:3600,minute:60,second:1}[unit];return new Intl.RelativeTimeFormat(undefined,{numeric:'auto'}).format(Math.round(seconds/scale),unit);}
 const pad=value=>String(value).padStart(2,'0'),year=date.getFullYear(),month=pad(date.getMonth()+1),day=pad(date.getDate());
 const formatted=settings.date==='iso'?`${year}-${month}-${day}`:settings.date==='dmy'?`${day}/${month}/${year}`:settings.date==='mdy'?`${month}/${day}/${year}`:date.toLocaleDateString();
 const options={hour:'2-digit',minute:'2-digit'};if(settings.time!=='locale')options.hour12=settings.time==='12';return formatted+' '+date.toLocaleTimeString(undefined,options);
}
export function weekDays(firstDay=1){if(![0,1,6].includes(firstDay))throw Error('Invalid week start');return Array.from({length:7},(_,i)=>['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][(i+firstDay)%7]);}

function calendarDate(value){if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return null;const date=new Date(value+'T12:00:00Z');return Number.isFinite(date.getTime())&&date.toISOString().slice(0,10)===value?date:null;}
export function calendarColumnHeader(value,settings={}, {locale}={}){
 const date=calendarDate(value);if(!date)return '—';const weekday=new Intl.DateTimeFormat(locale,{weekday:'short',timeZone:'UTC'}).format(date),day=String(date.getUTCDate()).padStart(2,'0'),month=String(date.getUTCMonth()+1).padStart(2,'0');return weekday+(settings.calendarHeader==='weekday-dmy'?' '+day+'/'+month:settings.calendarHeader==='weekday-mdy'?' '+month+'/'+day:'');
}
export function formatLongDate(value,settings={}, {locale}={}){
 if(value===null||value===undefined||value==='')return '—';
 // Source dates may have year/month precision; display must not invent a day.
 if(typeof value==='string'&&/^\d{4}(?:-(?:0[1-9]|1[0-2]))?$/.test(value))return value;
 const dateOnly=typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value),date=dateOnly?calendarDate(value):new Date(value);if(!date||!Number.isFinite(date.getTime()))return '—';
 const options={weekday:'long',year:'numeric',month:'long',day:'numeric',...(dateOnly?{timeZone:'UTC'}:{})};
 if(!['dmy','mdy'].includes(settings.longDate))return new Intl.DateTimeFormat(locale,options).format(date);
 const parts=new Intl.DateTimeFormat(locale,options).formatToParts(date),part=type=>parts.find(p=>p.type===type)?.value||'';return settings.longDate==='dmy'?`${part('weekday')}, ${part('day')} ${part('month')} ${part('year')}`:`${part('weekday')}, ${part('month')} ${part('day')}, ${part('year')}`;
}
export function yearGroupExpanded(year,years,settings={}){
 if(settings.yearExpansion==='all')return true;if(settings.yearExpansion==='none')return false;const known=years.map(String).filter(value=>/^\d{4}$/.test(value));return /^\d{4}$/.test(String(year))&&known.length>0&&Number(year)===Math.max(...known.map(Number));
}

export function libraryViewPreferences(storage){
 let saved={};try{saved=JSON.parse(storage.getItem('magarr-library-view')||'{}')||{};}catch{}
 return {mode:['Posters','Table'].includes(saved.mode)?saved.mode:'Posters',sort:['Title','Publisher','Issue count','Missing','Latest Issue','Next Issue','Size on Disk'].includes(saved.sort)?saved.sort:'Title',descending:saved.descending===true,tagId:typeof saved.tagId==='string'&&saved.tagId.length<=128?saved.tagId:'',filter:['all','monitored','unmonitored','missing'].includes(saved.filter)?saved.filter:'all',size:['Small','Medium','Large'].includes(saved.size)?saved.size:'Medium'};
}
export function saveLibraryViewPreferences(storage,value){
 const normalized=libraryViewPreferences({getItem:()=>JSON.stringify(value)});try{storage.setItem('magarr-library-view',JSON.stringify(normalized));}catch{}return normalized;
}
