import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import path from 'node:path';

const root = path.resolve('.');
const read = rel => readFile(path.join(root, rel), 'utf8');
const invite = /https:\/\/discord\.gg\/h8zwRg8j/;

test('repo support surfaces list the Magarr Discord and stay off Sonarr support', async () => {
  const files = [
    'README.md',
    'CONTRIBUTING.md',
    '.github/ISSUE_TEMPLATE/config.yml',
    'docs/first-login.md'
  ];
  for (const file of files) {
    const text = await read(file);
    assert.match(text, invite, file);
    assert.doesNotMatch(text, /no Discord server|Discord is being arranged|services\.sonarr\.tv\/discord/i, file);
  }
  const config = await read('.github/ISSUE_TEMPLATE/config.yml');
  assert.match(config, /name: Discord/);
  assert.match(config, /url: https:\/\/discord\.gg\/h8zwRg8j/);
});