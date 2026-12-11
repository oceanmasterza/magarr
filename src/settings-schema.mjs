export function initializeSettingsSchema(db,kind){
 const version=db.prepare('PRAGMA user_version').get().user_version;
 if(version>1){db.close();throw new Error('Unsupported future '+kind+' schema');}
 db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;');
 if(version===1)return;
 db.exec('BEGIN IMMEDIATE');
 try{
  if(kind==='profiles')db.exec('CREATE TABLE IF NOT EXISTS profiles(id TEXT PRIMARY KEY,revision INTEGER NOT NULL,document TEXT NOT NULL);');
  else if(kind==='monitors')db.exec('CREATE TABLE IF NOT EXISTS monitors(issue_id TEXT PRIMARY KEY,document TEXT NOT NULL); CREATE TABLE IF NOT EXISTS publication_monitors(edition_id TEXT PRIMARY KEY,document TEXT NOT NULL); CREATE TABLE IF NOT EXISTS publisher_refresh(provider TEXT PRIMARY KEY,document TEXT NOT NULL);');
  else throw new Error('Invalid settings schema');
  db.exec('PRAGMA user_version=1; COMMIT;');
 }catch(error){db.exec('ROLLBACK');db.close();throw error;}
}
