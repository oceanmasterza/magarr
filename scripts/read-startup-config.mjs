import {loadRuntimeConfig} from '../src/config.mjs';
const {port,urlBase}=await loadRuntimeConfig(process.cwd());console.log(JSON.stringify({port,urlBase}));
