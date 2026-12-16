// Run from a disposable installation's app directory, including via docker exec -i.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';

const origin = `http://127.0.0.1:${Number(process.env.MAGARR_PORT || 8786)}`;
let ui;
for (let attempt = 0; attempt < 180; ++attempt) {
  ui = await fetch(origin, {signal: AbortSignal.timeout(2000)}).catch(() => null);
  if (ui?.ok) break;
  await delay(500);
}
assert.ok(ui?.ok, 'Magarr UI did not become ready');
const html = await ui.text();
assert.match(html, /Magazine library/);
assert.match(html, /id="account-setup-form"/);
assert.match(html, />Create Magarr login</);
const authUi = await fetch(new URL('/auth-ui.js', origin), {signal: AbortSignal.timeout(5000)});
assert.equal(authUi.status, 200, 'auth-ui.js');
assert.match(await authUi.text(), /setupRequired\?'Create your Magarr login'/);
const token = (await readFile('runtime/api-token', 'utf8')).trim();
async function api(path, auth = true) {
  const response = await fetch(`${origin}/api/v1/${path}`, {
    headers: auth ? {Authorization: `Bearer ${token}`} : {},
    signal: AbortSignal.timeout(5000)
  });
  assert.equal(response.status, 200, path);
  return response.json();
}
assert.equal((await api('auth/options', false)).setupRequired, true);
const lists = await api('import-lists');
assert.ok(lists.items.some(list => list.id === 'magarr-mainstream' && !list.enabled));
const health = await api('health');
console.log(`LINUX_UI_OK status=${health.status} issues=${health.items.map(i => i.id).join(',') || 'none'}`);
assert.equal(health.status, 'healthy', JSON.stringify(health.items));
