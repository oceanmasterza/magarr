import test from 'node:test';
import assert from 'node:assert/strict';
import {openFolderBrowser, pathSteps} from '../web/folder-browser.js';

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
const settle = () => new Promise(resolve => setImmediate(resolve));
const find = (root, className) => { let found; walk(root, node => { if (!found && String(node.className).split(' ').includes(className)) found = node; }); return found; };
const field = (root, label) => { let found; walk(root, node => { if (node.attributes['aria-label'] === label && node.tagName === 'INPUT') found = node; }); return found; };
const press = async (dialog, name) => { const control = buttons(dialog).find(button => button.textContent === name || button.children.some(child => child.textContent === name)); assert.ok(control, 'No button ' + name); control.onclick(); await settle(); };
const names = dialog => find(dialog, 'folder-list').children.map(line => { let name; walk(line, node => { if (node.className === 'folder-name') name = node.textContent; }); return name; });
const folder = (path, parent, directories, files = []) => [path, {path, current: path, parent, directories: directories.map(name => ({name, path: path.replace(/\\$/, '') + '\\' + name, type: 'folder'})), files, truncated: false, unavailable: null}];
const pages = new Map([
  folder('D:\\rclone\\magazines', 'D:\\rclone', ['2024', '2025'], [{name: 'Vogue.pdf', path: 'D:\\rclone\\magazines\\Vogue.pdf', size: 5242880}]),
  folder('D:\\rclone\\magazines\\2024', 'D:\\rclone\\magazines', []),
  folder('D:\\rclone', 'D:\\', ['magazines']), folder('D:\\', 'computer://', ['rclone']),
  ['computer://', {path: 'computer://', current: null, parent: null, directories: [{name: 'D:\\ (RClone)', path: 'D:\\', type: 'drive', network: '\\\\nas\\media', free: 2 * 1024 ** 4}], files: [], truncated: false, unavailable: null}]
]);
async function withWindow(run) {
  const previous = globalThis.document, seen = [], made = [];
  const api = async (route, options) => {
    if (route === 'browse-places') return {items: [{name: 'Downloads', path: 'D:\\rclone', kind: 'folder'}]};
    if (route === 'manual-browse/folder') { const input = JSON.parse(options.body); made.push(input); pages.set(...folder(input.parent + '\\' + input.name, input.parent, [])); return {path: input.parent + '\\' + input.name}; }
    const directory = new URLSearchParams(route.split('?')[1]).get('directory');
    seen.push(directory);
    const page = pages.get(directory);
    if (!page) return {path: directory, current: null, parent: 'computer://', directories: [], files: [], truncated: false, unavailable: 'selected-folder'};
    return page;
  };
  try {
    globalThis.document = {createElement: tag => new El(tag), body: new El('body')};
    await run({api, seen, made});
  } finally {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  }
}

test('the folder window opens folders, goes up, jumps by path bar and place, and returns the open folder', () => withWindow(async ({api, seen}) => {
  let chosen = null;
  const dialog = openFolderBrowser({api, files: 'documents', current: 'D:\\rclone\\magazines', confirmText: 'Scan this folder', onSelect: path => { chosen = path; }});
  await settle();
  assert.deepEqual(names(dialog), ['2024', '2025', 'Vogue.pdf']);
  assert.match(find(dialog, 'folder-status').textContent, /1 magazine file in this folder/);
  assert.equal(buttons(dialog).some(button => button.textContent.includes('Vogue.pdf')), false, 'files are shown, not chosen, in a folder window');
  await press(dialog, '2024');
  assert.equal(seen.at(-1), 'D:\\rclone\\magazines\\2024');
  assert.match(find(dialog, 'folder-status').textContent, /no subfolders/);
  await press(dialog, 'Up');
  assert.equal(seen.at(-1), 'D:\\rclone\\magazines');
  await press(dialog, 'D:');
  assert.equal(seen.at(-1), 'D:\\');
  await press(dialog, 'This PC');
  assert.deepEqual(names(dialog), ['D:\\ (RClone)']);
  assert.match(find(dialog, 'folder-list').textContent, /nas.media · 2\.0 TB free/);
  assert.equal(buttons(dialog).find(button => button.textContent === 'Scan this folder').disabled, true, 'the drive list is not a folder');
  await press(dialog, 'Downloads');
  assert.equal(seen.at(-1), 'D:\\rclone');
  assert.equal(buttons(dialog).some(button => /delete|move|remove/i.test(button.textContent)), false);
  await press(dialog, 'Scan this folder');
  assert.equal(chosen, 'D:\\rclone');
  assert.equal(dialog.removed, true);
}));
test('a typed path opens on Enter, the filter narrows the list, and an unreadable folder cannot be chosen', () => withWindow(async ({api}) => {
  const dialog = openFolderBrowser({api, current: 'D:\\rclone\\magazines', onSelect() {}}), confirm = () => buttons(dialog).find(button => button.textContent === 'Use this folder');
  await settle();
  const filter = field(dialog, 'Filter this folder');
  filter.value = '2025'; filter.listeners.input[0]();
  assert.deepEqual(names(dialog), ['2025']);
  const path = field(dialog, 'Path');
  path.value = 'D:\\rclone'; path.listeners.input[0]();
  assert.equal(confirm().disabled, true, 'an unopened typed path cannot be confirmed');
  path.listeners.keydown[0]({key: 'Enter', preventDefault() {}}); await settle();
  assert.deepEqual(names(dialog), ['magazines']);
  assert.equal(confirm().disabled, false);
  path.value = 'X:\\missing'; path.listeners.change[0](); await settle();
  assert.match(find(dialog, 'folder-status').textContent, /could not open this folder/);
  assert.equal(path.value, 'X:\\missing');
  assert.equal(confirm().disabled, true);
}));
test('the file window returns one chosen file, and New folder is offered only where a folder may be new', () => withWindow(async ({api, made}) => {
  let chosen = null;
  const files = openFolderBrowser({api, mode: 'file', current: 'D:\\rclone\\magazines', onSelect: path => { chosen = path; }}), use = () => buttons(files).find(button => button.textContent === 'Use this file');
  await settle();
  assert.equal(use().disabled, true);
  assert.equal(buttons(files).some(button => button.textContent === 'New folder'), false);
  await press(files, 'Vogue.pdf');
  use().onclick();
  assert.equal(chosen, 'D:\\rclone\\magazines\\Vogue.pdf');
  const folders = openFolderBrowser({api, allowCreate: true, current: 'D:\\rclone', onSelect: path => { chosen = path; }});
  await settle();
  await press(folders, 'New folder');
  field(folders, 'Name of the new folder').value = 'Library';
  await find(folders, 'folder-new').onsubmit({preventDefault() {}});
  assert.deepEqual(made, [{parent: 'D:\\rclone', name: 'Library'}]);
  await press(folders, 'Use this folder');
  assert.equal(chosen, 'D:\\rclone\\Library');
}));
test('the path bar understands drives, network shares and Linux paths', () => {
  assert.deepEqual(pathSteps('D:\\a\\b').map(step => step.path), ['D:\\', 'D:\\a', 'D:\\a\\b']);
  assert.deepEqual(pathSteps('\\\\nas\\media\\pdf').map(step => step.path), ['\\\\nas\\media\\', '\\\\nas\\media\\pdf']);
  assert.deepEqual(pathSteps('/srv/pdf').map(step => step.path), ['/', '/srv', '/srv/pdf']);
  assert.deepEqual(pathSteps(''), []);
});
