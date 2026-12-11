import {DatabaseSync} from 'node:sqlite';
import {NewznabClient} from './usenet.mjs';
export function localNewznabClient(){
  const db=new DatabaseSync('C:/ProgramData/Sonarr/sonarr.db',{readOnly:true});
  try{const row=db.prepare('SELECT Settings FROM Indexers WHERE Name=?').get('NZBgeek');if(!row)throw new Error('Local Newznab configuration unavailable');return new NewznabClient(JSON.parse(row.Settings));}finally{db.close();}
}
