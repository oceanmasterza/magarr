import { DatabaseSync } from 'node:sqlite';
import { writeFile } from 'node:fs/promises';
import { NewznabClient } from '../src/usenet.mjs';
const db=new DatabaseSync('C:/ProgramData/Sonarr/sonarr.db',{readOnly:true});
const settings=JSON.parse(db.prepare('SELECT Settings FROM Indexers WHERE Name=?').get('NZBgeek').Settings);db.close();
const client=new NewznabClient(settings),results=[];
for(const query of ['MagPi 137','MagPi 138']){
  const items=await client.search(query);results.push({query,items});
  console.log(JSON.stringify({query,items:items.map(x=>({title:x.title,size:x.size}))}));
  await new Promise(resolve=>setTimeout(resolve,2000));
}
await writeFile('runtime/magpi-nzb-candidates.json',JSON.stringify(results,null,2));
