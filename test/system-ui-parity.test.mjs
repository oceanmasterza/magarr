import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import path from 'node:path';

const appJs = path.resolve('web/app.js');

test('System status page matches Arr-style scope and seed-goal copy', async () => {
  const source = await readFile(appJs, 'utf8');
  assert.match(source, /view==='system'\)\{await systemOverview\(root\);/);
  assert.match(source, /async function systemOverview\(root\)\{[^}]*api\('system-status'\),api\('health'\)/s);
  assert.match(source, /Import policy.*seed goal is met/s);
  assert.doesNotMatch(source, /view==='system'\)[^}]*connectionPanel\(\)/s);
  assert.doesNotMatch(source, /view==='system'\)[^}]*publisherPanel\(\)/s);
  assert.doesNotMatch(source, /Magarr personal beta 0\.1\.0/);
  assert.doesNotMatch(source, /qBittorrent with unlimited sharing/);
  assert.match(source, /logs:'Logs'/);
  assert.match(source, /system:'Status'/);
  assert.match(source, /\{title:'Status',to:'system',badge:'health'\},\s*\{title:'Tasks',to:'tasks'\}/);
});