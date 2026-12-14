import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import path from 'node:path';

const root = path.resolve('.');
const read = rel => readFile(path.join(root, rel), 'utf8');
const supportPage = 'https://magarr.media/wiki/asking-for-help.html#discord';

test('community links use the stable Magarr Discord page rather than expiring invites', async () => {
  const files = [
    'README.md',
    'CONTRIBUTING.md',
    '.github/ISSUE_TEMPLATE/config.yml',
    '.github/ISSUE_TEMPLATE/bug_report.yml',
    '.github/ISSUE_TEMPLATE/feature_request.yml',
    'docs/beta-checklist.md',
    'docs/website.md',
    'docs/first-login.md'
  ];
  for (const file of files) {
    const text = await read(file);
    assert.ok(text.includes(supportPage), file);
    assert.doesNotMatch(text, /discord\.gg\/|discord(?:app)?\.com\/invite\//i, file);
    assert.doesNotMatch(text, /no Discord server|Discord is being arranged|services\.sonarr\.tv\/discord/i, file);
  }
  const config = await read('.github/ISSUE_TEMPLATE/config.yml');
  assert.match(config, /name: Discord/);
  assert.ok(config.includes(`url: "${supportPage}"`));
});