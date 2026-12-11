import {DatabaseSync} from 'node:sqlite';
// A held SQLite transaction provides OS-backed ownership and is released on process exit/crash.
// It is separate from the application databases so normal job writes remain available.
export function acquireInstanceLock(filename){
  const db=new DatabaseSync(filename);
  try{db.exec('PRAGMA busy_timeout=0; CREATE TABLE IF NOT EXISTS owner(singleton INTEGER PRIMARY KEY); BEGIN EXCLUSIVE;');}
  catch{db.close();throw new Error('Another Magarr instance owns this runtime, or the ownership lock is unavailable');}
  let released=false;return ()=>{if(released)return;released=true;try{db.exec('ROLLBACK');}finally{db.close();}};
}
