import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fillImportIssueSelect, importIssuePlaceholder, matchingImportIssues} from '../web/import-issue-choices.js';

const publications = [
  {id: 'magpi', document: {title: 'Raspberry Pi Official Magazine', aliases: ['The MagPi', 'MagPi', 'Raspberry Pi']}},
  {id: 'history', document: {title: 'BBC History Magazine', aliases: ['BBC History']}},
  {id: 'science', document: {title: 'BBC Science Focus', aliases: []}},
  {id: 'linux', document: {title: 'Linux Format', aliases: []}},
  {id: 'economist', document: {title: 'The Economist', aliases: []}},
  {id: 'geo', document: {title: 'National Geographic', aliases: []}},
  {id: 'camera', document: {title: 'Digital Camera', aliases: ['Digital Camera World']}},
  {id: 'photo', document: {title: 'Photographie Élite', aliases: []}}
];
const editions = [
  {id: 'magpi-en', document: {publicationId: 'magpi', label: 'English'}},
  {id: 'history-en', document: {publicationId: 'history', label: 'English'}},
  {id: 'science-en', document: {publicationId: 'science', label: 'English'}},
  {id: 'linux-en', document: {publicationId: 'linux', label: 'English'}},
  {id: 'economist-en', document: {publicationId: 'economist', label: 'English'}},
  {id: 'geo-en', document: {publicationId: 'geo', label: 'English'}},
  {id: 'camera-en', document: {publicationId: 'camera', label: 'English'}},
  {id: 'photo-fr', document: {publicationId: 'photo', label: 'French'}}
];
const issues = [
  {id: 'magpi-137', document: {editionId: 'magpi-en', coverLabel: 'January 2024'}},
  {id: 'magpi-138', document: {editionId: 'magpi-en', coverLabel: 'February 2024'}},
  {id: 'history-1', document: {editionId: 'history-en', coverLabel: 'March 2024'}},
  {id: 'science-1', document: {editionId: 'science-en', coverLabel: 'March 2024'}},
  {id: 'linux-325', document: {editionId: 'linux-en', coverLabel: 'March 2025'}},
  {id: 'economist-1', document: {editionId: 'economist-en', coverLabel: '4 January 2025'}},
  {id: 'geo-1', document: {editionId: 'geo-en', coverLabel: 'January 2024'}},
  {id: 'camera-1', document: {editionId: 'camera-en', coverLabel: 'June 2024'}},
  {id: 'photo-1', document: {editionId: 'photo-fr', coverLabel: 'Mai 2024'}}
];
const catalogue = {issues, editions, publications};
const ids = name => matchingImportIssues(name, catalogue).map(choice => choice.id);

test('import choices keep every issue of a magazine whose title matches the file name', () => {
  assert.deepEqual(ids('The MagPi/137.pdf'), ['magpi-138', 'magpi-137']);
  assert.deepEqual(ids('MagPi Issue 138.pdf'), ['magpi-138', 'magpi-137']);
  assert.deepEqual(ids('Raspberry Pi Official Magazine January 2024.pdf'), ['magpi-138', 'magpi-137']);
  assert.deepEqual(ids('Raspberry Pi Magazine January 2024.pdf'), ['magpi-138', 'magpi-137']);
  assert.deepEqual(ids('Linux.Format.UK.325.HQ.pdf'), ['linux-325']);
  assert.deepEqual(ids('BBC History.pdf'), ['history-1']);
  assert.deepEqual(ids('Format Linux.pdf'), ['linux-325']);
  assert.deepEqual(ids('Photographie Elite.pdf'), ['photo-1']);
  assert.deepEqual(ids('Digital Camera World.pdf'), ['camera-1']);
  assert.match(matchingImportIssues('The MagPi 137.pdf', catalogue)[0].label, /Raspberry Pi Official Magazine · English · /);
});

test('weak, sibling, and unrelated titles are not offered', () => {
  for (const name of [
    'Raspberry Pi 5.pdf',
    'Raspberry Pi.pdf',
    'BBC History Revealed.pdf',
    'Science.pdf',
    'National Geographic Kids March 2024.pdf',
    'The Economist Intelligence Unit.pdf',
    'Digital Camera User.pdf',
    'Linux User and Developer.pdf',
    'notes.pdf',
    'PC.pdf',
    '137.pdf',
    'BBC.pdf',
    'History.pdf',
    'Official Magazine.pdf'
  ]) assert.deepEqual(ids(name), [], name);
});

test('empty and no-match placeholders stay explicit', () => {
  assert.equal(importIssuePlaceholder('', 0), 'Enter a file name to see similar magazines');
  assert.equal(importIssuePlaceholder('   ', 0), 'Enter a file name to see similar magazines');
  assert.equal(importIssuePlaceholder('137.pdf', 0), 'No magazine name found in this file');
  assert.equal(importIssuePlaceholder('May 2024.pdf', 0), 'No magazine name found in this file');
  assert.equal(importIssuePlaceholder('notes.pdf', 0), 'No similar catalogue title');
  assert.equal(importIssuePlaceholder('The MagPi 137.pdf', 2), 'Choose the matching magazine issue');
});

test('dropdown fill offers only similar issues and a no-match choice', () => {
  const select = {value: 'stale', children: [], replaceChildren(...nodes){this.children = [...nodes];}, append(node){this.children.push(node);}};
  const createOption = text => ({textContent: text, value: ''});
  const matched = fillImportIssueSelect(select, 'BBC History Magazine March 2024.pdf', catalogue, {createOption});
  assert.deepEqual(matched.map(choice => choice.id), ['history-1']);
  assert.deepEqual(select.children.map(option => option.textContent), ['Choose the matching magazine issue', 'BBC History Magazine · English · March 2024']);
  assert.equal(select.children[1].value, 'history-1');
  assert.equal(select.value, '');
  fillImportIssueSelect(select, '', catalogue, {createOption});
  assert.deepEqual(select.children.map(option => option.value), ['']);
  assert.equal(select.children[0].textContent, 'Enter a file name to see similar magazines');
  fillImportIssueSelect(select, 'Raspberry Pi 5 Beginner Guide.pdf', catalogue, {createOption, emptyLabel: choices => choices.length ? 'Skip this file' : undefined});
  assert.equal(select.children.length, 1);
  assert.equal(select.children[0].textContent, 'No similar catalogue title');
  assert.equal(select.children[0].value, '');
});

test('manual import page asks the matcher for both issue dropdowns', () => {
  const source = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');
  const manual = source.slice(source.indexOf("view==='manual'"), source.indexOf("view==='cutoff'"));
  assert.match(manual, /fillImportIssueSelect\(select,input\.value,catalogue/);
  const bulk = readFileSync(new URL('../web/bulk-import.js', import.meta.url), 'utf8');
  assert.match(bulk, /recognizeImport\(file\.relativePath,catalogue\)/);
  assert.equal(manual.includes("issue.id+' · '+issue.document.coverLabel"), false);
});
