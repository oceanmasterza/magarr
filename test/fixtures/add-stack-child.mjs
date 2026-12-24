// One running copy of the add stack for the kill-and-restart test: started, killed without warning and started
// again on the same folder. It announces its API port in a file and resumes saved additions as the server does.
import path from 'node:path';
import {rename,writeFile} from 'node:fs/promises';
import {createAddStack} from './add-stack.mjs';
const [root,retailOrigin]=process.argv.slice(2);
const stack=await createAddStack({root,retailOrigin,speed:40,sourceTimeoutMs:500,workflowOptions:{retryDelays:[40,40,80,160,320,640,1280],sourceRestMs:60}});
stack.magazineAddWorkflow.resume().catch(()=>{});
const announce=path.join(root,'child.json');
await writeFile(announce+'.new',JSON.stringify({port:stack.port,pid:process.pid}));await rename(announce+'.new',announce);
