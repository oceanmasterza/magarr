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
  async request(mode,params={},bytes=null){
    if(!['version','queue','history','get_cats','addfile','set_config'].includes(mode))throw new Error('SABnzbd operation not permitted');
    const fields={version:[],get_cats:[],queue:['start','limit','nzo_ids','search'],history:['start','limit','nzo_ids','search'],addfile:['nzbname','cat','pp','script','priority'],set_config:['section','name','dir','pp','script','priority']};
    if(!params||typeof params!=='object'||Array.isArray(params)||Object.keys(params).some(k=>!fields[mode].includes(k)))throw new Error('SABnzbd parameter not permitted');
    if(mode==='addfile'&&(params.cat!=='magarr-pilot'||params.pp!=='2'||params.script!=='None'||params.priority!=='0'))throw new Error('SAB submission must retain archives and disable scripts');
    if(bytes&&mode!=='addfile')throw new Error('Unexpected SAB request payload');
    if(mode==='set_config' && (params.section!=='categories'||params.name!=='magarr-pilot'||params.pp!=='2'||params.script!=='None'))throw new Error('Only the non-destructive pilot category may be configured');
    if(['queue','history'].includes(mode)&&Object.keys(params).some(k=>!['start','limit','nzo_ids','search'].includes(k)))throw new Error('Only read-only queue/history queries allowed');
    const url=new URL(this.config.baseUrl);url.search=new URLSearchParams({mode,output:'json',apikey:this.config.apiKey,...params});
    let body;if(mode==='addfile'){if(!bytes)throw new Error('NZB required');body=new FormData();body.set('name',new Blob([bytes],{type:'application/x-nzb'}),'magarr.nzb');}
    const response=await this.fetcher(url,{method:body?'POST':'GET',body,redirect:'error',signal:AbortSignal.timeout(30000)});
    if(!response.ok)throw new Error(`SABnzbd HTTP ${response.status}`);
    const result=JSON.parse((await readBoundedResponse(response,16*1024*1024)).toString('utf8'));if(!result||typeof result!=='object'||Array.isArray(result)||result.status===false||result.error)throw new Error(`SABnzbd API rejected ${mode}`);
    return result;
  }
  async ensurePilotCategory(directory){
    const result=await this.request('get_cats');
    if(!(result.categories||[]).includes('magarr-pilot'))await this.request('set_config',{section:'categories',name:'magarr-pilot',dir:directory,pp:'2',script:'None',priority:'0'});
  }
  async submit(bytes,name){return this.request('addfile',{nzbname:name,cat:'magarr-pilot',pp:'2',script:'None',priority:'0'},bytes);}
  async queue(){return (await this.request('queue',{limit:'1000'})).queue;}
  async history(){return (await this.request('history',{limit:'1000'})).history;}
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
  async search(query){
    const url=new URL(this.config.baseUrl.replace(/\/$/,'')+'/'+(this.config.apiPath||'/api').replace(/^\//,''));
    url.search=new URLSearchParams({t:'search',cat:'7000',q:query,limit:'100',apikey:this.config.apiKey});
    const response=await this.fetcher(url,{redirect:'error',signal:AbortSignal.timeout(30000)});
    if(!response.ok)throw new Error(`Newznab HTTP ${response.status}`);
    return this.parser((await readBoundedResponse(response,16*1024*1024)).toString('utf8'));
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
