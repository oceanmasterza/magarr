// Forecasts cover periods only. Callers must supply confirmed regular-issue dates;
// specials, combined issues and uncertain parsed dates must not enter this series.
const DAY=86400000;
const iso=date=>date.toISOString().slice(0,10);
function parse(value){if(typeof value!=='string'||!/^\d{4}-\d{2}(?:-\d{2})?$/.test(value))return null;const full=value.length===7?value+'-01':value;const date=new Date(full+'T00:00:00Z');return Number.isFinite(+date)&&iso(date)===full?{date,precision:value.length===7?'month':'day',raw:value}:null;}
function move(date,cadence){const next=new Date(date);if(cadence.unit==='day'||cadence.unit==='week'){next.setUTCDate(next.getUTCDate()+cadence.amount*(cadence.unit==='week'?7:1));return next;}const day=date.getUTCDate();next.setUTCDate(1);next.setUTCMonth(next.getUTCMonth()+cadence.amount*(cadence.unit==='year'?12:1));const end=new Date(next);end.setUTCMonth(end.getUTCMonth()+1);end.setUTCDate(0);next.setUTCDate(Math.min(day,end.getUTCDate()));return next;}
const valid=c=>c&&Number.isSafeInteger(c.amount)&&c.amount>=1&&c.amount<=366&&['day','week','month','year'].includes(c.unit);
function consistent(dates,cadence){return dates.slice(1).every((value,index)=>+move(dates[index].date,cadence)===+value.date);}
export function forecastMagazine({confirmedCoverDates=[],cadence}={}){
 const base={status:'unknown',expectedCoverPeriod:null,actualReleaseDate:null,cadence:null,cadenceSource:null,label:'Estimated expected cover period; not an actual release date.'};
 const unknown=reason=>({...base,reason});
 if(!Array.isArray(confirmedCoverDates)||!confirmedCoverDates.length)return unknown('no_confirmed_cover_dates');
 if(confirmedCoverDates.length>10000)return unknown('too_many_dates');
 const dates=confirmedCoverDates.map(parse);if(dates.some(date=>!date))return unknown('invalid_or_imprecise_cover_dates');
 if(new Set(dates.map(date=>date.precision)).size!==1)return unknown('mixed_date_precision');
 if(new Set(dates.map(date=>date.raw)).size!==dates.length)return unknown('duplicate_cover_periods');
 dates.sort((a,b)=>a.date-b.date);const precision=dates[0].precision;
 let selected,source;
 if(cadence!==undefined){if(!valid(cadence))return unknown('invalid_cadence');if(precision==='month'&&!['month','year'].includes(cadence.unit))return unknown('cadence_requires_day_precision');selected={amount:cadence.amount,unit:cadence.unit};source='supplied';if(!consistent(dates,selected))return unknown('cadence_conflicts_with_history');}
 else{if(dates.length<4)return unknown('insufficient_regular_history');const first=dates[0].date,second=dates[1].date;const months=(second.getUTCFullYear()-first.getUTCFullYear())*12+second.getUTCMonth()-first.getUTCMonth();if(months>0){const candidate={amount:months%12===0?months/12:months,unit:months%12===0?'year':'month'};if(valid(candidate)&&consistent(dates,candidate))selected=candidate;}
  if(!selected&&precision==='day'){const days=(second-first)/DAY;const candidate={amount:days%7===0?days/7:days,unit:days%7===0?'week':'day'};if(valid(candidate)&&consistent(dates,candidate))selected=candidate;}
  if(!selected)return unknown('irregular_cover_periods');source='inferred';
 }
 const next=move(dates.at(-1).date,selected);if(next.getUTCFullYear()>9999)return unknown('date_out_of_range');const start=new Date(next),end=new Date(next);let periodPrecision='day';
 if(selected.unit==='month'){start.setUTCDate(1);end.setUTCMonth(end.getUTCMonth()+1,0);periodPrecision='month';}
 else if(selected.unit==='year'){start.setUTCMonth(0,1);end.setUTCMonth(11,31);periodPrecision='year';}
 else if(selected.unit==='week'){end.setUTCDate(end.getUTCDate()+6);periodPrecision='week';}
 if(end.getUTCFullYear()>9999)return unknown('date_out_of_range');
 return {...base,status:'estimated',reason:'regular_cover_period_estimate',cadence:selected,cadenceSource:source,lastConfirmedCoverDate:dates.at(-1).raw,confirmedDateCount:dates.length,expectedCoverPeriod:{start:iso(start),end:iso(end),precision:periodPrecision},confidence:source==='supplied'?'supplied_schedule':'consistent_observed_intervals'};
}
