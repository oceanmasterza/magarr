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

test('wanted badge counts monitored missing issues only',()=>{
 assert.equal(context.wantedBadgeCount([
  {status:'missing',monitored:true},
  {status:'missing',monitored:false},
  {status:'missing'},
  {status:'in-progress',monitored:true},
  {status:'attention',monitored:true},
  {status:'metadata-review',monitored:true},
  {status:'available',monitored:true}
 ]),1);
 assert.equal(context.wantedBadgeCount(undefined),0);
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
 assert.match(app,/add\('Queue','queue',icons\.queue,false,'','queue'\)/);
 assert.match(app,/add\('Wanted','backlog',icons\.wanted,false,'','wanted'\)/);
 assert.match(app,/systemOpen\?'':'health'/);
 assert.match(app,/systemOpen\?'health':''/);
 assert.match(app,/if\(!entry\?\.count\) return null/);
 const refresh=extract(app,'async function refreshSidebarBadges(){','function buildNavigation(){');
 assert.match(refresh,/api\('jobs'\)/);
 assert.match(refresh,/api\('backlog'\)/);
 assert.match(refresh,/api\('health'\)/);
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
