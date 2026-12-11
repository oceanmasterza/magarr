import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import path from 'node:path';

const root = path.resolve('site');
const read = name => readFile(path.join(root, name), 'utf8');

test('public site has the Arr page sections and working platform tabs', async () => {
  const html = await read('index.html');
  for (const id of ['home', 'features', 'download', 'support', 'downloads-windows', 'downloads-linux', 'downloads-macos', 'downloads-nas', 'downloads-docker', 'downloads-others']) {
    assert.match(html, new RegExp(`id="${id}"`));
  }
  assert.match(html, /data-slider/);
  assert.match(html, /data-tabs/);
  assert.doesNotMatch(html, /services\.sonarr\.tv|discord\.gg|opencollective|github\.com\/Magarr/i);
  const syntax = spawnSync(process.execPath, ['--check', path.join(root, 'js', 'site.js')], {encoding: 'utf8'});
  assert.equal(syntax.status, 0, syntax.stderr);
  for (const page of ['donate.html', 'privacy.html', 'source.html', 'css/site.css']) {
    assert.ok((await read(page)).length > 80, page);
  }
  assert.match(await read('robots.txt'), /Sitemap: https:\/\/magarr\.media\/sitemap\.xml/);
  assert.match(await read('sitemap.xml'), /https:\/\/magarr\.media\//);
  assert.match(html, /M5 6h10a3 3 0 0 1 3 3v5a3 3 0 0 1-3 3H9l-4 3v-3H5a3 3 0 0 1-3-3V9a3 3 0 0 1 3-3z/);
  for (const cover of ['cover-sample-weekly.jpg', 'cover-field-journal.jpg', 'cover-city-review.jpg', 'cover-north-notes.jpg']) {
    assert.ok((await read(`img/${cover}`)).length > 1000, cover);
  }
});
