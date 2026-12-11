import {readFile,writeFile} from 'node:fs/promises';
import {parseRaspberryPiIndex} from '../src/publisher.mjs';
const [filename,source]=process.argv.slice(2);if(!filename||!source)throw new Error('Expected saved HTML path and source URL');
const records=parseRaspberryPiIndex(await readFile(filename,'utf8'),{source,checkedOn:new Date().toISOString().slice(0,10)});
const filenameOut='data/verified-issues.json',catalogue=JSON.parse(await readFile(filenameOut,'utf8'));
const existing=new Map(catalogue.issues.map(i=>[i.id,i]));
for(const record of records){const old=existing.get(record.id);if(old&&(old.coverDate!==record.coverDate||old.number!==record.number))throw new Error('Existing publisher record conflicts; manual review required');existing.set(record.id,{...old,...record});}
catalogue.issues=[...existing.values()].sort((a,b)=>a.id.localeCompare(b.id));await writeFile(filenameOut,JSON.stringify(catalogue,null,2)+'\n');console.log(JSON.stringify({parsed:records.length,total:catalogue.issues.length}));
