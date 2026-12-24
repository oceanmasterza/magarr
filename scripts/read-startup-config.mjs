import {loadRuntimeConfig} from '../src/config.mjs';
import {restoreSavedCopy} from '../src/store-recovery.mjs';
// A settings file that cannot be read gives way to the last copy that loaded, as when the server starts.
// Only the answer goes to the output: the caller reads it as JSON.
restoreSavedCopy(process.cwd(),'settings',{log:line=>console.error(line)});
const {port,urlBase}=await loadRuntimeConfig(process.cwd());console.log(JSON.stringify({port,urlBase}));
