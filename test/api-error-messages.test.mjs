import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {apiErrorMessage, errorCodeMessage} from '../web/api-errors.js';

const read = name => readFileSync(new URL('../' + name, import.meta.url), 'utf8');
const names = folder => readdirSync(new URL('../' + folder, import.meta.url)).filter(name => /\.m?js$/.test(name)).map(name => folder + '/' + name);
const code = String.raw`['"\`]([a-z0-9]+(?:_[a-z0-9]+)+)['"\`]`;
// The ways src/ attaches a code to an error that the API sends to the browser.
const thrown = [
  new RegExp(String.raw`\b(?:fail|failure|problem|refuse|fault|coded|lockError)\(\s*(?:\d{3}\s*,\s*)?` + code, 'g'),
  new RegExp(String.raw`\b(?:code|error|workerError)\s*:\s*` + code, 'g'),
  new RegExp(String.raw`\bError\(\s*` + code, 'g')
];
// Words that sit in a code's place without being an error a person sees.
// request_failed stands for "no code", so the status decides the words.
const notErrors = new Set(['regular_cover_period_estimate', 'restored_backup', 'request_failed']);

test('every error code the API can send has plain words in the browser', () => {
  const pages = names('web').filter(name => name !== 'web/api-errors.js').map(read).join('\n');
  const raw = [];
  for (const name of names('src')) {
    const source = read(name);
    for (const pattern of thrown) for (const [, found] of source.matchAll(pattern)) {
      if (notErrors.has(found)) continue;
      const shared = errorCodeMessage(found) !== found.replaceAll('_', ' ');
      // A page with its own list of messages names the code itself.
      const local = new RegExp(`(?<![a-z0-9_])${found}(?![a-z0-9_])`).test(pages);
      if (!shared && !local) raw.push(`${found} (${name})`);
    }
  }
  assert.deepEqual([...new Set(raw)].sort(), []);
});

test('messages are sentences, say magazine and never show a code', () => {
  const source = read('web/api-errors.js');
  const messages = [...source.matchAll(/(?:^|,)\s*([a-z0-9_]+):'((?:[^'\\]|\\.)*)'/gm)].map(match => [match[1], match[2].replace(/\\(.)/g, '$1')]);
  assert.ok(messages.length > 500, String(messages.length));
  for (const [name, message] of messages) {
    assert.match(message, /^[A-Z"“][^\n]*[.?)]$/, name);
    assert.doesNotMatch(message, /\b[a-z]+_[a-z_]+\b/, name);
    assert.doesNotMatch(message, /\bpublications?\b/i, name);
  }
  assert.equal(apiErrorMessage(504, 'metadata_server_timeout'), 'The Magarr server took too long to answer. Try again in a minute.');
  assert.equal(apiErrorMessage(400, 'no_such_code_here'), 'Request failed (400): no such code here.');
  assert.equal(apiErrorMessage(500), 'Request failed (500).');
});
