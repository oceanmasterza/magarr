export function calendarIssues(issues,basis='cover') {
 if(!['cover','release'].includes(basis))throw Error('Invalid calendar date basis');
 if(basis==='cover')return issues;
 return issues.filter(i=>['confirmed','estimated'].includes(i.document.releaseDateStatus)&&typeof i.document.releaseDate==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(i.document.releaseDate)&&!Number.isNaN(Date.parse(i.document.releaseDate+'T12:00:00Z'))&&new Date(i.document.releaseDate+'T12:00:00Z').toISOString().slice(0,10)===i.document.releaseDate).map(i=>({...i,document:{...i.document,coverDate:i.document.releaseDate,datePrecision:'day'}}));
}
// The day an issue is shown on, as Sonarr shows an episode on its air date: an exact cover date as it is,
// a monthly cover date on the first of its month. A year or a season names no day and is not shown.
export function calendarDay(d){
 if(d?.datePrecision==='day'&&/^\d{4}-\d{2}-\d{2}$/.test(d.coverDate||''))return d.coverDate;
 if(d?.datePrecision==='month'&&/^\d{4}-(0[1-9]|1[0-2])$/.test(d.coverDate||''))return d.coverDate+'-01';
 return null;
}
export function calendarMonth(issues,month,weekStart=1){
 if(![0,1,6].includes(weekStart))throw Error('Invalid week start');
 if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))throw Error('Invalid calendar month');
 const first=new Date(month+'-01T12:00:00Z'),offset=(first.getUTCDay()-weekStart+7)%7,start=new Date(first);
 start.setUTCDate(1-offset);
 const cells=Array.from({length:42},(_,index)=>{const date=new Date(start);date.setUTCDate(date.getUTCDate()+index);const key=date.toISOString().slice(0,10);return {date:key,day:date.getUTCDate(),inMonth:key.startsWith(month),issues:[]};});
 for(const issue of issues){const d=issue.document;
  const day=calendarDay(d);if(!day)continue;
  const cell=cells.find(c=>c.date===day);if(cell)cell.issues.push(issue);
 }
 return {cells};
}
export function calendarPeriod(issues,anchor,view,weekStart=1){
 if(![0,1,6].includes(weekStart))throw Error('Invalid week start');
 if(!['Day','Week'].includes(view)||!/^\d{4}-\d{2}-\d{2}$/.test(anchor)||new Date(anchor+'T12:00:00Z').toISOString().slice(0,10)!==anchor)throw Error('Invalid calendar period');
 const start=new Date(anchor+'T12:00:00Z');if(view==='Week')start.setUTCDate(start.getUTCDate()-(start.getUTCDay()-weekStart+7)%7);
 const cells=Array.from({length:view==='Week'?7:1},(_,index)=>{const date=new Date(start);date.setUTCDate(date.getUTCDate()+index);return {date:date.toISOString().slice(0,10),day:date.getUTCDate(),inMonth:true,issues:[]};});
 for(const issue of issues){const day=calendarDay(issue.document),cell=day&&cells.find(c=>c.date===day);if(cell)cell.issues.push(issue);}
 return {cells};
}
