import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { parseWithArr } from './arr-bridge.mjs';
import {readBoundedResponse} from './bounded-response.mjs';

export async function localSabConfig(filename) {
  if(!filename){if(!process.env.LOCALAPPDATA)throw new Error('Configure SABnzbd in Settings / Download Clients');filename=path.join(process.env.LOCALAPPDATA,'sabnzbd','sabnzbd.ini');}
  const text=await readFile(filename,'utf8');
  const field=name=>text.match(new RegExp(`^${name}\\s*=\\s*(.*)$`,'m'))?.[1]?.trim().replace(/^"|"$/g,'');
  if(!field('api_key')||!field('port'))throw new Error('SABnzbd configuration unavailable');
  return {baseUrl:`http://127.0.0.1:${field('port')}/api`,apiKey:field('api_key')};
}
export class SabClient {
  constructor(config,fetcher=fetch){this.config=config;this.fetcher=fetcher;}
  // The category and the two add priorities are settings of this client (upstream SabnzbdSettings).
  get category(){return this.config.category||'magarr-pilot';}
  priorityFor(recent){const value=recent?this.config.recentPriority:this.config.olderPriority;return String(Number.isInteger(value)?value:0);}
  async request(mode,params={},bytes=null){
    if(!['version','queue','history','get_cats','addfile','set_config'].includes(mode))throw new Error('SABnzbd operation not permitted');
    const fields={version:[],get_cats:[],queue:['start','limit','nzo_ids','search'],history:['start','limit','nzo_ids','search'],addfile:['nzbname','cat','pp','script','priority'],set_config:['section','name','dir','pp','script','priority']};
    if(!params||typeof params!=='object'||Array.isArray(params)||Object.keys(params).some(k=>!fields[mode].includes(k)))throw new Error('SABnzbd parameter not permitted');
    if(mode==='addfile'&&(params.cat!==this.category||params.pp!=='2'||params.script!=='None'||![this.priorityFor(true),this.priorityFor(false)].includes(params.priority)))throw new Error('SAB submission must retain archives and disable scripts');
    if(bytes&&mode!=='addfile')throw new Error('Unexpected SAB request payload');
    if(mode==='set_config' && (params.section!=='categories'||params.name!==this.category||params.pp!=='2'||params.script!=='None'))throw new Error('Only the non-destructive pilot category may be configured');
    if(['queue','history'].includes(mode)&&Object.keys(params).some(k=>!['start','limit','nzo_ids','search'].includes(k)))throw new Error('Only read-only queue/history queries allowed');
    const url=this.apiUrl();url.search=new URLSearchParams({mode,output:'json',apikey:this.config.apiKey,...params});
    let body;if(mode==='addfile'){if(!bytes)throw new Error('NZB required');body=new FormData();body.set('name',new Blob([bytes],{type:'application/x-nzb'}),'magarr.nzb');}
    const response=await this.fetcher(url,{method:body?'POST':'GET',body,redirect:'error',signal:AbortSignal.timeout(30000)});
    if(!response.ok)throw new Error(`SABnzbd HTTP ${response.status}`);
    const text=(await readBoundedResponse(response,16*1024*1024)).toString('utf8');let result;try{result=JSON.parse(text);}catch{throw new Error('Invalid SABnzbd response');}
    if(!result||typeof result!=='object'||Array.isArray(result)||result.status===false||result.error)throw new Error(/api ?key/i.test(String(result?.error||''))?'SABnzbd authentication failed':`SABnzbd API rejected ${mode}`);
    return result;
  }
  // SABnzbd answers version without checking the key. Read the categories too, so a wrong key fails the test.
  async testConnection(){const result=await this.request('version');if(typeof result.version!=='string'||!result.version)throw new Error('SABnzbd version missing');await this.request('get_cats');return result;}
  // Settings / Download Clients stores the address of SABnzbd itself (optionally with a URL base);
  // the older connection file stores the full /api address. Accept both, as upstream appends api.
  apiUrl(){const url=new URL(this.config.baseUrl);const base=url.pathname.replace(/\/+$/,'');url.pathname=/\/api$/i.test(base)?base:base+'/api';url.hash='';return url;}
  slots(result,key){const rows=result?.[key]?.slots;if(!Array.isArray(rows))throw new Error(`Invalid SABnzbd ${key}`);return result[key];}
  async ensurePilotCategory(directory){
    const result=await this.request('get_cats');
    if(!(result.categories||[]).some(name=>String(name).toLowerCase()===this.category.toLowerCase()))await this.request('set_config',{section:'categories',name:this.category,dir:directory,pp:'2',script:'None',priority:'0'});
  }
  // The NZB content is uploaded, never passed as a URL, as upstream does: the indexer key stays out of the client.
  async submit(bytes,name,{recent=false}={}){return this.request('addfile',{nzbname:name,cat:this.category,pp:'2',script:'None',priority:this.priorityFor(recent)},bytes);}
  async queue(){return this.slots(await this.request('queue',{limit:'1000'}),'queue');}
  async history(){return this.slots(await this.request('history',{limit:'1000'}),'history');}
}

const decode=s=>s.replace(/^<!\[CDATA\[|\]\]>$/g,'').replace(/&amp;/g,'&').replace(/&quot;/g,'"').replace(/&#39;/g,"'").replace(/&lt;/g,'<').replace(/&gt;/g,'>');
export function parseNewznab(xml){
  if(/<error\b/i.test(xml)){const code=xml.match(/<error\b[^>]*code=["']([^"']+)["']/i)?.[1]||'unknown';throw new Error(`Newznab API error ${code}`);}
  if(!/<rss\b/i.test(xml)||!/<channel\b/i.test(xml))throw new Error('Unexpected Newznab response');
  return [...xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)].map(([,item])=>({
    title:decode(item.match(/<title>([\s\S]*?)<\/title>/i)?.[1]||''),
    guid:decode(item.match(/<guid\b[^>]*>([\s\S]*?)<\/guid>/i)?.[1]||''),
    downloadUrl:decode(item.match(/<enclosure\b[^>]*url="([^"]+)"/i)?.[1]||''),
    size:Number(item.match(/<enclosure\b[^>]*length="(\d+)"/i)?.[1]||0),
    publishDate:item.match(/<pubDate>(.*?)<\/pubDate>/i)?.[1]||null
  }));
}
export class NewznabClient {
  constructor(config,fetcher=fetch,parser=parseWithArr){this.config=config;this.fetcher=fetcher;this.parser=parser;}
  async search(query,{categories}={}){
    const url=new URL(this.config.baseUrl.replace(/\/$/,'')+'/'+(this.config.apiPath||'/api').replace(/^\//,''));
    // Books, magazines and ebooks unless the connection names its own categories.
    const chosen=Array.isArray(categories)&&categories.length?categories:this.config.categories,configured=Array.isArray(chosen)?chosen.filter(value=>Number.isSafeInteger(value)&&value>0&&value<1000000):[];
    const cat=(configured.length?[...new Set(configured)]:[7000,7010,7020]).join(','),pageSize=100,maxPages=query?3:1;
    // A full page means there may be more. Stop when a page is short or repeats rows (indexers that ignore offset).
    const releases=[],seen=new Set();let limited=false;
    for(let page=0;page<maxPages;page++){
      const params=new URLSearchParams({t:'search',cat,q:query,limit:String(pageSize)});if(page)params.set('offset',String(page*pageSize));params.set('apikey',this.config.apiKey);
      url.search=params;
      let rows;
      try{
        const response=await this.fetcher(url,{redirect:'error',signal:AbortSignal.timeout(30000)});
        if(!response.ok){await response.body?.cancel();throw new Error(`Newznab HTTP ${response.status}`);}
        rows=await this.parser((await readBoundedResponse(response,16*1024*1024)).toString('utf8'));
        if(!Array.isArray(rows))throw new Error('Unexpected Newznab response');
      }catch(error){if(!page)throw error;limited=true;break;} // Keep the pages already read.
      let added=0;
      for(const row of rows){const identity=String(row?.guid||row?.downloadUrl||row?.title);if(seen.has(identity))continue;seen.add(identity);releases.push(row);added++;}
      if(rows.length<pageSize||!added)break;
      if(page+1>=maxPages)limited=true;
    }
    releases.limited=limited;
    return releases;
  }
  async getNzb(release){
    const url=new URL(release.downloadUrl);
    if(url.origin!==new URL(this.config.baseUrl).origin)throw new Error('Untrusted NZB endpoint');
    const response=await this.fetcher(url,{redirect:'error',signal:AbortSignal.timeout(30000)});
    if(!response.ok)throw new Error(`NZB retrieval HTTP ${response.status}`);
    const bytes=await readBoundedResponse(response,16*1024*1024);
    if(bytes.length>16*1024*1024||!/<nzb\b/i.test(bytes.toString('utf8'))||/<error\b/i.test(bytes.toString('utf8')))throw new Error('Invalid NZB payload');
    return bytes;
  }
}
