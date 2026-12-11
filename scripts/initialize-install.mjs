import {fileURLToPath} from 'node:url';
import {initializeInstall} from '../src/initialize-install.mjs';
const root=fileURLToPath(new URL('../',import.meta.url));
const settings={};
if(process.env.MAGARR_SETUP_PDFINFO)settings.pdfinfo=process.env.MAGARR_SETUP_PDFINFO;
console.log(JSON.stringify(await initializeInstall(root,settings)));
