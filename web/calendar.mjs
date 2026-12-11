export function calendarIssues(issues,basis='cover') {
 if(!['cover','release'].includes(basis))throw Error('Invalid calendar date basis');
 if(basis==='cover')return issues;
 return issues.filter(i=>['confirmed','estimated'].includes(i.document.releaseDateStatus)&&typeof i.document.releaseDate==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(i.document.releaseDate)&&!Number.isNaN(Date.parse(i.document.releaseDate+'T12:00:00Z'))&&new Date(i.document.releaseDate+'T12:00:00Z').toISOString().slice(0,10)===i.document.releaseDate).map(i=>({...i,document:{...i.document,coverDate:i.document.releaseDate,datePrecision:'day'}}));
}
export function calendarMonth(issues,month,weekStart=1){
 if(![0,1,6].includes(weekStart))throw Error('Invalid week start');
 if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))throw Error('Invalid calendar month');
 const first=new Date(month+'-01T12:00:00Z'),offset=(first.getUTCDay()-weekStart+7)%7,start=new Date(first);
 start.setUTCDate(1-offset);
 const cells=Array.from({length:42},(_,index)=>{const date=new Date(start);date.setUTCDate(date.getUTCDate()+index);const key=date.toISOString().slice(0,10);return {date:key,day:date.getUTCDate(),inMonth:key.startsWith(month),issues:[]};});
 const monthly=[];
 for(const issue of issues){const d=issue.document;
  if(d.datePrecision==='day'&&/^\d{4}-\d{2}-\d{2}$/.test(d.coverDate)){const cell=cells.find(c=>c.date===d.coverDate);if(cell)cell.issues.push(issue);}
  else if(d.datePrecision==='month'&&d.coverDate===month)monthly.push(issue);
 }
 return {cells,monthly};
}
export function calendarPeriod(issues,anchor,view,weekStart=1){
 if(![0,1,6].includes(weekStart))throw Error('Invalid week start');
 if(!['Day','Week'].includes(view)||!/^\d{4}-\d{2}-\d{2}$/.test(anchor)||new Date(anchor+'T12:00:00Z').toISOString().slice(0,10)!==anchor)throw Error('Invalid calendar period');
 const start=new Date(anchor+'T12:00:00Z');if(view==='Week')start.setUTCDate(start.getUTCDate()-(start.getUTCDay()-weekStart+7)%7);
 const cells=Array.from({length:view==='Week'?7:1},(_,index)=>{const date=new Date(start);date.setUTCDate(date.getUTCDate()+index);return {date:date.toISOString().slice(0,10),day:date.getUTCDate(),inMonth:true,issues:[]};});
 const months=new Set(cells.map(c=>c.date.slice(0,7))),monthly=[];
 for(const issue of issues){const d=issue.document;if(d.datePrecision==='day'){const cell=cells.find(c=>c.date===d.coverDate);if(cell)cell.issues.push(issue);}else if(d.datePrecision==='month'&&months.has(d.coverDate))monthly.push(issue);}
 return {cells,monthly};
}
