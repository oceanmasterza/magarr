import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import path from 'node:path';

const appJs = path.resolve('web/app.js');

test('System status page matches Arr-style scope and seed-goal copy', async () => {
  const source = await readFile(appJs, 'utf8');
  assert.match(source, /view==='system'\)\{await systemOverview\(root\);/);
  assert.match(source, /async function systemOverview\(root\)\{[^}]*api\('system-status'\),api\('health'\)/s);
  assert.doesNotMatch(source, /Import policy/);
  assert.doesNotMatch(source, /view==='system'\)[^}]*connectionPanel\(\)/s);
  assert.doesNotMatch(source, /view==='system'\)[^}]*publisherPanel\(\)/s);
  assert.doesNotMatch(source, /Magarr personal beta 0\.1\.0/);
  assert.doesNotMatch(source, /qBittorrent with unlimited sharing/);
  assert.match(source, /logs:'Events',logfiles:'Log Files'/);
  assert.match(source, /\{title:'Events',to:'logs'\},\s*\{title:'Log Files',to:'logfiles'\}/);
  assert.match(source, /system:'Status'/);
  assert.match(source, /\{title:'Status',to:'system',badge:'health'\},\s*\{title:'Tasks',to:'tasks'\}/);
});test('queue history and the Events status line use the chosen date format and plain words',async()=>{
 const source=await (await import('node:fs/promises')).readFile(new URL('../web/app.js',import.meta.url),'utf8');
 assert.match(source,/displayTime\(event\.at\)\+' · '\+readableStatus\(event\.event\)/);
 assert.doesNotMatch(source,/el\('p',event\.at\+/);assert.doesNotMatch(source,/newest 500 entries/);
 assert.match(source,/'Queue is empty'/);assert.match(source,/'No files'/);assert.match(source,/'No events found'/);assert.match(await (await import('node:fs/promises')).readFile(new URL('../web/backups-page.js',import.meta.url),'utf8'),/'No backups are available'/);
 assert.doesNotMatch(source,/Downloads appear here after a search grabs a release|recorded files\. Multiple sources may contain the same issue|Check library copies against their saved hashes/);
});
test('the Issues page is one table by date without counters or developer wording',async()=>{
 const source=await readFile(new URL('../web/app.js',import.meta.url),'utf8');
 assert.match(source,/view==='catalogue'\?\['Monitored','Magazine','#','Title','Cover date','Status','Actions'\]/);
 assert.match(source,/newestFirst=sortByDateNewestFirst\(issues\.items\)/);assert.match(source,/for\(const issue of newestFirst\)/);
 assert.doesNotMatch(source,/no issue number|Catalogued issues|Edition and number|Export catalogue JSON|Filter issues by title or cover label/);
});
