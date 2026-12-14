// Optional developer check. Run from the repository root; see docs/website.md.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {tmpdir} from 'node:os';

const {chromium} = createRequire(import.meta.url)('playwright');
const live = process.argv.includes('--live');
const base = live ? 'https://magarr.media/' : 'https://site.test/';
const browser = await chromium.launch({channel: process.env.SITE_BROWSER || 'chrome'});
const page = await browser.newPage({reducedMotion: 'reduce'});
const errors = [];
page.on('pageerror', error => errors.push(error.message));
page.on('response', response => {
  if (response.url().startsWith(base) && response.status() >= 400) errors.push(response.url());
});
// Serve only the static public tree, without opening a port or contacting a local install.
if (!live) {
  await page.route(`${base}**`, route => {
    const {pathname} = new URL(route.request().url());
    const file = pathname.endsWith('/') ? pathname + 'index.html' : pathname;
    if (!/^\/[\w./-]+$/.test(file) || file.includes('..')) return route.abort();
    return route.fulfill({path: path.join('site', file)});
  });
}
if (process.argv.includes('--fallback-font')) {
  await page.route(/^https:\/\/fonts\.(googleapis|gstatic)\.com\//, route => route.abort());
}

async function checkWidth(label) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert.equal(overflow, 0, `${label}: ${overflow}px horizontal overflow`);
}

async function checkHome(width) {
  await page.setViewportSize({width, height: width < 600 ? 844 : 776});
  await page.evaluate(() => window.scrollTo(0, 0));
  const toggle = page.locator('.nav-toggle');
  const mobileNav = await toggle.isVisible();
  const gap = await page.evaluate(mobile => {
    const rect = selector => document.querySelector(selector).getBoundingClientRect();
    return rect(mobile ? '.nav-toggle' : '.nav-links a').left - rect('.brand').right;
  }, mobileNav);
  assert.ok(gap >= 16, `${width}: only ${gap}px between brand and navigation`);
  if (mobileNav) {
    await toggle.click();
    await page.locator('.nav-links a').first().press('Escape');
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
    assert.ok(await toggle.evaluate(button => button === document.activeElement));
  }

  const gaps = [];
  const dots = page.locator('.slider-dots button');
  assert.equal(await dots.count(), 4);
  const heights = new Set();
  for (let i = 0; i < 4; i++) {
    await dots.nth(i).click();
    assert.equal(await dots.nth(i).getAttribute('aria-current'), 'true');
    const slide = page.locator('.slide.is-active');
    const geometry = await slide.evaluate(el => {
      const rect = selector => document.querySelector(selector).getBoundingClientRect();
      const hero = rect('.hero');
      const copy = rect('.is-active .slide-copy');
      const controls = [...document.querySelectorAll('.hero button')].map(b => b.getBoundingClientRect());
      const images = [...el.querySelectorAll('img')];
      const boxes = images.map(img => img.getBoundingClientRect());
      const overlap = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
      return {
        index: [...document.querySelectorAll('.slide')].indexOf(el),
        height: hero.height,
        gap: Math.min(...boxes.map(box => Math.max(box.left - copy.right, box.top - copy.bottom))),
        images: images.length,
        complete: images.every((img, j) => img.naturalWidth && boxes[j].width > 0 &&
          Math.abs(boxes[j].height - boxes[j].width * img.naturalHeight / img.naturalWidth) < 1),
        clipped: [copy, ...boxes].some(box => box.left < 0 || box.right > innerWidth ||
          box.top < hero.top || box.bottom > hero.bottom || controls.some(button => overlap(box, button))),
        collision: boxes.some((box, j) => boxes.slice(j + 1).some(other => overlap(box, other)))
      };
    });
    const label = `${width}px slide ${i + 1}: ${JSON.stringify(geometry)}`;
    assert.equal(geometry.index, i, label);
    assert.equal(geometry.images, i === 0 ? 4 : 1, label);
    assert.ok(geometry.complete && !geometry.clipped && !geometry.collision && geometry.gap >= 16, label);
    gaps.push(Math.round(geometry.gap));
    heights.add(geometry.height);
    await checkWidth(label);
    if (i === 0 && process.argv.includes('--screenshots') && [390, 930, 1440].includes(width)) {
      await page.mouse.move(0, 0);
      const file = path.join(tmpdir(), `magarr-${live ? 'live' : 'local'}-${width}.png`);
      await page.screenshot({path: file});
      console.log(file);
    }
  }
  assert.equal(heights.size, 1, `${width}: slide changes shift page content`);
  await page.locator('.next').click();
  assert.equal(await dots.first().getAttribute('aria-current'), 'true');
  await page.keyboard.press('ArrowLeft');
  assert.equal(await dots.last().getAttribute('aria-current'), 'true');
  await dots.first().click();
  for (const section of ['features', 'download', 'support', 'home']) {
    if (mobileNav) await toggle.click();
    await page.locator(`.nav-links a[href="#${section}"]`).click();
    assert.equal(new URL(page.url()).hash, '#' + section);
    const top = await page.locator('#' + section).evaluate(el =>
      el.getBoundingClientRect().top - document.querySelector('header').getBoundingClientRect().bottom);
    assert.ok(top >= -1, `${width}: header obscures ${section}`);
    if (section === 'download') {
      for (const name of ['linux', 'nas', 'docker', 'windows']) {
        await page.locator('#tab-' + name).click();
        assert.equal(await page.locator('[data-panel]:visible').getAttribute('data-panel'), name);
        await checkWidth(`${width}px ${name}`);
      }
    }
  }
  console.log(`${width}px: ${mobileNav ? 'menu' : 'Home'} gap ${Math.round(gap)}px; slide gaps ${gaps.join('/')}px`);
}

try {
  await page.goto(base);
  await page.evaluate(() => document.fonts.ready);
  assert.equal(await page.locator('.slider-toggle').getAttribute('aria-label'), 'Play slideshow');
  await page.locator('.slider-toggle').click();
  assert.equal(await page.locator('.slider-toggle').getAttribute('aria-label'), 'Pause slideshow');
  await page.locator('.slider-toggle').click();
  assert.equal(await page.locator('.slider-toggle').getAttribute('aria-label'), 'Play slideshow');
  for (const width of [320, 390, 550, 760, 761, 860, 900, 901, 930, 943, 1024, 1440, 1920]) {
    await checkHome(width);
  }
  await page.goto(base + '#downloads-nas');
  await page.locator('#downloads-nas').waitFor();
  await page.locator('#tab-nas').press('Home');
  assert.ok(await page.locator('#downloads-windows').isVisible());
  // A direct bookmark must work on a new load, not only on hashchange.
  await page.goto(base + '#downloads-linux');
  await page.reload();
  assert.ok(await page.locator('#downloads-linux').isVisible());
  const sitemap = await readFile('site/sitemap.xml', 'utf8');
  const urls = [...sitemap.matchAll(/<loc>https:\/\/magarr\.media\/([^<]+)<\/loc>/g)];
  for (const [, url] of urls) {
    await page.goto(base + url);
    assert.equal(await page.locator('h1').count(), 1, url);
    if (url === 'docs/api/') await page.locator('.api-op-summary').first().click();
    for (const width of [320, 930, 1440]) {
      await page.setViewportSize({width, height: 800});
      await checkWidth(`${url} ${width}px`);
    }
  }
  // Exercise both sides of the invitation cutoff without visiting Discord.
  await page.goto(base + 'wiki/asking-for-help.html#discord');
  const invite = page.locator('#discord [data-invite-code]');
  const expires = Date.parse(await invite.getAttribute('data-expires'));
  const code = await invite.getAttribute('data-invite-code');
  await page.clock.setFixedTime(new Date(expires - 60000));
  await page.goto(base);
  const discord = page.getByRole('link', {name: 'Discord', exact: true});
  assert.equal(await discord.getAttribute('href'), '/wiki/asking-for-help.html#discord');
  await discord.click();
  await page.waitForURL(base + 'wiki/asking-for-help.html#discord', {waitUntil: 'load'});
  assert.ok(await invite.isVisible());
  assert.equal(await invite.locator('a').getAttribute('href'), 'https://discord.gg/' + code);
  await page.clock.setFixedTime(new Date(expires));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  assert.ok(await invite.isHidden());
  await page.reload();
  assert.equal(await page.locator('#discord a[href^="https://discord.gg/"]').count(), 0);
  assert.ok(await page.locator('#discord a[href$="/magarr/discussions"]').isVisible());
  assert.deepEqual(errors, []);
  console.log(`All slides, sections, platform tabs and ${urls.length} secondary pages passed (${base}).`);
} finally {
  await browser.close();
}
