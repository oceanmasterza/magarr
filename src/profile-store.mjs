import {DatabaseSync} from 'node:sqlite';
import {defaultProfile,validateProfile} from './quality.mjs';
import {initializeSettingsSchema} from './settings-schema.mjs';
import {validateCustomFormats} from './custom-formats.mjs';
import {RowCache,copyJson,parseDocument} from './row-cache.mjs';
export class ProfileStore {
  constructor(filename){
    this.db=new DatabaseSync(filename);
    initializeSettingsSchema(this.db,'profiles');
    this.db.exec('CREATE TABLE IF NOT EXISTS custom_format_library(id INTEGER PRIMARY KEY CHECK(id=1),revision INTEGER NOT NULL,document TEXT NOT NULL)');
    this.db.prepare('INSERT OR IGNORE INTO profiles VALUES(?,?,?)').run(defaultProfile.id,1,JSON.stringify(defaultProfile));
    this.cache=new RowCache(this.db,{table:'profiles',key:'id',decode:row=>({revision:row.revision,document:parseDocument(row.document)})});
  }
  // A damaged profile is left out, so work that uses the other profiles continues. Its revision is a separate
  // column, so save() still refuses to replace it as if it were new.
  list(){return this.cache.entries().map(entry=>copyJson(entry.value));}
  formatLibrary(){const row=this.db.prepare('SELECT revision,document FROM custom_format_library WHERE id=1').get();return row?{revision:row.revision,items:JSON.parse(row.document)}:{revision:0,items:[]};}
  saveFormatLibrary({items,expectedRevision}){
    if(!Array.isArray(items)||items.some(item=>!item||Object.keys(item).some(key=>!['id','name','mode','conditions'].includes(key))))throw Error('Invalid shared formats');
    validateCustomFormats(items.map(item=>({...item,score:0})));
    const definitions=structuredClone(items),byId=new Map(definitions.map(item=>[item.id,item]));
    this.db.exec('BEGIN IMMEDIATE');
    try{
      const old=this.formatLibrary();if(expectedRevision!==old.revision)throw Object.assign(Error('Library changed'),{status:409,code:'revision_conflict'});
      const profiles=this.list();for(const removed of old.items.filter(item=>!byId.has(item.id)))if(profiles.some(profile=>profile.document.customFormats?.some(rule=>rule.id===removed.id)))throw Object.assign(Error('Shared format is in use'),{status:409,code:'shared_format_in_use'});
      for(const profile of profiles){let changed=false;const formats=(profile.document.customFormats||[]).map(rule=>{const definition=byId.get(rule.id);if(!definition)return rule;const next={...definition,score:rule.score};if(JSON.stringify({...rule,score:0})!==JSON.stringify({...next,score:0}))changed=true;return next;});if(changed){const document=validateProfile({...profile.document,customFormats:formats});this.db.prepare('UPDATE profiles SET revision=?,document=? WHERE id=?').run(profile.revision+1,JSON.stringify(document),document.id);}}
      this.db.prepare('INSERT INTO custom_format_library VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,document=excluded.document').run(old.revision+1,JSON.stringify(definitions));this.db.exec('COMMIT');return this.formatLibrary();
    }catch(error){this.db.exec('ROLLBACK');throw error;}
  }
  remove(id,expectedRevision,{referenced=false}={}){
    if(id===defaultProfile.id)throw Object.assign(Error('Default profile is required'),{status:409,code:'default_profile_required'});
    if(referenced)throw Object.assign(Error('Profile is in use'),{status:409,code:'profile_in_use'});
    if(!Number.isInteger(expectedRevision)||expectedRevision<1)throw Error('Invalid profile revision');
    const result=this.db.prepare('DELETE FROM profiles WHERE id=? AND revision=?').run(id,expectedRevision);
    if(result.changes!==1)throw Object.assign(Error('Profile changed'),{status:409,code:'revision_conflict'});
    return {removed:true};
  }
  save(document,expectedRevision){
    const profile=validateProfile(document);
    const library=this.formatLibrary().items;
    for(const rule of profile.customFormats||[]){const shared=library.find(item=>item.id===rule.id);if(shared&&['name','mode','conditions'].some(key=>JSON.stringify(rule[key])!==JSON.stringify(shared[key])))throw Object.assign(Error('Edit shared definitions in the library'),{status:409,code:'shared_format_edit_in_library'});}
    if(!Number.isInteger(expectedRevision)||expectedRevision<0)throw new Error('Invalid profile revision');
    this.db.exec('BEGIN IMMEDIATE');
    try{
      const old=this.db.prepare('SELECT revision FROM profiles WHERE id=?').get(profile.id);
      if((old?.revision||0)!==expectedRevision)throw new Error('Metadata revision conflict');
      this.db.prepare('INSERT INTO profiles VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,document=excluded.document').run(profile.id,expectedRevision+1,JSON.stringify(profile));
      this.db.exec('COMMIT');return {revision:expectedRevision+1,document:profile};
    }catch(error){this.db.exec('ROLLBACK');throw error;}
  }
  close(){this.db.close();}
}
