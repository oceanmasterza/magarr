// One explicitly selected non-sensitive cover. Never enables automatic recognition.
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {readHubCover} from '../src/gpu-hub.mjs';
const root=fileURLToPath(new URL('../',import.meta.url));
const [image,expectedTitle]=process.argv.slice(2);
if(!image||!expectedTitle){console.error('Usage: node scripts/test-gpu-hub.mjs <non-sensitive JPEG/PNG> <expected masthead>');process.exitCode=1;}
else try{
 const result=await readHubCover(root,await readFile(image));
 const title=result.vision.title||'',normalize=s=>s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
 console.log(JSON.stringify({state:'done',jobId:result.hub.id,expectedTitle,title,titleMatch:normalize(title)===normalize(expectedTitle),result:{ocr:result.text,description:result.hub.description,cover:result.vision,codes:result.codes,ocr_truncated:result.hub.ocr_truncated,vision_truncated:result.hub.vision_truncated},elapsedMs:result.elapsedMs,warnings:result.warnings},null,2));
}catch(error){
 console.error(JSON.stringify({state:error.code==='GPU_HUB_PENDING'?'pending':'error',jobId:error.jobId||null,message:error.message}));process.exitCode=1;
}
