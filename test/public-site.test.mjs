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
  assert.match(html, /<a class="download-link" href="https:\/\/github.com\/oceanmasterza\/magarr\/releases\/download\/v0\.1\.0-windows-beta\/Magarr-0\.1\.0-windows-x64-beta\.exe">Download Magarr 0\.1\.0 Windows x64 beta<\/a>/);
  assert.doesNotMatch(html, /download-link" href="https:\/\/github.com\/oceanmasterza\/magarr\/releases\/tag\/v0\.1\.0-windows-beta"/);
  assert.match(html, /7b9ce63694bca8686de70d0cd94ac392e24848ab5f3e256288287ce365bde35a/);
  assert.match(html, /bac73a3f00971f191f6f947aaf3bbbff68df7e2b9c49347e7829110a6fcdc2cb/);
  assert.match(html, /unsigned/);
  assert.match(html, /not a supported package/);
  assert.doesNotMatch(html, /cover-sample-weekly|Sample Weekly|Field Journal|City Review|North Notes|Prefer the SHA-256 on the release page/);
  const css = await read('css/site.css');
  assert.doesNotMatch(css, /cover-sample-weekly|cover-field-journal|cover-city-review|cover-north-notes/);
  assert.match(css, /--slide-art-w:\s*280px/);
  assert.match(css, /\.slide-art img \{[^}]*width:\s*100%/);
  assert.equal(html.match(/class="slide-art"/g).length, 4);
  assert.doesNotMatch(html, /Publication posters and issue progress|Review a release, then send it on|Issues by cover month/);
  for (const cover of ['cover-magpi-161.jpg', 'cover-pc-gamer-406.jpg', 'cover-linux-format-325.jpg', 'cover-bbc-history-2024-01.jpg']) {
    const bytes = await readFile(path.join(root, 'img', cover));
    assert.ok(bytes.length > 10000, cover);
    assert.equal(bytes[0], 0xff, cover);
    assert.equal(bytes[1], 0xd8, cover);
    assert.match(html, new RegExp(cover));
  }
});
