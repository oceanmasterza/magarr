import {SabClient} from './usenet.mjs';
import {readBoundedResponse} from './bounded-response.mjs';
import {trackerReadiness} from './tracker-readiness.mjs';
export class ConnectionCheck {
 constructor({connections,fetchImpl=fetch,clock=Date.now}){Object.assign(this,{connections,fetchImpl,clock});this.running=null;this.last=null;}
 // A saved connection changes connections.revision, so the next check tests the new settings.
 check(){const revision=this.connections.revision;if(this.revision===revision){if(this.running)return this.running;if(this.last&&this.clock()-this.last.checkedAt<30000)return Promise.resolve(this.last);}
  this.revision=revision;const running=this.running=this.run().finally(()=>{if(this.running===running)this.running=null;else if(this.revision!==revision)this.last=null;});return running;
 }
 async run(){
  const probes=[
   ['Prowlarr',async()=>{const config=await this.connections.prowlarr(),response=await this.fetchImpl(config.baseUrl+'/api/v1/health',{headers:{'X-Api-Key':config.apiKey},redirect:'error',signal:AbortSignal.timeout(15000)});if(!response.ok)throw new Error('Unavailable');const rows=JSON.parse((await readBoundedResponse(response,1048576)).toString('utf8'));if(!Array.isArray(rows))throw new Error('Invalid health response');return rows.length?'reachable-health-notices':'reachable';}],
   ['qBittorrent',async()=>{const result=await this.connections.qbit().request('app/version');if(typeof result!=='string'||!/^v?\d+\.\d+/.test(result))throw new Error('Invalid version');return 'reachable';}],
   ['SABnzbd',async()=>{const result=await new SabClient(await this.connections.sab(),this.fetchImpl).request('version');if(typeof result.version!=='string')throw new Error('Invalid version');return 'reachable';}]
  ];
  if(Number.isSafeInteger(this.connections.indexerId))probes.push(['Selected torrent tracker',()=>trackerReadiness(this.connections,this.fetchImpl)]);
  const results=await Promise.allSettled(probes.map(([,probe])=>probe()));
  this.last={checkedAt:this.clock(),items:results.map((result,index)=>(result.status==='fulfilled'&&typeof result.value==='object'?{service:probes[index][0],...result.value}:{service:probes[index][0],status:result.status==='fulfilled'?result.value:'connection-failed',guidance:result.status==='rejected'?'Check the endpoint, service availability and credentials. Raw errors stay private.':result.value==='reachable-health-notices'?'Inspect Prowlarr health notices in its interface.':null})),scope:'Read-only client connectivity. Tracker/indexer availability and download completion are not tested.'};return this.last;
 }
}
