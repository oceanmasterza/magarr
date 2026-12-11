import {readFile,writeFile} from 'node:fs/promises';
// Labels transcribed from the UK edition's distributor index, checked 2026-12-02.
// No issue numbers or exact days are inferred from its monthly sequence.
const source='https://pocketmags.com/pc-gamer-uk-edition-magazine/issues';
const months=['January','February','March','April','May','June','July','August','September','October','November','December'];
const records=months.map((month,index)=>({id:`pc-gamer-uk-2024-${String(index+1).padStart(2,'0')}`,publicationId:'pilot-pc-gamer',edition:'UK',language:'en',number:null,coverDate:`2024-${String(index+1).padStart(2,'0')}`,coverLabel:`${month} 2024`,datePrecision:'month',kind:'regular',status:'distributor-verified',source,checkedOn:'2026-12-02'}));
records.push({id:'pc-gamer-uk-christmas-2024',publicationId:'pilot-pc-gamer',edition:'UK',language:'en',number:null,coverDate:null,coverLabel:'Christmas 2024',datePrecision:'season',kind:'regular',status:'distributor-verified',source,checkedOn:'2026-12-02'});
const filename='data/verified-issues.json',catalogue=JSON.parse(await readFile(filename,'utf8')),existing=new Map(catalogue.issues.map(i=>[i.id,i]));
for(const record of records){const old=existing.get(record.id);if(old&&JSON.stringify(old)!==JSON.stringify(record))throw new Error('Seed conflict requires review');existing.set(record.id,record);}
catalogue.issues=[...existing.values()];await writeFile(filename,JSON.stringify(catalogue,null,2)+'\n');console.log(JSON.stringify({addedTitle:'PC Gamer UK',records:records.length,totalSeeds:catalogue.issues.length,automaticMatching:false}));
