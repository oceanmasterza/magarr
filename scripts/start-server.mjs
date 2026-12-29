import {CoverRecognition} from '../src/cover-recognition.mjs';
import {createPlugins} from '../src/plugins.mjs';
import {RelayDownloads} from '../src/relay-downloads.mjs';
import {importReserveMiB} from '../src/media-management.mjs';
import {PackAcquisition} from '../src/pack-acquisition.mjs';
import {ClientRegistry} from '../src/client-registry.mjs';
import {IndexerRegistry,combinedIndexers,indexerSettings} from '../src/indexer-registry.mjs';
import {SourceHealth} from '../src/source-health.mjs';
import {ConnectionChecks,checkIntervalMs} from '../src/connection-checks.mjs';
import {indexerPolicy} from '../src/indexer-policy.mjs';
import {failedDownloadSettings} from '../src/failed-downloads.mjs';
import {createTorrentRouter} from '../src/client-routing.mjs';
import {SourcePolicy} from '../src/source-policy.mjs';
import {ImportListDiscovery} from '../src/import-list-discovery.mjs';
import {LibraryReorganize} from '../src/library-reorganize.mjs';
import {LibraryFiles} from '../src/library-files.mjs';
import {LibraryRename} from '../src/library-rename.mjs';
import {AcquisitionHistory} from '../src/acquisition-history.mjs';
import {TaskCommands} from '../src/task-commands.mjs';
import {DownloadProgress} from '../src/download-progress.mjs';
import {RootFolders} from '../src/root-folders.mjs';
import {MagazineAdd} from '../src/magazine-add.mjs';
import {MagazineAddWorkflow} from '../src/magazine-add-workflow.mjs';
import {createCachedMetadataFetch} from '../src/cached-metadata-fetch.mjs';
import {MetadataCache,remoteMetadataTtlHours} from '../src/metadata-cache.mjs';
import {AddTitleSearch} from '../src/add-title-search.mjs';import {MetadataClient} from '../src/metadata-client.mjs';import {CoverCheck} from '../src/cover-check.mjs';
import {editionCompletion} from '../src/metadata-completion.mjs';
import {MagazineIdentity} from '../src/magazine-identity.mjs';
import {MagazineMetadata} from '../src/magazine-metadata.mjs';
import {PublicationIssues} from '../src/publication-issues.mjs';
import {PublicationDiscovery} from '../src/publication-discovery.mjs';
import {IrcDownloads} from '../src/irc-downloads.mjs';
import {DirectFeeds} from '../src/direct-feeds.mjs';
import {OpdsLibrary} from '../src/opds.mjs';
import {DirectDownloads} from '../src/direct-downloads.mjs';
import {inspectDocument} from '../src/document-inspection.mjs';
import {MetadataReconciliation} from '../src/metadata-reconciliation.mjs';
import {DiscoveryProviders} from '../src/discovery-providers.mjs';
import {CatalogueService} from '../src/catalogue-service.mjs';
import {TagStore} from '../src/tags.mjs';
import {applyPendingRestore,markRestoreHealthy} from '../src/restore-application.mjs';
import {findRarInspector} from '../src/rar-inspection.mjs';
import {OutboundProxy} from '../src/outbound-proxy.mjs';
import {DelayProfiles} from '../src/delay-profiles.mjs';
import {LibraryScan} from '../src/library-scan.mjs';
import {RssSync} from '../src/rss.mjs';
import {loadTlsOptions} from '../src/tls-settings.mjs';
import {Connect} from '../src/connect.mjs';
import {uiHostSettings} from '../src/ui-host-settings.mjs';
import {ApiToken} from '../src/api-token.mjs';
import {Blocklist} from '../src/blocklist.mjs';
import {SearchStatistics} from '../src/search-statistics.mjs';
import {BackupScheduler} from '../src/backup-scheduler.mjs';
import {UiSettings} from '../src/ui-settings.mjs';
import {UpdateChecker} from '../src/updates.mjs';
import {PasswordAuth} from '../src/password-auth.mjs';
import {Covers} from '../src/covers.mjs';
import {LogFiles} from '../src/log-files.mjs';
import {loadConnections,liveConnections,legacyClientConfigs,stripAdoptedConnections} from '../src/connections.mjs';
import {ConnectionCheck} from '../src/connection-check.mjs';
import {TelegramStore} from '../src/telegram-store.mjs';
import {TelegramBridge} from '../src/telegram-bridge.mjs';
import {TelegramService} from '../src/telegram-service.mjs';
import {SessionStore} from '../src/sessions.mjs';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {randomBytes} from 'node:crypto';
import {MetadataStore} from '../src/metadata-store.mjs';
import {JobStore} from '../src/jobs.mjs';
import {createApi} from '../src/api.mjs';
import {ProfileStore} from '../src/profile-store.mjs';
import {SystemLog} from '../src/system-log.mjs';
import {ImportLists} from '../src/import-lists.mjs';
import {SearchService} from '../src/search.mjs';
import {ProwlarrClient,QbitClient} from '../src/clients.mjs';
import {TransmissionClient} from '../src/transmission-client.mjs';
import {DelugeClient} from '../src/deluge-client.mjs';
import {RtorrentClient} from '../src/rtorrent-client.mjs';
import {Aria2Client} from '../src/aria2-client.mjs';
import {FloodClient} from '../src/flood-client.mjs';
import {AcquisitionService} from '../src/acquisition.mjs';
import path from 'node:path';
import {TorrentWorker} from '../src/worker.mjs';
import {MonitorStore,MonitorWorker} from '../src/monitor.mjs';
import {loadRuntimeConfig} from '../src/config.mjs';
import {SabWorker} from '../src/sab-worker.mjs';
import {SabClient} from '../src/usenet.mjs';
import {NzbgetClient} from '../src/nzbget-client.mjs';
import {UsenetBlackholeClient} from '../src/usenet-blackhole.mjs';
import {DownloadStationClient} from '../src/download-station-client.mjs';
import {NzbVortexClient} from '../src/nzbvortex-client.mjs';
import {ManualImporter} from '../src/manual-import.mjs';
import {SabAcquisition} from '../src/sab-acquisition.mjs';
import {acquireInstanceLockOrExit} from '../src/instance-lock.mjs';
import {PublisherRefresh} from '../src/publisher-refresh.mjs';
import {fileURLToPath} from 'node:url';
import {execFile,spawn} from 'node:child_process';
import {existsSync} from 'node:fs';
import {scheduleProcessRestart} from '../src/process-restart.mjs';
import {patientExecFile} from '../src/private-json.mjs';
import {verifiedProtection} from '../src/file-protection.mjs';
import {watchProcess,closeServer,stopAll,openStore} from '../src/lifecycle.mjs';
import {removeUnfinishedBackups} from '../src/backup-leftovers.mjs';
import {pruneRunFiles} from '../src/runtime-leftovers.mjs';
import {openReplaceable,restoreSavedCopy,keepSavedCopy,addRecoveryNotice,emptiedStores,readOnlyStores,startOptional,waitForFile} from '../src/store-recovery.mjs';
import {promisify} from 'node:util';
const applicationRoot=fileURLToPath(new URL('../',import.meta.url));
process.chdir(applicationRoot);
watchProcess({root:applicationRoot});
// Files, compression and DNS lookups share this many threads. With the default of four, a few slow lookups hold up every save.
// It has to be set before the first of them starts.
process.env.UV_THREADPOOL_SIZE??='16';
await mkdir('runtime',{recursive:true});
// One owner per runtime folder. A second copy (service or signed-in user) logs who owns it and exits with 76.
const releaseInstance=acquireInstanceLockOrExit('runtime/instance.sqlite',{owner:{mode:process.env.MAGARR_SERVICE==='1'?'service':'user'}});
process.on('exit',releaseInstance);
try{await applyPendingRestore(applicationRoot);}catch(error){if(error.code!=='restore_rolled_back')throw error;console.error('Restore rolled back; previous runtime retained.');}
// Runs beside the rest of the start. A backup that this run makes is newer than the time given here.
removeUnfinishedBackups(applicationRoot,{before:Date.now()}).catch(()=>console.error('Unfinished backups could not be removed.'));
pruneRunFiles(applicationRoot).catch(()=>console.error('Output files of earlier runs could not be removed.'));
// A permission check by PowerShell takes half a second on an idle PC and far longer on a busy one. It runs beside the rest of the start;
// `protection` is awaited before the session store opens and before anything listens.
const filename='runtime/api-token';let token,firstStart=false;
for(const name of [filename,'runtime/settings.json','runtime/connections.json'])await waitForFile(name);
try{token=(await readFile(filename,'utf8')).trim();}catch(error){if(error.code!=='ENOENT')throw error;firstStart=true;token=randomBytes(32).toString('hex');await writeFile(filename,token,{flag:'wx',mode:0o600});}
// A key file that lost its content is of no use to any program that had the key. Written in place, so the file keeps its permissions.
if(!/^[\x21-\x7e]{32,512}$/.test(token)){token=randomBytes(32).toString('hex');await writeFile(filename,token,{mode:0o600});console.error('The API key file was damaged. A new API key was made.');addRecoveryNotice({kind:'api-key',file:'api-token'});}
try{await writeFile('runtime/sessions.sqlite','',{flag:'wx',mode:0o600});}catch(error){if(error.code!=='EEXIST')throw error;}
const protect=(script,...options)=>patientExecFile(path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe'),['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',path.join(applicationRoot,'scripts',script),...options],{windowsHide:true});
// PowerShell is started only when the permissions differ from the ones it approved last time.
const protection=process.platform==='win32'?verifiedProtection({root:applicationRoot,files:['runtime/api-token','runtime/sessions.sqlite'],repair:()=>Promise.all([protect('Protect-ApiToken.ps1','-Ensure'),protect('Protect-SessionStore.ps1')])}):Promise.resolve();
protection.catch(()=>{});// reported where it is awaited
// A settings file that cannot be read gives way to the last copy that loaded.
for(const kind of ['settings','connections'])restoreSavedCopy(applicationRoot,kind);
const settings=await loadRuntimeConfig(applicationRoot);
const importSpaceMiB=importReserveMiB(settings);
const outboundProxy=await OutboundProxy.fromRoot(applicationRoot);outboundProxy.apply();
settings.rarInspector=await findRarInspector(settings.rarInspector);
const supportedFormats=['pdf','epub','cbz',...(settings.rarInspector?['cbr']:[])];
// Live holder: Settings saves call connections.apply(), and every service below reads it per call.
const connections=liveConnections(await loadConnections(applicationRoot));
for(const kind of ['settings','connections'])try{keepSavedCopy(applicationRoot,kind);}catch{console.error('A copy of '+kind+'.json could not be kept.');}

const tokenStore=ApiToken.forRoot(applicationRoot,token);
const emptied=emptiedStores('runtime',['metadata','magarr','profiles','monitors']);readOnlyStores('runtime',['metadata','magarr','profiles','monitors']);
const metadata=openStore('runtime/metadata.sqlite',file=>new MetadataStore(file)),jobs=openStore('runtime/magarr.sqlite',file=>new JobStore(file));
const rootFolders=await RootFolders.fromRoot(applicationRoot,{metadata,jobs,libraryRoot:settings.libraryRoot,downloadRoot:settings.downloadRoot,forbiddenRoots:['src','web','scripts','test','config','data','output','dotnet','.git'].map(d=>path.join(applicationRoot,d))});
const opds=await startOptional(applicationRoot,'opds.json',()=>OpdsLibrary.fromRoot(applicationRoot,{rootFolders,metadata,jobs,libraryRoot:settings.libraryRoot}));
const metadataCache=openReplaceable(path.join(applicationRoot,'runtime/metadata-cache.sqlite'),filename=>new MetadataCache({filename}),{label:'The metadata cache'});
const cachedMetadataFetch=createCachedMetadataFetch({metadataCache});
const metadataReconciliation=new MetadataReconciliation(metadata,{fetcher:cachedMetadataFetch});
const magazineIdentity=new MagazineIdentity();const identitySearch=magazineIdentity.search.bind(magazineIdentity);magazineIdentity.search=options=>metadataCache.wrap('wikidata',JSON.stringify(options.query.trim().toLowerCase()),()=>{magazineIdentity.cache.clear();return identitySearch(options);},{ttlHours:remoteMetadataTtlHours});
const magazineMetadata=await MagazineMetadata.fromRoot({root:applicationRoot,metadata,jobs,metadataCache});
const publicationIssues=new PublicationIssues();const issuePreview=publicationIssues.preview.bind(publicationIssues);publicationIssues.preview=options=>{const cached=metadataCache.get('pocketmags-issue',options.sourceUrl);return metadataCache.wrap('pocketmags-issue',options.sourceUrl,async()=>{publicationIssues.cache.clear();return {...await issuePreview(options),coverMetadataVersion:1};},{force:cached!==undefined&&cached.coverMetadataVersion!==1});};
const publicationDiscovery=await PublicationDiscovery.fromRoot(applicationRoot,{metadataCache});
const discoveryProviders=await startOptional(applicationRoot,'discovery-providers.json',()=>DiscoveryProviders.fromRoot(applicationRoot));
const catalogueService=await CatalogueService.fromRoot(applicationRoot,{metadata,publicationIssues,publicationDiscovery,magazineIdentity});
const libraryScan=new LibraryScan({rootFolders,jobs,metadata,catalogue:catalogueService.catalogue,libraryRoot:settings.libraryRoot,pdfinfo:settings.pdfinfo,rarInspector:settings.rarInspector,libraryWatch:settings.libraryWatch});
const systemLog=new SystemLog(jobs.db,settings);
const connect=await startOptional(applicationRoot,'connect.json',()=>Connect.fromRoot(applicationRoot,jobs.db,{metadata,tags:new TagStore(metadata),instanceName:uiHostSettings(settings).instanceName}));
const profiles=openStore('runtime/profiles.sqlite',file=>new ProfileStore(file));
const delayProfiles=new DelayProfiles(jobs.db,profiles,Date.now,{metadata,tags:new TagStore(metadata)});
const prowlarrClient={indexers:async protocol=>new ProwlarrClient(await connections.prowlarr()).indexers(protocol),search:async(...args)=>new ProwlarrClient(await connections.prowlarr()).search(...args),fetchTorrent:async(...args)=>new ProwlarrClient(await connections.prowlarr()).fetchTorrent(...args),getNzb:async(...args)=>new ProwlarrClient(await connections.prowlarr()).getNzb(...args)};
const sourcePolicy=new SourcePolicy({db:jobs.db,metadata,tags:new TagStore(metadata)});
// Clients and indexers that keep failing are named in System > Status and asked again after a growing wait.
const clientHealth=new SourceHealth(),indexerHealth=new SourceHealth({waitSeconds:[0,60,300,900,1800,3600]});
const indexerRegistry=await IndexerRegistry.fromRoot(applicationRoot,{health:indexerHealth,tags:new TagStore(metadata)});
// A Newznab connection saved by an older build becomes an indexer. Until that has worked it is searched as before.
let legacyNewznab=connections.configured.includes('newznab');
if(legacyNewznab)try{await indexerRegistry.adoptLegacy(connections.newznab().config,sourcePolicy.rule('newznab'));legacyNewznab=false;}catch{console.error('The saved Newznab connection could not be moved to Settings > Indexers; it is used as before.');}
const client=combinedIndexers({prowlarr:prowlarrClient,registry:indexerRegistry,health:indexerHealth});
const usenetClient=legacyNewznab?{search:(query,options)=>connections.newznab().search(query,options)}:null;
const search=new SearchService({indexerSettings:indexerSettings({registry:indexerRegistry,policy:sourcePolicy}),supportedFormats,delayPolicy:delayProfiles,sourcePolicy:settings,jobs,metadata,profiles,client,usenetClient,indexerId:connections.indexerId,category:connections.category,statistics:new SearchStatistics(jobs.db),blocklist:new Blocklist(jobs.db)});
// The default Prowlarr indexer and category follow the saved connection without a restart.
Object.defineProperties(search,{indexerId:{get:()=>connections.indexerId,configurable:true},category:{get:()=>connections.category,configurable:true}});
search.ownIndexers=protocol=>indexerRegistry.list(protocol);
const legacyClients=await legacyClientConfigs(connections);
const downloadClients=await ClientRegistry.fromRoot(applicationRoot,{jobs,health:clientHealth,legacy:legacyClients,factories:{qbittorrent:config=>new QbitClient(config),transmission:config=>new TransmissionClient(config),deluge:config=>new DelugeClient(config),rtorrent:config=>new RtorrentClient(config),aria2:config=>new Aria2Client(config),flood:config=>new FloodClient(config),sabnzbd:config=>new SabClient(config),nzbget:config=>new NzbgetClient(config),'usenet-blackhole':config=>new UsenetBlackholeClient(config),'download-station':config=>new DownloadStationClient(config),nzbvortex:config=>new NzbVortexClient(config)}});
// qBittorrent and SABnzbd connections of an older build become ordinary download clients, and leave the old file.
try{await downloadClients.adoptLegacy();const moved=[...(downloadClients.record.adopted||[]),...(legacyNewznab?[]:['newznab'])];if(await stripAdoptedConnections(applicationRoot,moved))connections.apply(await loadConnections(applicationRoot));}catch{console.error('Saved connections could not be moved to their settings pages; they are used as before.');}
indexerRegistry.clients=downloadClients;indexerRegistry.prowlarrConfig=()=>connections.prowlarr();
// Without a download or a search nothing asks a client or indexer, so this task does (System > Tasks).
const connectionChecks=new ConnectionChecks({downloadClients,indexerRegistry,health:{clients:clientHealth,indexers:indexerHealth},prowlarrConfigured:()=>connections.configured.includes('prowlarr')});
const routedQbit=createTorrentRouter({registry:downloadClients,jobs}),publicationTags=issueId=>{const issue=metadata.get('issue',issueId),edition=issue&&metadata.get('edition',issue.document.editionId);return new TagStore(metadata).get().items.filter(tag=>tag.publicationIds.includes(edition?.document.publicationId)).map(tag=>tag.id);};
const torrentAcquisition=new AcquisitionService({downloadClients,publicationTags,rootFolders,search,jobs,client,qbit:routedQbit,root:applicationRoot,downloadRoot:settings.downloadRoot,libraryRoot:settings.libraryRoot});
const sabSubmit={ensurePilotCategory:async dir=>new SabClient(await connections.sab()).ensurePilotCategory(dir),submit:async(bytes,name)=>new SabClient(await connections.sab()).submit(bytes,name)};
const sabAcquisition=new SabAcquisition({downloadClients,publicationTags,rootFolders,failedPolicy:settings,search,jobs,client:{getNzb:async(release,source)=>source==='prowlarr'?client.getNzb(release):connections.newznab().getNzb(release)},sab:sabSubmit,root:applicationRoot,libraryRoot:settings.libraryRoot});
let acquisitionBusy=false;
const acquisition={submit:async (id,options)=>{if(acquisitionBusy)throw Object.assign(new Error('submission_busy'),{status:409,code:'submission_busy'});acquisitionBusy=true;try{return await(search.results.get(id)?.protocol==='usenet'?sabAcquisition.submit(id,options):torrentAcquisition.submit(id,options));}finally{acquisitionBusy=false;}}};
const monitors=openStore('runtime/monitors.sqlite',file=>new MonitorStore(file));
// A main database that is an empty file is not a new installation: Setup and the first start both leave real databases.
// Without the download history every issue would look missing and be downloaded again, so the automatic searches
// stay off for this run and the health page says why.
const historyLost=!firstStart&&emptied.includes('magarr')&&metadata.list('issue').length>0;
if(!firstStart)for(const name of emptied){console.error(name+'.sqlite was an empty file when Magarr started. Restore a backup.');addRecoveryNotice({kind:'emptied',file:name+'.sqlite',searchesOff:historyLost&&name==='magarr'});}
const importLists=await startOptional(applicationRoot,'import-lists.json',()=>ImportLists.fromRoot(applicationRoot,metadata,monitors.db));
const publisherRefresh=new PublisherRefresh({metadata,monitors,jobs,fetchImpl:cachedMetadataFetch});
const monitorWorker=new MonitorWorker({failedPolicy:settings,store:monitors,metadata,profiles,jobs,search,acquisition,publisherRefresh});
const rss=new RssSync({failedPolicy:settings,monitors,metadata,profiles,jobs,search,acquisition});
const manualImporter=new ManualImporter({rootFolders,metadata,jobs,downloadRoot:settings.downloadRoot,libraryRoot:settings.libraryRoot,pdfinfo:settings.pdfinfo,rarInspector:settings.rarInspector,minimumFreeSpaceMiB:importSpaceMiB,metadataSidecars:settings.metadataSidecars,namingTemplate:settings.namingTemplate,sourceMappings:settings.sourceMappings,extraFiles:settings.extraFiles});
const directDownloads=await startOptional(applicationRoot,'direct-downloads.json',()=>DirectDownloads.fromRoot({root:applicationRoot,jobs,metadata,importer:manualImporter,inspect:file=>inspectDocument(file,settings.pdfinfo,settings.rarInspector),downloadRoot:settings.downloadRoot}));
const metadataServer=await MetadataClient.fromRoot(applicationRoot);
const coverRecognition=await CoverRecognition.fromRoot({root:applicationRoot,metadata,manualImporter,pdfinfo:settings.pdfinfo,server:metadataServer});
const coverCheck=new CoverCheck({jobs,metadata,coverRecognition});
const ircDownloads=await startOptional(applicationRoot,'irc-downloads.json',()=>IrcDownloads.fromRoot({root:applicationRoot,jobs,metadata,importer:manualImporter,inspect:file=>inspectDocument(file,settings.pdfinfo,settings.rarInspector),downloadRoot:settings.downloadRoot}));
const relayDownloads=await RelayDownloads.fromRoot({root:applicationRoot,jobs,metadata,importer:manualImporter,inspect:file=>inspectDocument(file,settings.pdfinfo,settings.rarInspector),downloadRoot:settings.downloadRoot});
manualImporter.registerSourceRoot(path.join(applicationRoot,'relay-downloads'));
const directFeeds=await startOptional(applicationRoot,'direct-feeds.json',()=>DirectFeeds.fromRoot(applicationRoot,directDownloads));
const connectionCheck=new ConnectionCheck({connections});
const telegramStore=openReplaceable(path.join(applicationRoot,'runtime','telegram.sqlite'),file=>new TelegramStore(file,{magazinesOnly:true,defaultRoot:path.join(applicationRoot,'telegram-downloads'),forbiddenRoots:[settings.downloadRoot,settings.libraryRoot,...['runtime','downloads','src','web','scripts','test','data','config','docs','licenses','schemas','assessment','output','dotnet','.git'].map(dir=>path.join(applicationRoot,dir))]}),{label:'Telegram'});
const telegram=new TelegramService({store:telegramStore,bridge:new TelegramBridge(applicationRoot),onDownloaded:file=>manualImporter.queueDownloaded({...file,protocol:'telegram'})});
manualImporter.registerSourceRoot(()=>telegramStore.settings().downloadRoot);
const updates=await UpdateChecker.fromRoot(new URL('../',import.meta.url));connect.version=updates.currentVersion;
const passwordAuth=await PasswordAuth.fromRoot(applicationRoot);
// Refuse to go on until Windows has verified who can read the token and the session store.
await protection;
const sessions=openReplaceable(path.join(applicationRoot,'runtime','sessions.sqlite'),file=>new SessionStore(file),{label:'Sign-in',inPlace:true});
sessions.bindToken(passwordAuth.sessionKey(token));
const uiSettings=new UiSettings(applicationRoot),backupScheduler=new BackupScheduler({uiSettings});
uiSettings.downloadClients=downloadClients;uiSettings.connections=connections;uiSettings.cards=downloadClients.adopts===true;
// Indexer options and failed download handling apply as they are saved; everything else in Settings waits for a restart.
uiSettings.onSaved=async kind=>{if(kind!=='settings')return [];const fresh=await loadRuntimeConfig(applicationRoot);search.sourcePolicy=indexerPolicy(fresh);Object.assign(settings,failedDownloadSettings(fresh),indexerPolicy(fresh));return ['indexerOptions','failedDownloads'];};
// Saved here, used at once: the log level and how long events are kept. The ports in use are this copy's own.
uiSettings.applyLive=effective=>{systemLog.logLevel=effective.logLevel;systemLog.logRetentionDays=effective.logRetentionDays;};uiSettings.listening=[settings.port,...(settings.sslEnabled?[settings.sslPort]:[])];
const covers=new Covers({root:applicationRoot,metadata,jobs,magazineMetadata,metadataCache,pdfinfo:settings.pdfinfo,rarInspector:settings.rarInspector});
const tags=new TagStore(metadata);
const plugins=await createPlugins(applicationRoot,{relay:relayDownloads,telegram});
// The title database shipped with the app answers title searches in about a millisecond; without it the ingest file beside the catalogue is scanned.
const addTitleSearch=new AddTitleSearch({metadataServer,catalogue:catalogueService.catalogue,readMainstream:()=>readFile(path.join(applicationRoot,'site/catalogue/mainstream-v1.json'),'utf8'),metadata,publicationDiscovery,magazineIdentity,discoveryProviders,search,telegram,metadataCache});
Object.defineProperty(addTitleSearch,'telegram',{get:()=>plugins.enabled('telegram')?telegram:null});
const magazineAdd=new MagazineAdd({tags,discovery:addTitleSearch,retailDiscovery:publicationDiscovery,publicationIssues,magazineIdentity,metadata,profiles,rootFolders,libraryRoot:settings.libraryRoot});
const magazineAddWorkflow=await MagazineAddWorkflow.fromRoot(applicationRoot,{tags,covers,drafts:magazineAdd,metadata,monitors,profiles,jobs,magazineMetadata,rootFolders});
importLists.titles=catalogueService;importLists.discovery=new ImportListDiscovery({drafts:magazineAdd,workflow:magazineAddWorkflow,profiles,rootFolders});
const downloadProgress=new DownloadProgress({downloadClients,jobs,qbit:routedQbit,sab:{request:async(...args)=>new SabClient(await connections.sab()).request(...args)}});
const taskCommands=new TaskCommands({db:jobs.db});
const acquisitionHistory=new AcquisitionHistory({jobs,metadata});
const libraryReorganize=new LibraryReorganize({jobs,metadata,rootFolders,namingTemplate:settings.namingTemplate,minimumFreeSpaceMiB:importSpaceMiB});
rootFolders.libraryReorganize=libraryReorganize;
const libraryFiles=new LibraryFiles({jobs,metadata,monitors,profiles,rootFolders,downloadRoot:settings.downloadRoot,mediaManagement:settings.mediaManagement,namingTemplate:settings.namingTemplate}),libraryRename=new LibraryRename({files:libraryFiles,jobs,metadata,rootFolders});
jobs.onImported=job=>{libraryFiles.imported(job);};libraryScan.afterScan=result=>libraryFiles.afterScan(result);libraryFiles.start();
const packs=new PackAcquisition({search,jobs,client,downloadClients,qbit:routedQbit,metadata,rootFolders,downloadRoot:settings.downloadRoot,libraryRoot:settings.libraryRoot,inspect:file=>inspectDocument(file,settings.pdfinfo,settings.rarInspector),sourceMappings:settings.sourceMappings,minimumFreeSpaceMiB:importSpaceMiB,namingTemplate:settings.namingTemplate,metadataSidecars:settings.metadataSidecars,extraFiles:settings.extraFiles});
const apiOptions={libraryFiles,libraryRename,indexerRegistry,sourceHealth:{clients:clientHealth,indexers:indexerHealth},connectionChecks,metadataServer,plugins,coverRecognition,packs,downloadClients,sourcePolicy,libraryReorganize,acquisitionHistory,taskCommands,downloadProgress,rootFolders,magazineAdd,magazineAddWorkflow,metadata,jobs,profiles,search,acquisition,monitors,manualImporter,publisherRefresh,connectionCheck,telegram,connect,rss,importLists,systemLog,libraryScan,delayProfiles,outboundProxy,metadataReconciliation,discoveryProviders,catalogueService,publicationDiscovery,addTitleSearch,publicationIssues,magazineIdentity,magazineMetadata,metadataCache,directDownloads,directFeeds,ircDownloads,relayDownloads,opds,updates,passwordAuth,shutdown:stop,restart,sessions,settings,uiSettings,covers,logFiles:new LogFiles({directory:path.join(applicationRoot,'runtime')}),token,tokenStore};
const server=createApi(apiOptions),secureServer=settings.sslEnabled?createApi({...apiOptions,tlsOptions:await loadTlsOptions(settings)}):null;
const worker=new TorrentWorker({health:clientHealth,jobs,metadata,monitors,qbit:routedQbit,pdfinfo:settings.pdfinfo,rarInspector:settings.rarInspector,minimumFreeSpaceMiB:importSpaceMiB,metadataSidecars:settings.metadataSidecars,namingTemplate:settings.namingTemplate,sourceMappings:settings.sourceMappings,extraFiles:settings.extraFiles});
const sab={queue:async()=>new SabClient(await connections.sab()).queue(),history:async()=>new SabClient(await connections.sab()).history()};
// Saved Media Management settings reach the running importers at once: naming format, free-space reserve,
// sidecars, extra files and the library file options. Folders and the port still wait for a restart.
uiSettings.onSettingsSaved=async()=>{
 const saved=await loadRuntimeConfig(applicationRoot),reserve=importReserveMiB(saved);
 for(const name of ['namingTemplate','mediaManagement','minimumFreeSpaceMiB','metadataSidecars','extraFiles'])settings[name]=saved[name];
 for(const part of [manualImporter,libraryReorganize,packs,worker,sabWorker])Object.assign(part,{namingTemplate:saved.namingTemplate,minimumFreeSpaceMiB:reserve,metadataSidecars:saved.metadataSidecars,extraFiles:saved.extraFiles});
 libraryFiles.applySettings(saved);
};
const sabWorker=new SabWorker({downloadClients,jobs,metadata,sab,root:applicationRoot,pdfinfo:settings.pdfinfo,rarInspector:settings.rarInspector,minimumFreeSpaceMiB:importSpaceMiB,metadataSidecars:settings.metadataSidecars,namingTemplate:settings.namingTemplate,sourceMappings:settings.sourceMappings,extraFiles:settings.extraFiles,blocklist:search.blocklist,monitors,failedPolicy:settings});
taskCommands.instrument(packs,'tick',{id:'pack-reconciliation',name:'Reconcile reviewed torrent packs',intervalSeconds:30,resultStatus:r=>r?.checked?'succeeded':'skipped'});
taskCommands.instrument(rss,'tick',{id:'rss-sync',name:'RSS synchronization',intervalSeconds:()=>rss.settings().intervalMinutes*60,enabled:()=>rss.settings().enabled,nextRunAt:()=>rss.settings().nextRunAt,resultStatus:r=>r?.status||'skipped'});
 taskCommands.instrument(magazineMetadata,'tick',{id:'issue-metadata',name:'Refresh monitored issue metadata',intervalSeconds:()=>magazineMetadata.status().settings.intervalHours*3600,enabled:()=>magazineMetadata.status().settings.enabled,resultStatus:r=>r?.refreshed?'succeeded':'skipped'});
 taskCommands.instrument(updates,'check',{id:'check-updates',name:'Check for updates',intervalSeconds:86400,enabled:()=>!!updates.publicKey,resultStatus:r=>r?.status==='unavailable'?'failed':r?.status==='not_configured'?'skipped':'succeeded'});
 taskCommands.instrument(backupScheduler,'tick',{id:'backup-check',name:'Scheduled backup check',intervalSeconds:60,resultStatus:r=>r?.status||'skipped'});
 taskCommands.instrument(monitorWorker,'tick',{id:'monitored-search',name:'Process scheduled issue searches',intervalSeconds:30,enabled:()=>monitors.publications().some(m=>m.enabled)||monitors.list().some(m=>monitors.isEnabled(m))});
 taskCommands.instrument(coverCheck,'tick',{id:'cover-check',name:'Check imported covers',intervalSeconds:60,enabled:()=>coverRecognition.checksImports(),resultStatus:r=>r?.checked?'succeeded':'skipped'});
 taskCommands.instrument(worker,'tick',{id:'torrent-reconciliation',name:'Reconcile torrent downloads',intervalSeconds:30});
 taskCommands.instrument(sabWorker,'tick',{id:'usenet-reconciliation',name:'Reconcile Usenet downloads',intervalSeconds:30});
 taskCommands.instrument(catalogueService,'tick',{id:'catalogue-refresh',name:'Refresh magazine catalogue',intervalSeconds:60,resultStatus:r=>r?.refreshed?'succeeded':'skipped'});
 taskCommands.instrument(connectionChecks,'tick',{id:'connection-check',name:'Check download clients and indexers',intervalSeconds:checkIntervalMs.client/1000,enabled:()=>connectionChecks.sources().length>0,nextRunAt:()=>connectionChecks.nextDueAt(),resultStatus:r=>r?.checked?'succeeded':'skipped'});
 const port=settings.port;
if(!Number.isInteger(port)||port<1024||port>65535)throw new Error('Invalid MAGARR_PORT');
if(secureServer)await new Promise((resolve,reject)=>{secureServer.once('error',reject);secureServer.listen(settings.sslPort,settings.bindAddress,resolve);});
server.listen(port,settings.bindAddress,async()=>{
 await markRestoreHealthy(applicationRoot).catch(()=>console.error('The restore could not be marked as finished; the next start returns to the previous data.'));
 if(closing)return;
 console.log(`Magarr API listening at http://127.0.0.1:${port}; local token file: runtime/api-token`);
 // One feature that cannot start must not keep the others from starting.
 for(const [name,start] of [['system log',()=>systemLog.record('info','startup')],['direct downloads',()=>directDownloads.start()],['direct feeds',()=>directFeeds.start()],['IRC downloads',()=>ircDownloads.start()],['plugins',()=>plugins.start()],['issue metadata',()=>magazineMetadata.start()],['catalogue',()=>catalogueService.start()],
  ['updates',()=>updates.start()],['backups',()=>backupScheduler.start()],['cover checks',()=>coverCheck.start()],['torrent packs',()=>packs.start()],['notifications',()=>connect.start()],['RSS',()=>historyLost||rss.start()],['import lists',()=>importLists.start()],['connection checks',()=>connectionChecks.start()]])
  try{start();}catch(error){console.error('Could not start '+name+' ('+(error?.code||error?.name||'error')+').');}
 // An interrupted addition may wait for a library folder on a share that is not up yet, so it does not hold up the start.
 magazineAddWorkflow.resume().catch(()=>console.error('Interrupted magazine additions could not be resumed.'));
 if(!historyLost)monitorWorker.start().catch(()=>console.error('Monitor initialization failed.'));
 worker.start().catch(()=>console.error('Torrent worker initialization failed; inspect local jobs.'));
 sabWorker.start().catch(()=>console.error('SAB worker initialization failed.'));
});
let closing=false,restartAfterStop=false;
// The Windows service waits 110 seconds and systemd 90. The whole stop stays well inside that, whatever hangs:
// work that did not finish is picked up at the next start exactly as after a crash.
async function stop(){
 if(closing)return;closing=true;
 try{systemLog.record('info','shutdown');}catch{}
 await Promise.all([closeServer(server),closeServer(secureServer)]);
 const late=await stopAll([['catalogue',()=>catalogueService.stop()],['metadata server',()=>metadataServer.close()],['cover checks',()=>coverCheck.stop()],['connection checks',()=>connectionChecks.stop()],['magazine additions',()=>magazineAddWorkflow.stop()],...Object.entries({'issue metadata':magazineMetadata,Relay:relayDownloads,'IRC downloads':ircDownloads,'direct feeds':directFeeds,'direct downloads':directDownloads,'torrent packs':packs,'library scan':libraryScan,'import lists':importLists,RSS:rss,notifications:connect,backups:backupScheduler,updates,Telegram:telegram,'monitored searches':monitorWorker,'torrent downloads':worker,'Usenet downloads':sabWorker}).map(([name,part])=>[name,()=>part.stop()])]);
 if(!late.length)late.push(...await stopAll([['running tasks',()=>taskCommands.drain()]],{deadlineMs:10000}));
 // Stopping twice would wait again for work that is already known to hang. SQLite recovers an open database at the next start.
 if(!late.length)await stopAll([['issue metadata',()=>magazineMetadata.close()],...[catalogueService,magazineAddWorkflow,metadataCache,sessions,telegramStore,monitors,metadata,jobs,profiles].map(store=>['database',()=>store.close()])],{deadlineMs:5000});
 else console.error('Did not finish before the shutdown deadline: '+late.join(', ')+'.');
 leave(late.length>0);
}
function leave(now){
 try{releaseInstance();}catch{}
 let code=0;if(restartAfterStop)try{code=scheduleProcessRestart({applicationRoot,spawnImpl:spawn,supervised:process.platform!=='win32'&&existsSync('/.dockerenv')}).code||0;}catch{console.error('Magarr restart did not start a new process.');}
 if(now)process.exit(code);
 // A connection that some library still holds open must not keep an otherwise finished process alive.
 process.exitCode=code;setTimeout(()=>process.exit(),2000).unref();
}
function restart(){if(closing)return;restartAfterStop=true;stop();}
// A second signal means: now. Every database survives that, as it survives a power cut.
const signalled=()=>{if(closing)leave(true);else stop();};process.on('SIGINT',signalled);process.on('SIGTERM',signalled);



