import test from 'node:test';
import assert from 'node:assert/strict';
import {openFolderBrowser} from '../web/folder-browser.js';

class El {
  constructor(tag) {
    this.tagName = String(tag).toUpperCase();
    this.children = [];
    this.attributes = {};
    this.className = '';
    this._text = '';
    this.open = false;
    this.listeners = {};
  }
  get textContent() {
    return this._text + this.children.map(child => child.textContent || '').join('');
  }
  set textContent(value) {
    this._text = value == null ? '' : String(value);
    this.children = [];
  }
  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }
  append(...nodes) {
    this.children.push(...nodes);
  }
  replaceChildren(...nodes) {
    this._text = '';
    this.children = [...nodes];
  }
  addEventListener(type, fn) {
    (this.listeners[type] ||= []).push(fn);
  }
  showModal() {
    this.open = true;
  }
  close() {
    this.open = false;
    this.onclose?.();
  }
  remove() {
    this.removed = true;
  }
}

function walk(node, visit) {
  visit(node);
  for (const child of node.children || []) walk(child, visit);
}
function buttons(root) {
  const found = [];
  walk(root, node => { if (node.tagName === 'BUTTON') found.push(node); });
  return found;
}
function table(dialog) {
  return dialog.children.find(node => node.tagName === 'TABLE');
}

const pages = new Map([
  ['D:\\rclone\\magazines', {path: 'D:\\rclone\\magazines', current: 'D:\\rclone\\magazines', parent: 'D:\\rclone', directories: [{name: '2024', path: 'D:\\rclone\\magazines\\2024', type: 'folder'}], files: [], truncated: false, unavailable: null}],
  ['D:\\rclone', {path: 'D:\\rclone', current: 'D:\\rclone', parent: 'D:\\', directories: [{name: 'magazines', path: 'D:\\rclone\\magazines', type: 'folder'}], files: [], truncated: false, unavailable: null}],
  ['D:\\', {path: 'D:\\', current: 'D:\\', parent: 'computer://', directories: [{name: 'rclone', path: 'D:\\rclone', type: 'folder'}], files: [], truncated: false, unavailable: null}],
  ['computer://', {path: 'computer://', current: null, parent: null, directories: [{name: 'D:\\ (RClone)', path: 'D:\\', type: 'drive'}], files: [], truncated: false, unavailable: null}]
]);

test('file browser goes up with ... and Ok uses the selected folder', async () => {
  const previous = globalThis.document;
  const seen = [];
  const api = async route => {
    const directory = new URLSearchParams(route.split('?')[1]).get('directory');
    seen.push(directory);
    const page = pages.get(directory);
    if (!page) throw new Error('Unexpected browse ' + directory);
    return page;
  };
  try {
    globalThis.document = {createElement: tag => new El(tag), body: new El('body')};
    let chosen = null;
    const dialog = openFolderBrowser({api, current: 'D:\\rclone\\magazines', onSelect: path => { chosen = path; }});
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(dialog.children[0].textContent, 'File Browser');
    const headings = [];
    walk(dialog, node => { if (node.tagName === 'TH') headings.push(node.textContent); });
    assert.deepEqual(headings, ['Type', 'Name']);
    assert.equal(table(dialog).children[1].children[0].textContent, 'Parent');
    assert.equal(table(dialog).children[1].children[1].textContent, '...');
    assert.equal(table(dialog).children[2].children[0].textContent, 'Folder');
    assert.equal(table(dialog).children[2].children[1].textContent, '2024');
    buttons(dialog).find(button => button.textContent === '...').onclick();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(seen.at(-1), 'D:\\rclone');
    buttons(dialog).find(button => button.textContent === '...').onclick();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(seen.at(-1), 'D:\\');
    buttons(dialog).find(button => button.textContent === '...').onclick();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(seen.at(-1), 'computer://');
    assert.equal(table(dialog).children[1].children[0].textContent, 'Drive');
    assert.equal(table(dialog).children[1].children[1].textContent, 'D:\\ (RClone)');
    buttons(dialog).find(button => button.textContent === 'D:\\ (RClone)').onclick();
    await new Promise(resolve => setImmediate(resolve));
    const labels = buttons(dialog).map(button => button.textContent);
    assert.ok(labels.includes('Cancel'));
    assert.ok(labels.includes('Ok'));
    assert.equal(labels.some(label => /delete|move|remove/i.test(label)), false);
    buttons(dialog).find(button => button.textContent === 'Ok').onclick();
    assert.equal(chosen, 'D:\\');
    const again = openFolderBrowser({api, current: 'D:\\rclone\\magazines', onSelect: path => { chosen = path; }});
    await new Promise(resolve => setImmediate(resolve));
    const input = again.children.find(node => node.tagName === 'INPUT');
    input.value = 'G:\\rclone\\pdfs';
    for (const listener of input.listeners.input || []) listener();
    buttons(again).find(button => button.textContent === 'Ok').onclick();
    assert.equal(chosen, 'G:\\rclone\\pdfs');
  } finally {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  }
});

test('file browser opens every clicked folder, with no depth limit', async () => {
  const levels = [
    ['C:\\Dev\\Magarr', 'C:\\Dev', [{name: 'src', path: 'C:\\Dev\\Magarr\\src', type: 'folder'}]],
    ['C:\\Dev\\Magarr\\src', 'C:\\Dev\\Magarr', [{name: 'NzbDrone.Core', path: 'C:\\Dev\\Magarr\\src\\NzbDrone.Core', type: 'folder'}]],
    ['C:\\Dev\\Magarr\\src\\NzbDrone.Core', 'C:\\Dev\\Magarr\\src', [{name: 'MediaFiles', path: 'C:\\Dev\\Magarr\\src\\NzbDrone.Core\\MediaFiles', type: 'folder'}]],
    ['C:\\Dev\\Magarr\\src\\NzbDrone.Core\\MediaFiles', 'C:\\Dev\\Magarr\\src\\NzbDrone.Core', [{name: 'EpisodeImport', path: 'C:\\Dev\\Magarr\\src\\NzbDrone.Core\\MediaFiles\\EpisodeImport', type: 'folder'}]]
  ];
  const pages = new Map(levels.map(([folder, parent, directories]) => [folder, {path: folder, current: folder, parent, directories, files: [], truncated: false, unavailable: null}]));
  const previous = globalThis.document;
  const seen = [];
  const api = async route => {
    const directory = new URLSearchParams(route.split('?')[1]).get('directory');
    seen.push(directory);
    const page = pages.get(directory);
    if (!page) throw new Error('Unexpected browse ' + directory);
    return page;
  };
  try {
    globalThis.document = {createElement: tag => new El(tag), body: new El('body')};
    const dialog = openFolderBrowser({api, current: 'C:\\Dev\\Magarr', onSelect() {}});
    await new Promise(resolve => setImmediate(resolve));
    const status = () => dialog.children[3].textContent;
    const click = async name => {
      buttons(dialog).find(button => button.textContent === name).onclick();
      await new Promise(resolve => setImmediate(resolve));
    };
    assert.equal(status(), '');
    assert.equal(table(dialog).children[2].children[1].textContent, 'src');
    await click('src');
    assert.equal(seen.at(-1), 'C:\\Dev\\Magarr\\src');
    assert.equal(status(), '');
    assert.equal(table(dialog).children[2].children[1].textContent, 'NzbDrone.Core');
    await click('NzbDrone.Core');
    assert.equal(seen.at(-1), 'C:\\Dev\\Magarr\\src\\NzbDrone.Core');
    assert.equal(status().includes('No subfolders'), false);
    assert.equal(status().includes('could not be read'), false);
    await click('MediaFiles');
    assert.equal(seen.at(-1), 'C:\\Dev\\Magarr\\src\\NzbDrone.Core\\MediaFiles');
    assert.equal(table(dialog).children[2].children[1].textContent, 'EpisodeImport');
    await click('...');
    assert.equal(seen.at(-1), 'C:\\Dev\\Magarr\\src\\NzbDrone.Core');
    assert.deepEqual(seen, [
      'C:\\Dev\\Magarr',
      'C:\\Dev\\Magarr\\src',
      'C:\\Dev\\Magarr\\src\\NzbDrone.Core',
      'C:\\Dev\\Magarr\\src\\NzbDrone.Core\\MediaFiles',
      'C:\\Dev\\Magarr\\src\\NzbDrone.Core'
    ]);
  } finally {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  }
});
