import {DatabaseSync} from 'node:sqlite';
import {loadRuntimeConfig} from '../src/config.mjs';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));
const settings=await loadRuntimeConfig(root);
const db=new DatabaseSync(new URL('../runtime/telegram.sqlite',import.meta.url),{readOnly:true});
try{console.log(JSON.stringify({library:settings.libraryRoot,downloads:settings.downloadRoot,telegram:JSON.parse(db.prepare('SELECT document FROM telegram_settings WHERE id=1').get().document).downloadRoot}));}finally{db.close();}
