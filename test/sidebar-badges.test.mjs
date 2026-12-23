import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const app=readFileSync(new URL('../web/app.js',import.meta.url),'utf8');
const css=readFileSync(new URL('../web/style.css',import.meta.url),'utf8');

function extract(source,start,end){
 const from=source.indexOf(start),to=source.indexOf(end,from+start.length);
 assert.ok(from>=0&&to>from,start);
 return source.slice(from,to);
}

const context={};
vm.createContext(context);
vm.runInContext(extract(app,'function isQueuedJob(job){','const sidebarBadges'),context);

test('queue badge counts jobs still on the Queue page and hides finished copies',()=>{
 assert.equal(context.queueBadgeCount(null),0);
 assert.equal(context.queueBadgeCount([
  {state:'downloading'},{state:'attention'},{state:'failed'},{state:'queued'},
  {state:'imported'},{state:'inspected'},{state:'reviewed'},{state:'pack-reviewed'}
 ]),4);
});

test('queue status follows Radarr: failed is danger, attention is warning, otherwise info',()=>{
 const kind=items=>context.sidebarKind(context.queueStatus(items));
 assert.equal(kind(null),'info');
 assert.equal(kind([{state:'downloading'}]),'info');
 assert.equal(kind([{state:'attention'}]),'warning');
 assert.equal(kind([{state:'failed'},{state:'attention'}]),'danger');
 assert.equal(kind([{state:'imported'}]),'info');
});

test('health badge uses Sonarr precedence: any error is danger, otherwise warning, and the count is every issue',()=>{
 const badge=report=>{const result=context.healthBadge(report);return result.count+':'+result.kind;};
 assert.equal(badge({items:[]}),'0:info');
 assert.equal(badge({items:[{severity:'warning'},{severity:'warning'}]}),'2:warning');
 assert.equal(badge({items:[{severity:'error'},{severity:'warning'}]}),'2:danger');
 assert.equal(badge({items:[{severity:'error'}]}),'1:danger');
});

test('sidebar wires Sonarr status slots and refreshes from the existing queue, wanted, and health endpoints',()=>{
 assert.match(app,/items=items\.filter\(j=>isQueuedJob\(j\)\|\|showReviewedPacks/);
 assert.match(app,/title:'Queue',to:'queue',badge:'queue'/);
 assert.match(app,/title:'Status',to:'system',badge:'health'/);
 assert.match(app,/else badgeKey=link\.badge\|\|link\.children\?\.find\(childLink=>childLink\.badge\)\?\.badge\|\|''/);
 assert.match(app,/if\(!entry\?\.count\) return null/);
 const refresh=extract(app,'async function refreshSidebarBadges(){','function buildNavigation(){');
 assert.match(refresh,/api\('jobs'\)/);
 assert.match(refresh,/api\('health'\)/);
 assert.match(refresh,/queueStatus\(jobs\.value\?\.items\)/);
 assert.match(app,/refreshSidebarBadges\(\)/);
 assert.match(app,/setInterval\(\(\)=>\{void queueLifecycle\.poll\(\);if\(authenticated&&!document\.hidden\)void refreshSidebarBadges\(\);\},15000\)/);
});

test('sidebar badge copies Sonarr v4 Label medium warning and danger colors',()=>{
 const badge=css.slice(css.indexOf('nav button .nav-badge{'));
 assert.match(badge,/margin:2px 0 2px auto/);
 assert.match(badge,/padding:2px 5px/);
 assert.match(badge,/border-radius:2px/);
 assert.match(badge,/font-size:12px/);
 assert.match(badge,/nav button \.nav-badge\.warning\{border-color:#ffa500;background-color:#ffa500;color:#fff\}/);
 assert.match(badge,/nav button \.nav-badge\.danger\{border-color:#f05050;background-color:#f05050;color:#fff\}/);
 assert.match(badge,/nav button \.nav-badge\.info\{border-color:#5d9cec;background-color:#5d9cec;color:#fff\}/);
});

test('opening pages does not reload the badge lists until a change or the next interval, and never while the server is lost',async()=>{
 let time=0;const asked=[],client={online:true,changes:0};
 const page={authenticated:true,client,performance:{now:()=>time},document:{querySelector:()=>null},api:async route=>{asked.push(route);return {items:[]};}};
 vm.createContext(page);
 vm.runInContext(extract(app,'function isQueuedJob(job){','function buildNavigation(){'),page);
 const open=async()=>{if(page.badgesAreStale())await page.refreshSidebarBadges();return asked.splice(0).length;};
 assert.equal(await open(),2);assert.equal(await open(),0);
 client.changes++;assert.equal(await open(),2);
 time=15000;assert.equal(await open(),2);
 client.online=false;client.changes++;assert.equal(await open(),0);
 assert.match(app,/if\(badgesAreStale\(\)\)void refreshSidebarBadges\(\)/);
});
