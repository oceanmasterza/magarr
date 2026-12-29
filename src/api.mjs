import {LocalCatalogueSearch} from './local-catalogue-search.mjs';
import {SourceSearch} from './source-search.mjs';
import {systemHealth,failingSources} from './system-health.mjs';
import {tagUsage,refuseRemovingUsedTags} from './tag-usage.mjs';
import {recoveryNotices} from './store-recovery.mjs';
import {dataFolderSpace} from './folder-space.mjs';
import {childRecords} from './metadata-store.mjs';
import {profileReferences} from './profile-references.mjs';
import {exportMagazineCalendar,calendarDays} from './calendar-export.mjs';
import {MagazineDelete} from './magazine-delete.mjs';
import {completedTitle} from './metadata-completion.mjs';
import {metadataCoverage} from './metadata-coverage.mjs';
import http from 'node:http';
import {pipeline} from 'node:stream/promises';
import https from 'node:https';
import {TagStore} from './tags.mjs';
import {exportCustomFormats,importCustomFormats} from './custom-format-transfer.mjs';
import {uiHostSettings} from './ui-host-settings.mjs';
import {requestOrigin,clientAddress} from './network-policy.mjs';
import {StaticAsset,deploymentVersion,entityTag,matchesTag,sendJson} from './http-responses.mjs';
import {allowedMethods} from './api-routes.mjs';
import {describeFailure} from './lifecycle.mjs';
import {timingSafeEqual} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {SerialLookup} from './serial-lookup.mjs';
import {matchIndex} from './telegram-matches.mjs';
import {buildBacklog} from './backlog.mjs';
import {upgradeBaselineQuality} from './upgrade-plan.mjs';
import {qualityCutoffStatus} from './quality.mjs';
import {exportCatalogue} from './catalogue-export.mjs';
import {importCatalogue} from './catalogue-import.mjs';
import {addPublication,addIssue,addEdition} from './catalogue-editor.mjs';
import {jobDiagnostics,removableJob} from './job-diagnostics.mjs';import {failTorrentJob} from './failed-downloads.mjs';
import {namingPreview} from './naming-preview.mjs';
import {readSessionCookie,sessionCookie,clearSessionCookie} from './sessions.mjs';
import {readQualityDefinitions, saveQualityDefinitions} from './quality-definitions.mjs';
import {fileDateForIssue} from './file-date-lookup.mjs';

function equalToken(actual,expected) {
  const a=Buffer.from(actual||''),b=Buffer.from(expected);
  return a.length===b.length&&timingSafeEqual(a,b);
}
function fail(status,code){return Object.assign(new Error(code),{status,code});}
// Reject a missing or malformed issue selection as a client error before it reaches the store.
function issueSelection(ids){if(!Array.isArray(ids)||!ids.length||ids.length>100||ids.some(id=>typeof id!=='string'||!id||id.length>128)||new Set(ids).size!==ids.length)throw fail(400,'invalid_issue_selection');return ids;}
// A media type is case-insensitive and may be followed by spaces and parameters.
const isJson=req=>String(req.headers['content-type']||'').split(';')[0].trim().toLowerCase()==='application/json';
// Code that walks a value calls itself once per level, so a value nested without limit would end in a stack overflow.
function nestedBeyond(value,limit){
  const pending=[[value,1]];
  while(pending.length){const [item,depth]=pending.pop();if(!item||typeof item!=='object')continue;if(depth>limit)return true;for(const child of Array.isArray(item)?item:Object.values(item))pending.push([child,depth+1]);}
  return false;
}
// The code of an error is lower-case words joined by underscores. A module that set a phrase instead gets a code made
// from that phrase, and the phrase itself goes out as the message.
function errorBody(code,error){
  let text;try{text=typeof code==='string'?code:'';}catch{text='';}
  if(/^[a-z0-9]+(?:_[a-z0-9]+)*$/.test(text)&&text.length<=80)return {error:text};
  // A code written as a sentence becomes a code a program can compare, and the sentence goes along as the message.
  const made=/^[^\x00-\x1f\x7f]{1,120}$/.test(text)?text.toLowerCase().replace(/[^a-z0-9]+/g,'_').replace(/^_+|_+$/g,'').slice(0,80):'';
  if(made)return {error:made,message:text};
  const phrase=plainPhrase(error);
  return phrase?{error:'request_failed',message:phrase}:{error:'request_failed'};
}
// The message of an error a module raised itself, when it is a few plain words. A message of the runtime, or one with
// a path, an address or a value in it, is not one.
function plainPhrase(error){
  try{return error?.constructor===Error&&typeof error.message==='string'&&/^[A-Za-z][A-Za-z ,'-]{2,59}$/.test(error.message)?error.message:'';}catch{return '';}
}
// An answer sent while a body is still arriving is lost if the connection closes at once: the caller is still writing
// and never reads it. The answer says that the connection closes, the sending side closes after it, and what still
// arrives is thrown away for a short while before the connection ends.
// A body that stopped arriving has nothing left to wait for, so that connection ends with the answer.
function abandon(req,res,stalled){
  if(!res.once)return void queueMicrotask(()=>req.destroy());
  res.setHeader('Connection','close');
  const socket=req.socket;if(stalled||!socket)return;
  let seen=0;const end=()=>{clearTimeout(timer);socket.destroy();};
  const timer=setTimeout(end,Math.min(10000,socket.server?.bodyTimeoutMs??10000));timer.unref();
  // Node destroys the connection when an answer that closes it is out. Here it only stops sending.
  socket.destroySoon=()=>{socket.end();};
  req.on('data',chunk=>{seen+=chunk.length;if(seen>64*1024*1024)end();});
  socket.once('close',()=>clearTimeout(timer));
}
// The request target is a path, or a full address when a forward proxy passed the request on.
function requestUrl(req){try{return new URL(req.url.startsWith('/')?'http://127.0.0.1'+req.url:req.url);}catch{throw fail(400,'invalid_url');}}
// A body arrives once. A route that asks for it a second time gets the same answer, not an empty body or an endless wait.
const bodies=new WeakMap();
// The editions and issues of one magazine.
function publicationScope(metadata,publicationId){
  const editionIds=childRecords(metadata,'edition',[publicationId]).map(edition=>edition.id);
  return {editionIds,issueIds:editionIds.length?childRecords(metadata,'issue',editionIds).map(issue=>issue.id):[]};
}
function body(req,maxBytes=65536) {
  if(!bodies.has(req)){const reading=readBody(req,maxBytes);reading.catch(()=>{});bodies.set(req,reading);}
  return bodies.get(req);
}
async function readBody(req,maxBytes) {
  if(!isJson(req))throw fail(415,'json_required');
  if(Number(req.headers['content-length'])>maxBytes)throw fail(413,'body_too_large');
  let size=0;const chunks=[];
  // Only a restore upload may take minutes. Anything else, including a sign-in attempt, has to arrive promptly.
  // The wait ends with an answer, not with a closed connection, so the caller learns why.
  let expire;const expired=new Promise((_,reject)=>{expire=reject;});expired.catch(()=>{});
  const timer=maxBytes<=1048576?setTimeout(()=>expire(fail(408,'body_timeout')),req.socket?.server?.bodyTimeoutMs??30000):null;timer?.unref();
  // Leaving a loop over the request would close the connection before the caller could be told that its body is too large.
  const read=new Promise((resolve,reject)=>{
    req.on('data',chunk=>{size+=chunk.length;if(size>maxBytes){chunks.length=0;reject(fail(413,'body_too_large'));}else chunks.push(chunk);});
    req.once('end',resolve);req.once('error',reject);req.once('close',()=>reject(Object.assign(new Error('Request aborted'),{code:'ECONNRESET'})));
  });read.catch(()=>{});
  try{await Promise.race([read,expired]);}finally{clearTimeout(timer);}
  try {const value=JSON.parse(Buffer.concat(chunks).toString('utf8'));if(!value||Array.isArray(value)||typeof value!=='object'||nestedBeyond(value,64))throw 0;return value;}catch{throw fail(400,'invalid_json');}
}
export function createApi({indexerRegistry=null,sourceHealth=null,connectionChecks=null,metadataServer,plugins,coverRecognition,metadata,jobs,profiles,search,acquisition,monitors,manualImporter,publisherRefresh,connectionCheck,telegram,connect,rss,importLists,systemLog,libraryScan,delayProfiles,outboundProxy,metadataReconciliation,discoveryProviders,catalogueService,publicationDiscovery,addTitleSearch=null,publicationIssues,magazineIdentity,magazineMetadata,magazineAdd,magazineAddWorkflow,rootFolders,downloadProgress,taskCommands,acquisitionHistory,libraryReorganize,libraryFiles=null,libraryRename=null,sourcePolicy,downloadClients,packs,metadataCache,directDownloads,directFeeds,ircDownloads,relayDownloads,opds,shutdown,restart,sessions,passwordAuth,settings,uiSettings,covers,updates,logFiles=null,token,tokenStore,tlsOptions=null,webRoot=new URL('../web/',import.meta.url)}) {
  if(typeof token!=='string'||token.length<32)throw new Error('A strong local API token is required');
  const serialLookup=new SerialLookup(magazineIdentity);
  const localCatalogueSearch = new LocalCatalogueSearch(catalogueService?.db);
  const sources = new SourceSearch({discoveryProviders,search});
  const withTelegram = new SourceSearch({discoveryProviders,telegram,search});
  const sourceSearch = {run: input => (plugins && !plugins.enabled('telegram') ? sources : withTelegram).run(input)};
  const tags=metadata?.db?new TagStore(metadata):null;
  const magazineDelete=metadata?.db&&jobs?.save?new MagazineDelete({metadata,jobs,monitors,tags,rootFolders,libraryRoot:settings?.libraryRoot,downloadRoot:settings?.downloadRoot}):null;
  const currentToken=()=>tokenStore?.value||token;
  const sessionKey=()=>passwordAuth?.sessionKey(currentToken())||currentToken();
  const {urlBase,instanceName}=uiHostSettings(settings);
  const escapeHtml=value=>value.replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll('<','&lt;').replaceAll('>','&gt;');
  // Keep the page and the loaded API code on the same deployment until restart.
  // Reading edited files per request can expose a new login UI to an older server.
  const assets={'/bulk-import.js':['bulk-import.js','text/javascript'],'/source-search.js':['source-search.js','text/javascript'],'/relay-downloads.js':['relay-downloads.js','text/javascript'],'/poster-select.js':['poster-select.js','text/javascript'],'/queue-rows.js':['queue-rows.js','text/javascript'],'/header-search-add.js':['header-search-add.js','text/javascript'],'/extra-file-settings.js':['extra-file-settings.js','text/javascript'],'/year-group-actions.js':['year-group-actions.js','text/javascript'],'/library-watch-settings.js':['library-watch-settings.js','text/javascript'],'/queue-lifecycle.js':['queue-lifecycle.js','text/javascript'],'/bulk-library-options.js':['bulk-library-options.js','text/javascript'],'/release-results.js':['release-results.js','text/javascript'],'/magarr-logo.png':['magarr-logo.png','image/png'],'/magarr-icon.png':['magarr-icon.png','image/png'],'/pack-review.js':['pack-review.js','text/javascript'],'/connect-settings.js':['connect-settings.js','text/javascript'],'/download-client-settings.js':['download-client-settings.js','text/javascript'],'/indexer-settings.js':['indexer-settings.js','text/javascript'],'/issue-kind-controls.js':['issue-kind-controls.js','text/javascript'],'/import-list-settings.js':['import-list-settings.js','text/javascript'],'/publication-actions.js':['publication-actions.js','text/javascript'],'/library-reorganize.js':['library-reorganize.js','text/javascript'],'/api-errors.js':['api-errors.js','text/javascript'],'/acquisition-history.js':['acquisition-history.js','text/javascript'],'/task-commands.js':['task-commands.js','text/javascript'],'/table-preferences.js':['table-preferences.js','text/javascript'],'/calendar-options.js':['calendar-options.js','text/javascript'],'/issue-actions.js':['issue-actions.js','text/javascript'],'/magazine-add-recovery.js':['magazine-add-recovery.js','text/javascript'],'/download-progress.js':['download-progress.js','text/javascript'],'/quality-order.js':['quality-order.js','text/javascript'],'/root-folders.js':['root-folders.js','text/javascript'],'/magazine-add.js':['magazine-add.js','text/javascript'],'/auth-ui.js':['auth-ui.js','text/javascript'],'/metadata-sources.js':['metadata-sources.js','text/javascript'],'/irc-downloads.js':['irc-downloads.js','text/javascript'],'/magazine-search.mjs':['magazine-search.mjs','text/javascript'],'/title-results.js':['title-results.js','text/javascript'],'/import-issue-choices.js':['import-issue-choices.js','text/javascript'],'/direct-feeds.js':['direct-feeds.js','text/javascript'],'/opds.js':['opds.js','text/javascript'],'/metadata-editor.js':['metadata-editor.js','text/javascript'],'/discovery-providers.js':['discovery-providers.js','text/javascript'],'/direct-downloads.js':['direct-downloads.js','text/javascript'],'/':['index.html','text/html'],'/app.js':['app.js','text/javascript'],'/telegram.js':['telegram.js','text/javascript'],'/calendar.mjs':['calendar.mjs','text/javascript'],'/display-preferences.mjs':['display-preferences.mjs','text/javascript'],'/style.css':['style.css','text/css']};
  assets['/api-client.js']=['api-client.js','text/javascript'];
  assets['/queue-import.js']=['queue-import.js','text/javascript'];
  assets['/manual-import-preview.js']=['manual-import-preview.js','text/javascript'];
  assets['/import-run.js']=['import-run.js','text/javascript'];assets['/library-scan-text.js']=['library-scan-text.js','text/javascript'];assets['/library-files.js']=['library-files.js','text/javascript'];
  assets['/cover-recognition.js']=['cover-recognition.js','text/javascript'];
  assets['/import-recognition.js']=['import-recognition.js','text/javascript'];
  assets['/wanted-issues.js']=['wanted-issues.js','text/javascript'];
  assets['/issue-order.mjs']=['issue-order.mjs','text/javascript'];
  assets['/calendar-link.js']=['calendar-link.js','text/javascript'];
  assets['/magazine-details.js']=['magazine-details.js','text/javascript'];
  assets['/magazine-index.js']=['magazine-index.js','text/javascript'];
  assets['/log-files.js']=['log-files.js','text/javascript'];
  assets['/backup-names.mjs']=['backup-names.mjs','text/javascript'];
  assets['/magazine-add-form.js']=['magazine-add-form.js','text/javascript'];
  assets['/folder-browser.js']=['folder-browser.js','text/javascript'];
  assets['/form-controls.js']=['form-controls.js','text/javascript'];
  assets['/media-management.js']=['media-management.js','text/javascript'];
  assets['/import-errors.js']=['import-errors.js','text/javascript'];
  assets['/quality-profiles.js']=['quality-profiles.js','text/javascript'];
  assets['/quality-definitions.js']=['quality-definitions.js','text/javascript'];
  assets['/custom-formats.js']=['custom-formats.js','text/javascript'];
  assets['/metadata-settings.js']=['metadata-settings.js','text/javascript'];
  assets['/ui-settings.js']=['ui-settings.js','text/javascript'];
  assets['/settings-errors.js']=['settings-errors.js','text/javascript'];assets['/settings-cards.js']=['settings-cards.js','text/javascript'];assets['/tag-settings.js']=['tag-settings.js','text/javascript'];assets['/general-settings.js']=['general-settings.js','text/javascript'];assets['/backups-page.js']=['backups-page.js','text/javascript'];assets['/record-names.js']=['record-names.js','text/javascript'];
  assets['/magazine-search.css']=['magazine-search.css','text/css'];
  const contentByPath=new Map(Object.entries(assets).map(([route,[name]])=>[route,readFileSync(new URL(name,webRoot))]));
  contentByPath.set('/',Buffer.from(contentByPath.get('/').toString('utf8').replace('<head>','<head><meta name="magarr-base" content="'+urlBase+'"><meta name="magarr-instance" content="'+escapeHtml(instanceName)+'">').replaceAll('href="/','href="'+urlBase+'/').replaceAll('src="/','src="'+urlBase+'/')));
  // The page names its scripts and styles under this deployment's version, and modules import each other relatively,
  // so a browser keeps them without asking again and a new deployment is a new set of addresses. The page itself stays
  // no-store, which also keeps signed-in screens out of the browser's back/forward cache.
  const versionPrefix='/v-'+deploymentVersion(contentByPath.values());
  contentByPath.set('/',Buffer.from(contentByPath.get('/').toString('utf8').replace(/((?:href|src)=")([^"]*)(\/[\w-]+\.(?:js|css)")/g,(_,start,base,file)=>start+base+versionPrefix+file)));
  const assetByPath=new Map([...contentByPath].map(([route,content])=>[route,new StaticAsset(assets[route][1],content)]));
  const failures={minute:0,count:0};
  // System → Status and the On Health Issue / On Health Restored notifications read the same report.
  const healthReport=async()=>{const [info,roots,dataFolder]=await Promise.all([uiSettings.system(),rootFolders?rootFolders.status():Promise.resolve({items:[]}),uiSettings.root?dataFolderSpace(uiSettings.root):null]);return systemHealth({dataFolder,recovered:uiSettings.root?recoveryNotices(uiSettings.root):[],damagedRecords:metadata?.damagedRecords?.().length||0,roots:roots.items,disks:info.disks,jobs:jobs?.all()||[],clients:downloadClients?.status().items||[],tasks:taskCommands?.list().items||[],additions:magazineAddWorkflow?.status().attention||[],profileCount:profiles?.list().length||0,minimumFreeSpaceMiB:settings?.minimumFreeSpaceMiB||0,pdfInspector:settings&&'pdfinfo' in settings?Boolean(settings.pdfinfo):undefined,failingConnections:connect?.failing?.()||[],titleServer:metadataServer?.lastState?.(),failingClients:failingSources({health:sourceHealth?.clients,prefix:'client:',names:Object.fromEntries((downloadClients?.status().items||[]).map(item=>[item.id,item.name]))}),failingIndexers:failingSources({health:sourceHealth?.indexers,prefix:'indexer:',names:{...indexerRegistry?.names(),prowlarr:'Prowlarr'}}),noDownloadClient:!!downloadClients&&!!sourceHealth&&!downloadClients.status().items.some(item=>item.enabled),noIndexer:!!indexerRegistry&&!indexerRegistry.status().items.length&&!connectionCheck?.connections?.configured?.includes('prowlarr')});};
  if(connect&&uiSettings&&!connect.health)connect.health=healthReport;
  const server=(tlsOptions?handler=>https.createServer(tlsOptions,handler):handler=>http.createServer(handler))(async(req,res)=>{
    let pathname='';
    const send=(status,value)=>sendJson(req,res,status,value,pathname);
    // A connection that was busy when the server began closing would otherwise stay open, and hold up the shutdown, until it idles out.
    res.once?.('finish',()=>{if(!server.listening)req.socket?.destroySoon();});
    try {
      // Reject DNS rebinding and cross-origin browser requests even with a valid token.
      const port=req.socket.localPort||server.address()?.port;
      const {origin,secure}=requestOrigin(req,port,settings);
      const url=requestUrl(req);
      if(urlBase){
        if(url.pathname==='/'||url.pathname===urlBase){res.writeHead(308,{Location:urlBase+'/','Cache-Control':'no-store'});return res.end();}
        if(!url.pathname.startsWith(urlBase+'/'))throw fail(404,'not_found');
        url.pathname=url.pathname.slice(urlBase.length);
      }
      pathname=url.pathname;
      const versioned=/^\/v-[\w-]+(\/[\w.-]+)$/.exec(url.pathname),asset=assetByPath.get(versioned?versioned[1]:url.pathname);
      if(asset&&['GET','HEAD'].includes(req.method)) {
        return await asset.send(req,res,{...(versioned&&url.pathname.startsWith(versionPrefix+'/')?{'Cache-Control':'public, max-age=31536000, immutable'}:url.pathname==='/'?{'Cache-Control':'no-store'}:{}),'X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"});
      }
      // HEAD is GET without the body. Node leaves the body out by itself, so every GET route answers HEAD as well.
      const head=req.method==='HEAD';if(head)req.method='GET';
      // Public static assets may be opened from another site or the browser extension.
      // Cross-site API requests remain forbidden even if they carry a valid token.
      if(req.headers['sec-fetch-site']==='cross-site')throw fail(403,'cross_site_request');
      const sendCalendar=()=>{const result=exportMagazineCalendar({metadata,monitors,basis:url.searchParams.get('basis')||'cover',includeUnmonitored:(url.searchParams.get('includeUnmonitored')??url.searchParams.get('unmonitored'))!=='false',pastDays:calendarDays(url.searchParams.get('pastDays')),futureDays:calendarDays(url.searchParams.get('futureDays'))});res.writeHead(200,{'Content-Type':'text/calendar; charset=utf-8','Content-Disposition':'attachment; filename="magarr-calendar.ics"','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-Magarr-Event-Count':String(result.eventCount)});return res.end(result.text);};
      // A calendar app cannot sign in, so its feed address carries the API key, as Sonarr's iCal link does.
      // Only this read-only feed accepts a key in the address.
      if(req.method==='GET'&&url.pathname==='/feed/v1/calendar/magarr.ics'){if(!equalToken(url.searchParams.get('apikey'),currentToken()))throw fail(401,'authentication_required');return sendCalendar();}
      const bearer=equalToken(req.headers.authorization,`Bearer ${currentToken()}`),cookieValue=readSessionCookie(req.headers.cookie,port);
      const finishAuthentication=()=>{sessions.revokeAll();const created=sessions.create(sessionKey());res.setHeader('Set-Cookie',sessionCookie(port,created.value,created.expiresAt,secure,urlBase));return send(200,{authenticated:true,expiresAt:created.expiresAt});};
      if(req.method==='GET'&&url.pathname==='/api/v1/auth/options')return send(200,passwordAuth?.options?.()||{passwordEnabled:!!passwordAuth?.settings().enabled,setupRequired:false});
      if(req.method==='POST'&&passwordAuth&&sessions&&['/api/v1/auth/setup','/api/v1/auth/recovery/request','/api/v1/auth/recovery/complete'].includes(url.pathname)){
        if(req.headers.origin!==origin)throw fail(403,'invalid_origin');
        if(url.pathname==='/api/v1/auth/setup'){
          const peer=req.socket.remoteAddress?.replace(/^::ffff:/,''),local=['127.0.0.1','::1'].includes(peer)&&['127.0.0.1:'+port,'localhost:'+port].includes(String(req.headers.host||'').toLowerCase())&&!(settings?.trustedProxies||[]).includes(peer)&&!req.headers['x-forwarded-for']&&!req.headers['x-forwarded-host'];
          if(!local&&!bearer&&!sessions.validate(cookieValue,sessionKey()))throw fail(403,'local_setup_required');
          await passwordAuth.setup(await body(req));return finishAuthentication();
        }
        if(url.pathname.endsWith('/request')){await body(req);return send(200,await passwordAuth.requestRecovery(clientAddress(req,settings)));}
        await passwordAuth.completeRecovery(await body(req),clientAddress(req,settings));return finishAuthentication();
      }
      if(req.method==='POST'&&url.pathname==='/api/v1/auth/login'&&passwordAuth&&sessions){
        if(req.headers.origin!==origin)throw fail(403,'invalid_origin');
        if(!await passwordAuth.verify(await body(req),clientAddress(req,settings)))throw fail(401,'authentication_required');
        const session=sessions.create(sessionKey());res.setHeader('Set-Cookie',sessionCookie(port,session.value,session.expiresAt,secure,urlBase));return send(200,{authenticated:true,expiresAt:session.expiresAt});
      }
      
      if(req.method==='POST'&&url.pathname==='/api/v1/session'&&sessions){
        if(!bearer)throw fail(401,'authentication_required');
        sessions.revoke(cookieValue);const session=sessions.create(sessionKey());res.setHeader('Set-Cookie',sessionCookie(port,session.value,session.expiresAt,secure,urlBase));return send(200,{authenticated:true,expiresAt:session.expiresAt});
      }
      const session=!bearer&&sessions?sessions.validate(cookieValue,sessionKey()):null;
      if(!bearer&&!session)throw fail(401,'authentication_required');
      // Cookies are not port-scoped. Require exact Origin on every cookie-authenticated mutation.
      if(!bearer&&!['GET','HEAD','OPTIONS'].includes(req.method)&&req.headers.origin!==origin)throw fail(403,'session_origin_required');
      // A known address asked with a method it does not take is 405 with the list of methods it does take, never 404.
      const allowed=allowedMethods(url.pathname);
      if(req.method==='OPTIONS'){if(!allowed)throw fail(404,'not_found');res.writeHead(204,{Allow:allowed.join(', ')+', OPTIONS','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});return res.end();}
      if(allowed&&!allowed.includes(req.method))throw fail(405,'method_not_allowed');
      if(plugins){
        if(url.pathname==='/api/v1/plugins' && req.method==='GET')return send(200,plugins.status());
        const match=url.pathname.match(/^\/api\/v1\/plugins\/(relay|telegram)$/);
        if(match && req.method==='PUT')return send(200,await plugins.set(match[1],(await body(req))?.enabled));
        if(url.pathname.startsWith('/api/v1/telegram/')&&!plugins.enabled('telegram'))throw fail(403,'telegram_plugin_disabled');
        if(url.pathname.startsWith('/api/v1/relay-downloads')&&!plugins.enabled('relay')&&!/^\/api\/v1\/relay-downloads\/relay-[a-f0-9-]{36}\/remove$/.test(url.pathname))throw fail(403,'relay_plugin_disabled');
      }
      if(url.pathname==='/api/v1/session'&&sessions){
        if(req.method==='GET')return send(200,{authenticated:true,expiresAt:session?.expiresAt||null});
        if(req.method==='DELETE'){sessions.revoke(cookieValue);res.setHeader('Set-Cookie',clearSessionCookie(port,urlBase));return send(200,{authenticated:false});}
      }
      try{systemLog?.record('debug','api-request',{operation:['GET','HEAD'].includes(req.method)?'read':'write'});}catch{}
      if(req.method==='GET'&&url.pathname==='/api/v1/calendar.ics')return sendCalendar();
      if(req.method==='GET'&&url.pathname==='/api/v1/acquisition-history'&&acquisitionHistory)return send(200,acquisitionHistory.list({eventType:url.searchParams.get('eventType')||'all',publicationId:url.searchParams.get('publicationId')||'',cursor:url.searchParams.get('cursor'),pageSize:Number(url.searchParams.get('pageSize')||50)}));
      if(url.pathname==='/api/v1/packs/settings'&&packs){if(req.method==='GET')return send(200,packs.settings());if(req.method==='PUT')return send(200,packs.saveSettings(await body(req)));throw fail(405,'method_not_allowed');}
      const packMethod=new Map([['/api/v1/packs/preview','preview'],['/api/v1/packs/grab','grab'],['/api/v1/packs/inventory','inventory'],['/api/v1/packs/preview-imports','previewImports'],['/api/v1/packs/import','importReviewed']]).get(url.pathname);if(packMethod&&packs){if(req.method!=='POST')throw fail(405,'method_not_allowed');const input=await body(req,256*1024);if(packMethod==='inventory'&&typeof input.parentId!=='string')throw fail(409,'pack_not_ready');return send(200,await packs[packMethod](input));}
      if(url.pathname==='/api/v1/download-client-instances'&&downloadClients){
        const present=state=>({...state,torrentRetention:'forever',items:state.items.map(item=>
          item.removeCompleted===true?{...item,removeCompleted:false}:item)});
        if(req.method==='GET')return send(200,present(downloadClients.status()));
        if(req.method==='PUT'){
          const input=await body(req,512*1024);
          if(Array.isArray(input.items)&&input.items.some(item=>item?.removeCompleted===true))throw fail(400,'torrent_retention_required');
          return send(200,present(await downloadClients.save(input)));
        }
        throw fail(405,'method_not_allowed');
      }
      if(req.method==='POST'&&url.pathname==='/api/v1/download-client-instances/test'&&downloadClients){const input=await body(req,64*1024);return send(200,await downloadClients.test(input.item&&typeof input.item==='object'?{item:input.item}:input.id));}
      if(url.pathname==='/api/v1/indexer-instances'&&indexerRegistry){if(req.method==='GET')return send(200,indexerRegistry.status());if(req.method==='PUT')return send(200,await indexerRegistry.save(await body(req,512*1024)));throw fail(405,'method_not_allowed');}
      if(req.method==='POST'&&url.pathname==='/api/v1/indexer-instances/test'&&indexerRegistry){const input=await body(req,64*1024);return send(200,input.prowlarr&&typeof input.prowlarr==='object'?await indexerRegistry.testProwlarr(input.prowlarr):await indexerRegistry.test(input.item&&typeof input.item==='object'?{item:input.item}:input.id));}
      if(url.pathname==='/api/v1/source-policy'&&sourcePolicy){if(req.method==='GET')return send(200,sourcePolicy.settings());if(req.method==='PUT')return send(200,sourcePolicy.save(await body(req)));throw fail(405,'method_not_allowed');}
      if(req.method==='GET'&&url.pathname==='/api/v1/tasks'&&taskCommands)return send(200,taskCommands.list());
      if(req.method==='POST'&&url.pathname==='/api/v1/tasks/run'&&taskCommands)return send(200,await taskCommands.run((await body(req)).id));
      if(req.method==='POST'&&url.pathname==='/api/v1/file-date'&&metadata&&jobs)return send(200,await fileDateForIssue({metadata,jobs,issueId:(await body(req)).issueId}));
      if(req.method==='GET'&&url.pathname==='/api/v1/magazine-add/status'&&magazineAddWorkflow)return send(200,magazineAddWorkflow.status());
      if(req.method==='POST'&&url.pathname==='/api/v1/magazine-add/retry'&&magazineAddWorkflow){const input=await body(req);return send(202,magazineAddWorkflow.requeue(input.draftId,{confirmed:input.confirmed}));}
      if(req.method==='GET'&&url.pathname==='/api/v1/download-progress'&&downloadProgress)return send(200,await downloadProgress.status());
      if(req.method==='POST'&&url.pathname==='/api/v1/shutdown'&&shutdown){send(200,{stopping:true});setImmediate(shutdown);return;}
      if(req.method==='POST'&&url.pathname==='/api/v1/system/restart'&&restart){send(200,{restarting:true});setImmediate(restart);return;}
      if(url.pathname==='/api/v1/opds/settings'&&opds){if(req.method==='GET')return send(200,opds.status());if(req.method==='PUT')return send(200,await opds.save(await body(req)));throw fail(405,'method_not_allowed');}
      if(url.pathname==='/api/v1/opds'&&opds&&req.method==='GET'){
        const xml=opds.catalogue({basePath:urlBase,page:Number(url.searchParams.get('page')||1),limit:25});res.writeHead(200,{'Content-Type':'application/atom+xml;profile=opds-catalog;kind=acquisition; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'"});return res.end(xml);
      }
      if(url.pathname.startsWith('/api/v1/opds/files/')&&opds&&req.method==='GET'){
        const file=await opds.openFile(url.pathname.slice('/api/v1/opds/files/'.length));res.writeHead(200,{'Content-Type':file.mime,'Content-Length':file.size,'Content-Disposition':"attachment; filename*=UTF-8''"+encodeURIComponent(file.filename),'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'"});
        // pipeline() never settles for a response whose client left while the file was being opened.
        if(res.destroyed||head){file.stream.destroy();return void res.end();}
        try{await pipeline(file.stream,res);}catch{res.destroy();}return;
      }
      if(url.pathname.startsWith('/api/v1/metadata-reconciliation/')&&metadataReconciliation){
        const action=url.pathname.slice('/api/v1/metadata-reconciliation/'.length);
        if(action==='inspect'&&req.method==='GET')return send(200,metadataReconciliation.inspect(url.searchParams.get('kind'),url.searchParams.get('id')));
        if(['preview','apply','edit','archive'].includes(action)&&req.method==='POST')return send(200,await metadataReconciliation[action](await body(req)));
        throw fail(405,'method_not_allowed');
      }
      if(relayDownloads&&url.pathname==='/api/v1/relay-downloads'&&req.method==='GET')return send(200,relayDownloads.status());
      if(relayDownloads&&url.pathname.startsWith('/api/v1/relay-downloads/')){const action=url.pathname.slice('/api/v1/relay-downloads/'.length);if(action==='network'&&req.method==='POST')return send(200,relayDownloads.integrated().saveNetwork(await body(req)));if(action==='connect'&&req.method==='POST')return send(200,await relayDownloads.integrated().connect((await body(req)).id));if(action==='dcc'&&req.method==='GET')return send(200,relayDownloads.integrated().dccSettings());if(action==='dcc'&&req.method==='PUT')return send(200,relayDownloads.integrated().saveDccSettings(await body(req)));if(action==='settings'&&req.method==='PUT')return send(200,await relayDownloads.save(await body(req)));if(action==='queue'&&req.method==='POST')return send(202,await relayDownloads.queue(await body(req)));if(action==='test'&&req.method==='POST')return send(200,await relayDownloads.test());const m=action.match(/^(relay-[a-f0-9-]{36})\/(pause|resume|cancel|retry|remove)$/);if(m&&req.method==='POST')return send(200,await(m[2]==='remove'?relayDownloads.remove(m[1]):relayDownloads.action(m[1],m[2])));throw fail(404,'not_found');}
      if(url.pathname==='/api/v1/irc-downloads'&&ircDownloads&&req.method==='GET')return send(200,ircDownloads.status());
      if(url.pathname==='/api/v1/irc-downloads/settings'&&ircDownloads&&req.method==='PUT')return send(200,await ircDownloads.save(await body(req)));
      if(url.pathname==='/api/v1/irc-downloads/search'&&ircDownloads&&req.method==='POST')return send(200,await ircDownloads.search(await body(req)));
      if(url.pathname==='/api/v1/irc-downloads/queue'&&ircDownloads&&req.method==='POST')return send(202,await ircDownloads.queue(await body(req)));
      if(url.pathname.startsWith('/api/v1/irc-downloads/')&&ircDownloads&&req.method==='POST'){const match=url.pathname.match(/^\/api\/v1\/irc-downloads\/(irc-[a-f0-9-]{36})\/(cancel|retry|import|remove)$/);if(!match)throw fail(404,'not_found');const payload=await body(req);return send(200,await(match[2]==='import'?ircDownloads.import({...payload,id:match[1]}):ircDownloads[match[2]](match[1])));}
      if(url.pathname==='/api/v1/direct-feeds'&&directFeeds){if(req.method==='GET')return send(200,directFeeds.status());if(req.method==='PUT')return send(200,await directFeeds.save(await body(req)));throw fail(405,'method_not_allowed');}
      if(url.pathname.startsWith('/api/v1/direct-feeds/')&&directFeeds&&req.method==='POST'){const match=url.pathname.match(/^\/api\/v1\/direct-feeds\/([a-zA-Z0-9-]{1,64})\/preview$/);if(!match)throw fail(404,'not_found');await body(req);return send(200,await directFeeds.refresh(match[1]));}
      if(url.pathname==='/api/v1/direct-downloads'&&directDownloads&&req.method==='GET')return send(200,directDownloads.status());
      if(url.pathname==='/api/v1/direct-downloads/settings'&&directDownloads&&req.method==='PUT')return send(200,await directDownloads.save(await body(req)));
      if(url.pathname==='/api/v1/direct-downloads/queue'&&directDownloads&&req.method==='POST')return send(202,await directDownloads.queue(await body(req)));
      if(url.pathname.startsWith('/api/v1/direct-downloads/')&&directDownloads&&req.method==='POST'){
        const match=url.pathname.match(/^\/api\/v1\/direct-downloads\/(direct-[a-f0-9-]{36})\/(cancel|retry|import|resume|remove)$/);
        if(!match)throw fail(404,'not_found');const payload=await body(req);return send(200,await(match[2]==='import'?directDownloads.import({...payload,id:match[1]}):directDownloads[match[2]](match[1])));
      }
      if(url.pathname==='/api/v1/discovery/catalogue/search'&&req.method==='POST'&&catalogueService){const input=await body(req);const kind=input.provider==='annas'?'annas-archive':input.provider==='libgen'?'libgen':null;if(kind)return send(200,await catalogueService.searchSource(kind,input,discoveryProviders));}
      if(url.pathname==='/api/v1/discovery/catalogue/search'&&discoveryProviders&&req.method==='POST')return send(200,await discoveryProviders.searchOptional(await body(req)));
      if(url.pathname==='/api/v1/discovery/irc/search'&&req.method==='POST'&&catalogueService)return send(200,await catalogueService.searchSource('openbooks',await body(req),discoveryProviders));
      if(url.pathname==='/api/v1/discovery/irc/search'&&discoveryProviders&&req.method==='POST')return send(200,await discoveryProviders.searchIrc(await body(req)));
      if(url.pathname==='/api/v1/known-titles'&&req.method==='GET'&&addTitleSearch)return send(200,await addTitleSearch.known(url.searchParams.get('query')));
      if(url.pathname==='/api/v1/known-titles'&&req.method==='POST'&&addTitleSearch)return send(200,await addTitleSearch.knownMany((await body(req)).queries));
      if(url.pathname==='/api/v1/catalogue/search'&&req.method==='GET')return send(200,localCatalogueSearch.search(url.searchParams.get('query')));
      if(url.pathname==='/api/v1/source-search'&&req.method==='POST')return send(200,await sourceSearch.run(await body(req)));
      if(url.pathname==='/api/v1/discovery'&&discoveryProviders){if(req.method==='GET')return send(200,discoveryProviders.status());if(req.method==='PUT')return send(200,await discoveryProviders.save(await body(req)));throw fail(405,'method_not_allowed');}
      if(url.pathname==='/api/v1/discovery/search'&&req.method==='POST'&&catalogueService)return send(200,await catalogueService.searchSource('internet-archive',await body(req),discoveryProviders));
      if(['/api/v1/discovery/search','/api/v1/discovery/details'].includes(url.pathname)&&discoveryProviders&&req.method==='POST')return send(200,await discoveryProviders[url.pathname.endsWith('/search')?'search':'details'](await body(req)));
      if(req.method==='GET'&&url.pathname==='/api/v1/telegram/matches'&&telegram){
        const issues=metadata.list('issue');
        const backlog=buildBacklog({issues,editions:metadata.list('edition'),publications:metadata.list('publication'),
          jobs:jobs?.all()||[],monitors:monitors?.list()||[],publicationMonitors:monitors?.publications()||[]});
        return send(200,await matchIndex(telegram.store,backlog,issues));
      }
      if(url.pathname.startsWith('/api/v1/telegram/')&&telegram)return send(200,await telegram.route(req.method,url.pathname.slice('/api/v1/telegram/'.length),url.searchParams,['POST','PUT'].includes(req.method)?await body(req):{}));
      if(url.pathname==='/api/v1/metadata-cache'&&metadataCache){if(req.method==='GET')return send(200,metadataCache.status());if(req.method==='PUT')return send(200,metadataCache.save(await body(req)));throw fail(405,'method_not_allowed');}
      if(url.pathname==='/api/v1/metadata-sources/identity'&&magazineIdentity&&req.method==='GET'){const query=url.searchParams.get('query')??'';if(completedTitle(metadata,jobs,query,magazineMetadata?.record?.mappings||[]))return send(200,{items:[],completed:true,cached:true,warnings:['Completed collection: retained local metadata used; no external query.'],coverage:'Use the metadata editor to inspect existing identifiers.'});return send(200,await magazineIdentity.search({query}));}
      if(url.pathname==='/api/v1/metadata-sources/status'&&magazineMetadata&&req.method==='GET')return send(200,magazineMetadata.status());
      if(url.pathname==='/api/v1/metadata-sources/settings'&&magazineMetadata&&req.method==='PUT')return send(200,await magazineMetadata.save(await body(req)));
      if(url.pathname==='/api/v1/metadata-sources/mappings'&&magazineMetadata&&req.method==='PUT')return send(200,await magazineMetadata.map(await body(req)));
      if(url.pathname==='/api/v1/metadata-sources/preview'&&magazineMetadata&&req.method==='POST')return send(200,await magazineMetadata.preview(await body(req)));
      if(url.pathname==='/api/v1/metadata-sources/backfill'&&magazineMetadata&&req.method==='POST')return send(200,await magazineMetadata.backfill(await body(req)));
      if(url.pathname==='/api/v1/metadata-sources/apply'&&magazineMetadata&&req.method==='POST')return send(200,await magazineMetadata.apply(await body(req)));
      if(url.pathname==='/api/v1/metadata-sources/refresh'&&magazineMetadata&&req.method==='POST'){await body(req);return send(200,await magazineMetadata.tick());}
      if(url.pathname==='/api/v1/publication-discovery/test-google'&&publicationDiscovery&&req.method==='POST'){await body(req);return send(200,await publicationDiscovery.testGoogleBooks());}
      if(url.pathname==='/api/v1/publication-discovery/google-issues'&&publicationDiscovery&&req.method==='POST'){const input=await body(req);const complete=completedTitle(metadata,jobs,input.query,magazineMetadata?.record?.mappings||[]);if(complete)return send(200,{items:complete.issues.map(i=>({id:i.id,title:complete.publication.document.title,rawDate:i.document.coverDate,source:'Local catalogue',verified:['publisher-verified','user-verified'].includes(i.document.status)})),completed:true,cached:true,coverage:'Completed collection; no Google request made.'});return send(200,await publicationDiscovery.googleIssues(input));}
      if(url.pathname==='/api/v1/publication-issues/preview'&&publicationIssues&&req.method==='POST'){const input=await body(req),mapping=magazineMetadata?.status()?.mappings?.find(m=>m.sourceUrl===input.sourceUrl);if(mapping&&(mapping.completed||(!mapping.followNewIssues&&mapping.completion?.complete)))return send(200,{completed:true,cached:true,coverage:'Completed collection; no external query made.'});return send(200,await publicationIssues.preview(input));}
      if(url.pathname==='/api/v1/publication-discovery'&&req.method==='GET'&&(addTitleSearch||publicationDiscovery)){const query=url.searchParams.get('query');if(addTitleSearch&&url.searchParams.get('first')==='1')return send(200,await addTitleSearch.first({query}));if(addTitleSearch)return send(200,await addTitleSearch.search({query,more:url.searchParams.get('more')==='1'}));if(completedTitle(metadata,jobs,query,magazineMetadata?.record?.mappings||[]))return send(200,{items:[],completed:true,cached:true,coverage:'Completed collection; local catalogue used without provider queries.'});return send(200,await publicationDiscovery.search({query}));}
      if(url.pathname==='/api/v1/publication-discovery/settings'&&publicationDiscovery){if(req.method==='GET')return send(200,publicationDiscovery.status());if(req.method==='PUT')return send(200,await publicationDiscovery.save(await body(req)));throw fail(405,'method_not_allowed');}
      if(url.pathname==='/api/v1/metadata-coverage'&&metadata&&req.method==='GET')return send(200,metadataCoverage({metadata,publisherRefresh,monitors,magazineMetadata},url.searchParams.get('publicationId')));
      if(url.pathname==='/api/v1/logs'&&systemLog&&req.method==='GET')return send(200,systemLog.list(url.searchParams.get('level')));
      if(url.pathname==='/api/v1/logs'&&systemLog&&req.method==='DELETE')return send(200,systemLog.clear());
      if(url.pathname==='/api/v1/log-files'&&logFiles){if(req.method==='GET')return send(200,await logFiles.list());if(req.method==='DELETE')return send(200,await logFiles.clear());throw fail(405,'method_not_allowed');}
      if(req.method==='GET'&&url.pathname.startsWith('/api/v1/log-files/')&&logFiles){let name;try{name=decodeURIComponent(url.pathname.slice('/api/v1/log-files/'.length));}catch{throw fail(400,'invalid_log_file');}const file=await logFiles.read(name);res.writeHead(200,{'Content-Type':'text/plain; charset=utf-8','Content-Disposition':'attachment; filename="'+file.name+'"','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});return res.end(file.bytes);}
      if(url.pathname==='/api/v1/import-lists'&&importLists){if(req.method==='GET')return send(200,importLists.status());if(req.method==='PUT')return send(200,await importLists.save(await body(req)));throw fail(405,'method_not_allowed');}
      if(url.pathname==='/api/v1/import-lists/refresh'&&importLists&&req.method==='POST')return send(200,await importLists.refresh((await body(req)).id));
      if(url.pathname==='/api/v1/import-lists/import'&&importLists&&req.method==='POST')return send(200,await importLists.apply(await body(req)));
      if(url.pathname==='/api/v1/delay-profiles'&&delayProfiles){if(req.method==='GET')return send(200,{...delayProfiles.settings(),pending:delayProfiles.pending().items});if(req.method==='PUT')return send(200,delayProfiles.configure(await body(req)));throw fail(405,'method_not_allowed');}
      if(url.pathname==='/api/v1/outbound-proxy'&&outboundProxy){if(req.method==='GET')return send(200,outboundProxy.status());if(req.method==='PUT')return send(200,await outboundProxy.save(await body(req)));throw fail(405,'method_not_allowed');}
      if(url.pathname==='/api/v1/rss'&&rss){if(req.method==='GET')return send(200,rss.settings());if(req.method==='PUT')return send(200,rss.configure(await body(req)));if(req.method==='POST')return send(200,rss.request());throw fail(405,'method_not_allowed');}
      if(url.pathname==='/api/v1/connect'&&connect){if(req.method==='GET')return send(200,connect.status());if(req.method==='PUT')return send(200,await connect.save(await body(req)));throw fail(405,'method_not_allowed');}
      if(url.pathname==='/api/v1/connect/test'&&connect&&req.method==='POST')return send(200,await connect.test(await body(req)));
      if(url.pathname==='/api/v1/ui-settings'&&uiSettings){if(req.method==='GET')return send(200,await uiSettings.get());if(req.method==='PUT')return send(200,await uiSettings.save(await body(req)));}
      if(req.method==='GET'&&url.pathname.startsWith('/api/v1/magazine-search/cover/')&&typeof addTitleSearch?.cover==='function'){const cover=await addTitleSearch.cover(url.pathname.slice(30));if(!cover)throw fail(404,'cover_unavailable');res.writeHead(200,{'Content-Type':cover.contentType,'Content-Length':cover.body.length,'Cache-Control':'private, max-age=86400','X-Content-Type-Options':'nosniff'});return res.end(cover.body);}
      if(req.method==='GET'&&url.pathname==='/api/v1/magazine-add/cover'&&magazineAdd&&covers){const urlValue=magazineAdd.coverUrl(url.searchParams.get('draftId'));if(!urlValue)throw fail(404,'cover_unavailable');const bytes=await covers.source(urlValue);if(!bytes)throw fail(404,'cover_unavailable');res.writeHead(200,{'Content-Type':bytes[0]===255?'image/jpeg':bytes.subarray(0,4).toString()==='RIFF'?'image/webp':'image/png','Cache-Control':'private, max-age=3600','X-Content-Type-Options':'nosniff'});return res.end(bytes);}
      if(req.method==='GET'&&url.pathname==='/api/v1/covers'&&covers)return send(200,{items:await covers.known()});
      if(req.method==='GET'&&url.pathname.startsWith('/api/v1/covers/')&&covers){const id=url.pathname.slice('/api/v1/covers/'.length);if(!/^[a-zA-Z0-9._-]{1,128}$/.test(id))throw fail(400,'invalid_cover');const bytes=await covers.get(id);if(!bytes)throw fail(404,'cover_unavailable');const ETag=entityTag(bytes);if(matchesTag(req.headers['if-none-match'],ETag)){res.writeHead(304,{'Cache-Control':'private, max-age=3600',ETag});return res.end();}res.writeHead(200,{'Content-Type':bytes[0]===255?'image/jpeg':bytes.subarray(0,3).toString()==='GIF'?'image/gif':bytes.subarray(0,4).toString()==='RIFF'?'image/webp':'image/png','Cache-Control':'private, max-age=3600','X-Content-Type-Options':'nosniff',ETag});return res.end(bytes);}
      if(req.method==='GET'&&url.pathname==='/api/v1/status')return send(200,{apiVersion:1,metadataSchemaVersion:1,torrentRetention:'forever',sourceImport:'copy',supportedFormats:search?.supportedFormats||['pdf','epub','cbz']});
      if(url.pathname==='/api/v1/auth/api-key'&&tokenStore&&sessions){
        if(req.method==='GET')return send(200,{apiKey:currentToken()});
        if(req.method==='POST'){
          const input=await body(req);if(input.confirmed!==true||Object.keys(input).length!==1)throw fail(400,'rotation_confirmation_required');
          const apiKey=await tokenStore.rotate();sessions.revokeAll();const session=sessions.create(sessionKey());res.setHeader('Set-Cookie',sessionCookie(port,session.value,session.expiresAt,secure,urlBase));return send(200,{apiKey,rotated:true});
        }
        throw fail(405,'method_not_allowed');
      }
      if(url.pathname==='/api/v1/auth/settings'&&passwordAuth&&sessions){
        if(req.method==='GET')return send(200,passwordAuth.settings());
        if(req.method==='PUT'){const input=await body(req);const result=bearer?await passwordAuth.configure(input):passwordAuth.settings().enabled?await passwordAuth.change(input,clientAddress(req,settings)):await passwordAuth.setup(input);sessions.revokeAll();const session=sessions.create(sessionKey());res.setHeader('Set-Cookie',sessionCookie(port,session.value,session.expiresAt,secure,urlBase));return send(200,result);}
        throw fail(405,'method_not_allowed');
      }
      if(req.method==='GET'&&url.pathname==='/api/v1/system-status'&&uiSettings){const info=await uiSettings.system();if(rootFolders){const roots=await rootFolders.status();info.disks=info.disks.filter(d=>d.label==='Downloads').concat(roots.items.map(r=>({label:r.label,path:r.path,free:r.freeSpace,total:r.totalSpace,unavailable:!r.available})));}return send(200,info);}
      if(req.method==='GET'&&url.pathname==='/api/v1/health'&&uiSettings){connectionChecks?.nudge();return send(200,await healthReport());}
      if(url.pathname==='/api/v1/updates'&&updates){if(req.method==='GET')return send(200,updates.status());if(req.method==='POST')return send(200,await updates.check());throw fail(405,'method_not_allowed');}
      if(url.pathname==='/api/v1/backups'&&uiSettings){if(req.method==='GET')return send(200,await uiSettings.backups());if(req.method==='POST')return send(200,await uiSettings.backup());throw fail(405,'method_not_allowed');}
      if(url.pathname==='/api/v1/backups/secure'&&uiSettings&&req.method==='POST')return send(200,await uiSettings.secureBackup((await body(req)).password));
      if(url.pathname==='/api/v1/backups/restore-apply'&&uiSettings&&req.method==='POST')return send(200,await uiSettings.queueRestore(await body(req)));
      if(url.pathname==='/api/v1/backups/restore-stage'&&uiSettings&&req.method==='POST'){const input=await body(req,128*1024*1024);return send(200,typeof input.name==='string'?await uiSettings.stageSnapshotRestore(input.name):await uiSettings.stageSecureRestore(input));}
      const namedBackup=uiSettings&&/^\/api\/v1\/backups\/([^/]{1,120})$/.exec(url.pathname);
      if(namedBackup&&(req.method==='DELETE'||req.method==='GET'&&namedBackup[1].startsWith('backup-'))){
        let name;try{name=decodeURIComponent(namedBackup[1]);}catch{throw fail(400,'invalid_backup_name');}
        if(req.method==='DELETE')return send(200,await uiSettings.deleteBackup(name));
        const bytes=await uiSettings.backupArchive(name);res.writeHead(200,{'Content-Type':'application/zip','Content-Disposition':'attachment; filename="'+name+'.zip"','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});return res.end(bytes);
      }
      if(url.pathname.startsWith('/api/v1/backups/secure-backup-')&&uiSettings&&req.method==='GET'){
        const name=url.pathname.slice('/api/v1/backups/'.length),bytes=await uiSettings.secureBackupFile(name);res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Disposition':'attachment; filename="'+name+'"','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});return res.end(bytes);
      }
      if(req.method==='GET'&&url.pathname==='/api/v1/cutoff-unmet'&&jobs&&profiles){
        const only=url.searchParams.has('publicationId')?new Set(publicationScope(metadata,url.searchParams.get('publicationId')).issueIds):null;
        const imported=jobs.all().filter(j=>j.state==='imported'&&j.issueId&&(!only||only.has(j.issueId))),items=[];
        if(!imported.length)return send(200,{items});
        const parents=new Map((monitors?.publications?.()||[]).map(m=>[m.editionId,m]));
        const available=profiles.list().map(record=>record.document);
        const byProfile=new Map(available.map(profile=>[profile.id,profile]));
        for(const [issueId,related] of Map.groupBy(imported,job=>job.issueId)){
          const child=monitors?.get?.(issueId);
          const parent=parents.size?parents.get(metadata.get('issue',issueId)?.document.editionId):null;
          const profileId=child&&!child.parentEditionId?child.profileId:parent?.profileId||child?.profileId||related[0].qualityProfile?.id;
          const profile=byProfile.get(profileId)||available[0];
          if(!profile?.allowUpgrades)continue;
          const baseline=upgradeBaselineQuality(related,profile);
          const cutoff=baseline?qualityCutoffStatus(baseline,profile):null;
          if(!cutoff?.met)items.push({issueId,score:baseline?.score??null,format:baseline?.format??null,
            formatCutoff:profile.formatCutoff??null,cutoff:profile.upgradeCutoff,profile:profile.name,
            status:baseline===null?'Review required':'Cutoff unmet'});
        }
        return send(200,{items});
      }
      if(req.method==='POST'&&url.pathname==='/api/v1/naming-preview'&&settings){const input=await body(req);return send(200,namingPreview(metadata,rootFolders?{...settings,libraryRoot:await rootFolders.resolveIssue(input.issueId)}:settings,input));}
      if(req.method==='POST'&&url.pathname==='/api/v1/connection-check'&&connectionCheck)return send(200,await connectionCheck.check());
      if(req.method==='POST'&&url.pathname==='/api/v1/catalogue-export')return send(200,exportCatalogue(metadata,await body(req)));
      if(req.method==='POST'&&url.pathname==='/api/v1/catalogue-import')return send(200,importCatalogue(metadata,await body(req,4194304)));
      if(req.method==='POST'&&url.pathname==='/api/v1/magazine-add/prepare'&&magazineAdd)return send(200,await magazineAdd.prepare(await body(req,256*1024)));
      // The draft as it is now. With wait=1 the answer is held until the retailer has replied, so the open form can fill in.
      if(req.method==='GET'&&url.pathname==='/api/v1/magazine-add/draft'&&magazineAdd)return send(200,await magazineAdd.current(url.searchParams.get('draftId'),{waitMs:url.searchParams.get('wait')==='1'?25000:0}));
      if(req.method==='POST'&&url.pathname==='/api/v1/magazine-add/bulk'&&magazineAddWorkflow)return send(202,magazineAddWorkflow.bulk(await body(req,4*1024*1024)));
      if(req.method==='GET'&&url.pathname.startsWith('/api/v1/magazine-add/bulk/')&&magazineAddWorkflow)return send(200,magazineAddWorkflow.batch(url.pathname.slice('/api/v1/magazine-add/bulk/'.length)));
      if(req.method==='POST'&&url.pathname==='/api/v1/magazine-add'&&magazineAddWorkflow)return send(201,await magazineAddWorkflow.add(await body(req)));
      if(req.method==='POST'&&url.pathname==='/api/v1/root-folders/assign-bulk'&&rootFolders)return send(200,await rootFolders.assignBatch(await body(req)));
      if(url.pathname==='/api/v1/root-folders'&&rootFolders){if(req.method==='GET')return send(200,await rootFolders.status());if(req.method==='PUT')return send(200,await rootFolders.save(await body(req)));throw fail(405,'method_not_allowed');}
      if(url.pathname==='/api/v1/root-folders/assign'&&req.method==='POST'&&rootFolders)return send(200,await rootFolders.assign(await body(req)));
      if(req.method==='POST'&&url.pathname==='/api/v1/publications')return send(201,addPublication(metadata,await body(req)));
      if(req.method==='GET'&&url.pathname==='/api/v1/tags/usage'&&tags)return send(200,{items:tagUsage(tags,{delayProfiles,connect,downloadClients,sourcePolicy})});
      if(url.pathname==='/api/v1/tags'&&tags){if(req.method==='GET')return send(200,tags.get());if(req.method==='PUT'){const input=await body(req);refuseRemovingUsedTags(tags,{delayProfiles,connect,downloadClients,sourcePolicy},input);return send(200,tags.save(input));}throw fail(405,'method_not_allowed');}
      if(url.pathname==='/api/v1/blocklist'&&search?.blocklist){
        if(req.method==='GET')return send(200,{items:search.blocklist.list()});
        if(req.method==='POST'){const input=await body(req),candidate=search.results.get(input.resultId);if(!candidate||candidate.expiresAt<=search.clock())throw fail(400,'search_result_expired');return send(200,search.blocklist.add(candidate.release,candidate.protocol,input.note));}
        throw fail(405,'method_not_allowed');
      }
      if(req.method==='DELETE'&&url.pathname.startsWith('/api/v1/blocklist/')&&search?.blocklist)return send(200,search.blocklist.remove(url.pathname.slice('/api/v1/blocklist/'.length)));
      if(req.method==='POST'&&url.pathname==='/api/v1/issues')return send(201,addIssue(metadata,await body(req)));
      if(req.method==='POST'&&url.pathname==='/api/v1/editions')return send(201,addEdition(metadata,await body(req)));
      if(url.pathname==='/api/v1/publisher-refresh'&&publisherRefresh){
        if(req.method==='GET')return send(200,publisherRefresh.status());
        if(req.method==='POST')return send(200,await publisherRefresh.refresh());
        throw fail(405,'method_not_allowed');
      }
      if(req.method==='GET'&&url.pathname==='/api/v1/notifications'&&jobs)return send(200,{items:jobs.notifications()});
      const notification=/^\/api\/v1\/notifications\/(\d+)\/read$/.exec(url.pathname);
      if(req.method==='POST'&&notification&&jobs)return send(200,jobs.markNotificationRead(Number(notification[1])));
      if(req.method==='POST'&&url.pathname==='/api/v1/manual-import/preview'&&manualImporter){const input=await body(req);if(typeof input?.issueId!=='string'||!input.issueId||typeof input?.relativePath!=='string'||!input.relativePath)throw fail(400,'invalid_manual_import_request');return send(200,await manualImporter.preview({issueId:input.issueId,relativePath:input.relativePath}).catch(error=>{throw error?.code==='ENOENT'?fail(404,'file_not_found'):error;}));}
      if(req.method==='POST'&&url.pathname==='/api/v1/manual-import'&&manualImporter){const input=await body(req);if(input?.background===true)return send(202,await manualImporter.start(input));return send(200,await manualImporter.import(input));}
      if(req.method==='GET'&&url.pathname==='/api/v1/manual-import/status'&&manualImporter)return send(200,await manualImporter.ticket(url.searchParams.get('id')));
      if(req.method==='GET'&&url.pathname==='/api/v1/manual-inventory'&&manualImporter){const page=name=>url.searchParams.has(name)?Number(url.searchParams.get(name)):undefined;return send(200,await manualImporter.inventory(url.searchParams.get('directory')||'',{offset:page('offset'),limit:page('limit')}));}
      if(url.pathname==='/api/v1/metadata-server'&&req.method==='GET'&&metadataServer)return send(200,await metadataServer.status());
      if(url.pathname==='/api/v1/cover-recognition'&&req.method==='GET'&&coverRecognition)return send(200,coverRecognition.status());
      if(url.pathname==='/api/v1/cover-recognition/settings'&&req.method==='PUT'&&coverRecognition)return send(200,await coverRecognition.save(await body(req)));
      if(url.pathname==='/api/v1/cover-recognition/identities'&&coverRecognition?.identities){
        const db=coverRecognition.identities;
        if(req.method==='GET')return send(200,db.search(url.searchParams.get('q')||''));
        if(req.method==='POST'||req.method==='DELETE'){
          const data=await body(req);
          const result=req.method==='POST'?db.review(data):db.forget(data.id);
          coverRecognition.cache.clear();coverRecognition.previews.clear();
          return send(200,result);
        }
      }
      if(url.pathname==='/api/v1/cover-recognition/serials'&&req.method==='POST'&&coverRecognition)return send(200,await serialLookup.search((await body(req)).title));
      if(url.pathname==='/api/v1/cover-recognition/test'&&req.method==='POST'&&coverRecognition)return send(200,await coverRecognition.test());
      if(req.method==='GET'&&url.pathname.startsWith('/api/v1/cover-recognition/preview/')){
        const image=coverRecognition?.previews?.get(url.pathname.split('/').pop());
        if(!image)throw fail(404,'preview_expired');
        res.writeHead(200,{'Content-Type':'image/jpeg','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'});
        return res.end(image);
      }
      if(url.pathname==='/api/v1/cover-recognition/analyze'&&req.method==='POST'&&coverRecognition)return send(200,await coverRecognition.recognize(await body(req)));
      if(req.method==='GET'&&url.pathname==='/api/v1/manual-recognition'&&manualImporter)return send(200,await manualImporter.recognitionEvidence({relativePath:url.searchParams.get('relativePath')}).catch(error=>{throw error?.code==='ENOENT'?fail(404,'file_not_found'):error;}));
      if(req.method==='GET'&&url.pathname==='/api/v1/manual-browse'&&manualImporter)return send(200,await manualImporter.browse(url.searchParams.get('directory')||'',{files:{1:'documents',documents:'documents',programs:'programs',certificates:'certificates'}[url.searchParams.get('files')]||''}));
      if(req.method==='POST'&&url.pathname==='/api/v1/manual-browse/folder'&&manualImporter)return send(201,await manualImporter.createFolder(await body(req)));
      if(req.method==='GET'&&url.pathname==='/api/v1/browse-places'&&manualImporter)return send(200,await manualImporter.places());
      if(req.method==='GET'&&url.pathname==='/api/v1/backlog')return send(200,{items:buildBacklog({
        issues:metadata.list('issue'),editions:metadata.list('edition'),publications:metadata.list('publication'),
        jobs:jobs?.all()||[],monitors:monitors?.list()||[],publicationMonitors:monitors?.publications()||[]
      })});
      if(req.method==='POST'&&url.pathname==='/api/v1/monitors/search'&&monitors&&jobs)return send(200,monitors.queueMissingSearches(issueSelection((await body(req)).issueIds),jobs.all()));
      if(req.method==='POST'&&url.pathname==='/api/v1/monitors/search-upgrades'&&monitors&&jobs&&profiles)return send(200,monitors.queueUpgradeSearches(issueSelection((await body(req)).issueIds),jobs.all(),profiles));
      if(url.pathname==='/api/v1/monitors'&&monitors){
        if(req.method==='GET'&&url.searchParams.has('publicationId'))return send(200,{items:publicationScope(metadata,url.searchParams.get('publicationId')).issueIds.map(id=>monitors.get(id)).filter(Boolean)});
        if(req.method==='GET')return send(200,{items:monitors.list()});
        if(req.method==='PUT'){const input=await body(req);if(!Number.isInteger(input.expectedRevision)||input.expectedRevision<0)throw fail(400,'revision_required');return send(200,monitors.configure(input,metadata,profiles));}
        throw fail(405,'method_not_allowed');
      }
      if(url.pathname==='/api/v1/publication-monitors/bulk'&&monitors){
        if(req.method!=='PUT')throw fail(405,'method_not_allowed');
        return send(200,monitors.configurePublicationBatch(await body(req),metadata,profiles));
      }
      if(url.pathname==='/api/v1/publication-monitors'&&monitors){
        if(req.method==='GET'&&url.searchParams.has('publicationId'))return send(200,{items:publicationScope(metadata,url.searchParams.get('publicationId')).editionIds.map(id=>monitors.publication(id)).filter(Boolean)});
        if(req.method==='GET')return send(200,{items:monitors.publications()});
        if(req.method==='PUT'){const input=await body(req);if(!Number.isInteger(input.expectedRevision)||input.expectedRevision<0)throw fail(400,'revision_required');return send(200,monitors.configurePublication(input,metadata,profiles));}
        throw fail(405,'method_not_allowed');
      }
      if(req.method==='GET'&&url.pathname==='/api/v1/indexers'&&search)return send(200,await search.indexers(url.searchParams.get('protocol')||'torrent'));
      if(req.method==='GET'&&url.pathname==='/api/v1/search-statistics'&&search)return send(200,{items:search.statistics?.list()||[]});
      if(req.method==='POST'&&url.pathname==='/api/v1/search'&&search)return send(200,await search.search(await body(req)));
      if(req.method==='POST'&&url.pathname==='/api/v1/release-review'&&search)return send(200,search.review(await body(req)));
      if(req.method==='POST'&&url.pathname==='/api/v1/grab-inspection'&&acquisition){const input=await body(req);if(input.confirmed!==true||search?.results.get(input.resultId)?.protocol!=='torrent')throw fail(400,'invalid_inspection_request');return send(200,await acquisition.submit(input.resultId,{inspectionOnly:true,confirmed:true}));}
      if(req.method==='POST'&&url.pathname==='/api/v1/grab'&&acquisition){const input=await body(req);if(input.upgrade!==undefined&&typeof input.upgrade!=='boolean')throw fail(400,'invalid_upgrade_option');return send(200,await acquisition.submit(input.resultId,{upgrade:input.upgrade===true}));}
      if(url.pathname==='/api/v1/custom-formats/export'&&profiles&&req.method==='GET'){
        const record=profiles.list().find(row=>row.document.id===url.searchParams.get('profileId'));
        if(!record)throw fail(404,'profile_not_found');
        return send(200,exportCustomFormats(record.document));
      }
      if(url.pathname==='/api/v1/custom-formats/library'&&profiles){if(req.method==='GET')return send(200,profiles.formatLibrary());if(req.method==='PUT')return send(200,profiles.saveFormatLibrary(await body(req,262144)));throw fail(405,'method_not_allowed');}
      if(url.pathname==='/api/v1/custom-formats/import'&&profiles&&req.method==='POST')return send(200,importCustomFormats(profiles,await body(req,262144)));
      if(url.pathname==='/api/v1/qualitydefinition'&&uiSettings){
        if(req.method==='GET')return send(200,await readQualityDefinitions(uiSettings.root));
        if(req.method==='PUT'){try{return send(200,await saveQualityDefinitions(uiSettings.root,await body(req)));}catch(error){
          // Only a validation phrase of the module goes out. A failure of the file system carries a path in its message.
          if(error?.constructor===Error&&!error.status&&!error.code&&typeof error.message==='string'&&error.message.length<=80)throw fail(400,error.message);
          throw error;
        }}
        throw fail(405,'method_not_allowed');
      }
      if(url.pathname==='/api/v1/profiles'&&profiles){
        if(req.method==='GET')return send(200,{items:profiles.list()});
        if(req.method==='PUT'){const input=await body(req);return send(200,profiles.save(input.document,input.expectedRevision));}
        throw fail(405,'method_not_allowed');
      }
      const profileRemoval=/^\/api\/v1\/profiles\/([a-z0-9-]{1,64})$/.exec(url.pathname);
      if(profileRemoval&&profiles&&req.method==='DELETE'){
        const input=await body(req),id=profileRemoval[1];
        return send(200,profiles.remove(id,input.expectedRevision,{referenced:profileReferences(id,{monitors,importLists,jobs,magazineAddWorkflow}).length>0}));
      }
      if(req.method==='GET'&&url.pathname==='/api/v1/changes')return send(200,{items:metadata.changes(Number(url.searchParams.get('after')||0),Number(url.searchParams.get('limit')||100),url.searchParams.get('latest')==='true')});
      const jobAction=/^\/api\/v1\/jobs\/([a-zA-Z0-9-]{1,128})\/(history|retry|fail|import)$/.exec(url.pathname);
      if(jobAction&&jobs){
        if(typeof jobs.get==='function'&&!jobs.get(jobAction[1]))throw fail(404,'job_not_found');
        if(jobAction[2]==='history'&&req.method==='GET')return send(200,{items:jobs.history(jobAction[1],Number(url.searchParams.get('after')||0))});
        if(jobAction[2]==='retry'&&req.method==='POST')return send(200,jobs.retry(jobAction[1]));
        if(jobAction[2]==='import'&&req.method==='POST'&&manualImporter)return send(200,await manualImporter.importQueued({...await body(req),id:jobAction[1]}));
        if(jobAction[2]==='fail'&&req.method==='POST')return send(200,failTorrentJob({jobs,id:jobAction[1],blocklist:search?.blocklist,monitors}));
        throw fail(405,'method_not_allowed');
      }
      if(url.pathname==='/api/v1/library/register'&&libraryScan&&req.method==='POST')return send(200,await libraryScan.register(await body(req)));
      if(url.pathname==='/api/v1/library/identify'&&libraryScan&&req.method==='POST'){const input=await body(req);return send(200,await libraryScan.identifyUntracked({limit:input.limit??10,registerAccepted:input.registerAccepted===true}));}
      if(req.method==='POST'&&url.pathname==='/api/v1/library/reorganize/preview'&&libraryReorganize){const input=await body(req);if(typeof input.jobId!=='string')throw fail(409,'library_job_unavailable');return send(200,await libraryReorganize.preview(input));}
      if(req.method==='POST'&&url.pathname==='/api/v1/library/reorganize/apply'&&libraryReorganize)return send(200,await libraryReorganize.apply(await body(req)));
      if(url.pathname==='/api/v1/library/files/options'&&libraryFiles&&req.method==='GET')return send(200,libraryFiles.options());
      if(url.pathname==='/api/v1/library/files/delete'&&libraryFiles&&req.method==='POST')return send(200,await libraryFiles.delete(await body(req)));
      if(url.pathname==='/api/v1/library/rename/preview'&&libraryRename&&req.method==='POST')return send(200,libraryRename.preview(await body(req)));
      if(url.pathname==='/api/v1/library/rename/apply'&&libraryRename&&req.method==='POST')return send(200,await libraryRename.apply(await body(req)));
      if(req.method==='POST'&&url.pathname==='/api/v1/library/verify-publication'&&libraryScan)return send(200,await libraryScan.verifyPublication(await body(req)));
      if(url.pathname==='/api/v1/library/scan'&&libraryScan){if(req.method==='GET')return send(200,libraryScan.status());if(req.method==='POST'){const trigger=req.headers['content-type']?.split(';')[0]==='application/json'?(await body(req)).trigger||'manual':'manual';if(!['manual','refresh','watch'].includes(trigger))throw fail(400,'invalid_rescan_trigger');return send(202,libraryScan.request(trigger));}throw fail(405,'method_not_allowed');}
      if(req.method==='GET'&&['/api/v1/jobs','/api/v1/library'].includes(url.pathname)) {
        const only=url.searchParams.has('publicationId')?new Set(publicationScope(metadata,url.searchParams.get('publicationId')).issueIds):null;
        // A download the user removed from its list is not in the queue either.
        const all=(jobs?.all()||[]).filter(j=>!j.removedFromList&&(!only||only.has(j.issueId)));
        // Explicit projection: no private tracker links, cached torrent paths or credentials.
        const items=all.filter(j=>url.pathname.endsWith('/jobs')||j.state==='imported').map(j=>({id:j.id,pack:j.pack===true,packFileCount:j.pack?j.metadata?.files?.length||0:0,downloadClientId:j.downloadClientId||null,parentTorrentId:j.parentTorrentId||null,issueId:j.issueId,protocol:j.protocol,state:j.state,title:j.title,attempts:j.attempts||0,error:jobDiagnostics(j)?.code||null,diagnostics:jobDiagnostics(j),removable:removableJob(j),nextAttemptAt:j.nextAttemptAt||null,inspectionOnly:j.inspectionOnly===true,inspectionResolution:j.inspectionResolution?{manualJobId:j.inspectionResolution.manualJobId,issueId:j.inspectionResolution.issueId}:null,inspection:j.inspection?{size:j.inspection.size,pages:j.inspection.pages,sha256:j.inspection.sha256}:null,import:j.import?{destination:j.import.destination,format:j.import.format||null,sha256:j.import.sha256,size:j.import.size,pages:j.import.pages}:null}));
        return send(200,{items});
      }
      const removal=magazineDelete&&/^\/api\/v1\/publications\/([a-zA-Z0-9][a-zA-Z0-9._-]{0,127})(\/removal)?$/.exec(url.pathname);
      if(removal?.[2]&&req.method==='GET')return send(200,await magazineDelete.preview(removal[1]));
      if(removal&&!removal[2]&&req.method==='DELETE')return send(200,await magazineDelete.remove(removal[1],await body(req)));
      const match=/^\/api\/v1\/(publications|editions|issues)(?:\/([a-zA-Z0-9][a-zA-Z0-9._-]{0,127}))?(?:\/(overrides|clear-overrides))?$/.exec(url.pathname);
      if(!match)throw fail(404,'not_found');
      const kind={publications:'publication',editions:'edition',issues:'issue'}[match[1]],id=match[2],action=match[3];
      if(req.method==='GET'&&!action) {
        if(id){const record=metadata.get(kind,id);if(!record)throw fail(404,'not_found');return send(200,record);}
        // One magazine's or one edition's records are read by parent, without copying the whole library.
        const parent=kind==='issue'?url.searchParams.get('editionId'):kind==='edition'?url.searchParams.get('publicationId'):null,ofPublication=kind==='issue'&&!parent?url.searchParams.get('publicationId'):null;
        if((parent||ofPublication)&&!url.searchParams.has('q')&&typeof metadata.children==='function')return send(200,{items:metadata.children(kind,parent?[parent]:publicationScope(metadata,ofPublication).editionIds)});
        let items=metadata.list(kind);const query=url.searchParams.get('q')?.toLowerCase();
        if(query)items=items.filter(r=>JSON.stringify(r.document).toLowerCase().includes(query));
        for(const key of ['publicationId','editionId'])if(url.searchParams.has(key))items=items.filter(r=>r.document[key]===url.searchParams.get(key));
        return send(200,{items});
      }
      if(!id)throw fail(405,'method_not_allowed');
      if(!((req.method==='PUT'&&!action)||(req.method==='PATCH'&&action==='overrides')||(req.method==='POST'&&action==='clear-overrides')))throw fail(405,'method_not_allowed');
      const input=await body(req);
      const provenance=input.provenance||{provider:'local-user',record:`local:${kind}/${id}`,retrievedAt:new Date().toISOString()};
      const result=!action?metadata.refresh(kind,id,input.document,provenance,input.expectedRevision):action==='overrides'?metadata.override(kind,id,input.patch,provenance,input.expectedRevision):metadata.clearOverrides(kind,id,input.keys,provenance,input.expectedRevision);
      send(200,result);
    }catch(thrown){
      // Nothing may leave this block: an error thrown from here would end the whole process.
      try{
        // Code can throw anything, and only an HTTP error status can be sent as the status.
        const error=thrown&&typeof thrown==='object'?thrown:{},status=Number.isInteger(error.status)&&error.status>=400&&error.status<=599?error.status:0;
        // A caller that left while its request was being read did nothing wrong, and there is nobody to answer.
        // Node takes the socket off a request whose connection has closed.
        const gone=res.destroyed===true||!req.socket||req.socket.destroyed===true;
        try{systemLog?.record(gone||status&&status<500?'debug':'error','api-error',{status:status||500,operation:['GET','HEAD'].includes(req.method)?'read':'write'});}catch{}
        // The status line has gone out, so no error can be sent; end the connection instead of throwing out of the handler.
        if(res.headersSent||gone)return void res.destroy?.();
        // The rest of a body that was refused or never finished is not read; the connection ends with this answer.
        // A body that came in with its headers has been taken in by the next turn of the loop.
        const withBody=Number(req.headers['content-length'])>0||req.headers['transfer-encoding']!==undefined;
        if(withBody&&!req.complete&&status!==408)await new Promise(resolve=>setImmediate(resolve));
        if(status===408||withBody&&!req.complete)abandon(req,res,status===408);
        if(status===401)res.setHeader('WWW-Authenticate','Bearer');
        if(status===405&&allowedMethods(pathname))res.setHeader('Allow',allowedMethods(pathname).join(', ')+', OPTIONS');
        // Do not echo submitted values, provider URLs, tokens, SQL errors or local paths.
        if(error.message==='insufficient-library-space')return send(507,{error:'insufficient_library_space'});
        // A reason is a fixed class name and a detail is a short fixed phrase set by the module that failed; both are shape-checked so nothing submitted can be echoed.
        if(status){const body=errorBody(error.code,error);if(typeof error.reason==='string'&&/^[a-z_]{1,40}$/.test(error.reason))body.reason=error.reason;if(typeof error.detail==='string'&&/^[\w .-]{1,80}$/.test(error.detail))body.detail=error.detail;return send(status,body);}
        if(error.message==='Metadata revision conflict')return send(409,{error:'revision_conflict'});
        // The code stays the one callers know. A module that refused a value with a plain phrase has that phrase passed on.
        if(/^(Invalid|Missing|Unsupported metadata|Source provenance|Provenance too|Cover date|Metadata parent|Metadata record)/.test(error.message))return send(400,{error:'invalid_metadata',...(plainPhrase(error)?{message:plainPhrase(error)}:{})});
        // What failed goes to the log, a few times a minute at most, and never to the caller.
        const minute=Math.floor(Date.now()/60000);if(minute!==failures.minute){failures.minute=minute;failures.count=0;}
        if(failures.count++<20)console.error(new Date().toISOString()+' API request failed: '+req.method+' '+pathname.slice(0,120)+'. '+describeFailure(thrown));
        send(500,{error:'internal_error'});
      }catch{try{res.destroy?.();}catch{}}
    }
  });
  // A request the parser refuses never reaches the handler above. It gets the same kind of answer.
  server.on('clientError',(error,socket)=>{
    if(!socket.writable||error.code==='ECONNRESET')return void socket.destroy();
    const status=error.code==='HPE_HEADER_OVERFLOW'?431:error.code==='ERR_HTTP_REQUEST_TIMEOUT'?408:400;
    const text=JSON.stringify({error:{400:'bad_request',408:'request_timeout',431:'headers_too_large'}[status]});
    socket.end('HTTP/1.1 '+status+' '+http.STATUS_CODES[status]+'\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: '+text.length+'\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n'+text);
  });
  // The request timeout covers receiving a body, and a backup restore uploads up to 128 MiB.
  // Idle connections outlive the 60 seconds common reverse proxies reuse them for.
  server.requestTimeout=300000;server.headersTimeout=10000;server.keepAliveTimeout=65000;server.bodyTimeoutMs=30000;
  return server;
}

