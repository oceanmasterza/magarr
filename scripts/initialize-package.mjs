import path from 'node:path';
import {initializeInstall} from '../src/initialize-install.mjs';
const root=process.argv[2],pdfinfo=process.argv[3],port=Number(process.argv[4]||8787);
if(!root||!path.isAbsolute(root)||!pdfinfo||!path.isAbsolute(pdfinfo))throw Error('Absolute installation and PDF tool paths required');
console.log(JSON.stringify(await initializeInstall(root,{pdfinfo,port})));
