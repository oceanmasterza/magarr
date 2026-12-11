const months=['January','February','March','April','May','June','July','August','September','October','November','December'];
// The displayed month is the cover date. The HTML's synthetic day 01 is not issue-day evidence.
export function parseRaspberryPiIndex(html,{source,checkedOn}){
  const url=new URL(source);if(url.origin!=='https://magazine.raspberrypi.com'||url.pathname!=='/issues')throw new Error('Invalid publisher source');
  const records=new Map();
  const pattern=/<a\b[^>]*href="\/issues\/(\d+)"[^>]*>\s*Issue\s+(\d+)\s*<\/a>\s*<\/h1>\s*<p\b[^>]*>\s*<time\b[^>]*>([^<]+)<\/time>/g;
  const latest=/<a\b[^>]*href="\/issues\/(\d+)"[^>]*>\s*Issue\s+(\d+),\s*([A-Za-z]+ \d{4})\s+out[\s\u00a0]+now!\s*<\/a>/g;
  for(const match of [...html.matchAll(pattern),...html.matchAll(latest)]){
    if(match[1]!==match[2])throw new Error('Publisher issue number conflict');
    const label=match[3].trim(),date=/^([A-Za-z]+) (\d{4})$/.exec(label),month=date&&months.indexOf(date[1]);
    if(!date||month<0)throw new Error('Unrecognized publisher cover label');
    const number=match[1],record={id:`magpi-en-${number}`,publicationId:'pilot-magpi',edition:'English',language:'en',number,coverDate:`${date[2]}-${String(month+1).padStart(2,'0')}`,coverLabel:label,datePrecision:'month',kind:'regular',status:'publisher-verified',source:`https://magazine.raspberrypi.com/issues/${number}`,indexSource:source,checkedOn};
    if(records.has(number)&&JSON.stringify(records.get(number))!==JSON.stringify(record))throw new Error('Conflicting publisher records');records.set(number,record);
  }
  if(!records.size)throw new Error('Publisher page structure changed or contained no issues');
  return [...records.values()];
}
