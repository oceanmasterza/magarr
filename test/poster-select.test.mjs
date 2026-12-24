import test from 'node:test';
import assert from 'node:assert/strict';
import {bindPosterSelect} from '../web/poster-select.js';

class ClassList {
  constructor(node) {
    this.node = node;
    this.tokens = new Set();
  }
  sync() { this.node._className = [...this.tokens].join(' '); }
  add(...names) { for (const name of names) if (name) this.tokens.add(name); this.sync(); }
  remove(...names) { for (const name of names) this.tokens.delete(name); this.sync(); }
  toggle(name, force) {
    const next = force === undefined ? !this.tokens.has(name) : !!force;
    if (next) this.tokens.add(name); else this.tokens.delete(name);
    this.sync();
    return next;
  }
  contains(name) { return this.tokens.has(name); }
}

class Node {
  constructor(tag) {
    this.tagName = String(tag).toUpperCase();
    this.children = [];
    this.parent = null;
    this.dataset = {};
    this.attributes = {};
    this.hidden = false;
    this.type = '';
    this._text = '';
    this._className = '';
    this.listeners = {};
    this.classList = new ClassList(this);
  }
  get className() { return this._className; }
  set className(value) {
    this._className = String(value ?? '');
    this.classList.tokens = new Set(this._className.split(/\s+/).filter(Boolean));
  }
  get textContent() {
    return this.children.length ? this._text + this.children.map(child => child.textContent).join('') : this._text;
  }
  set textContent(value) { this._text = String(value); this.children = []; }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  getAttribute(name) { return Object.hasOwn(this.attributes, name) ? this.attributes[name] : null; }
  append(...nodes) { for (const node of nodes.flat()) { detach(node); node.parent = this; this.children.push(node); } }
  prepend(...nodes) {
    const items = nodes.flat();
    for (const node of items) detach(node);
    this.children.unshift(...items);
    for (const node of items) node.parent = this;
  }
  replaceChildren(...nodes) {
    for (const child of [...this.children]) detach(child);
    this.append(...nodes);
  }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  matches(selector) {
    const parts = selector.split('.').filter(Boolean);
    const tag = selector.startsWith('.') ? '' : parts[0].toUpperCase();
    const classes = selector.startsWith('.') ? parts : parts.slice(1);
    if (tag && this.tagName !== tag) return false;
    return classes.every(name => this.classList.contains(name));
  }
  querySelectorAll(selector) {
    if (selector.startsWith(':scope>')) return this.children.filter(child => child.matches(selector.slice(':scope>'.length)));
    const found = [];
    const walk = node => {
      for (const child of node.children) {
        if (child.matches(selector)) found.push(child);
        walk(child);
      }
    };
    walk(this);
    return found;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }
}

function detach(node) {
  if (!node?.parent) return;
  const index = node.parent.children.indexOf(node);
  if (index >= 0) node.parent.children.splice(index, 1);
  node.parent = null;
}

function fire(node, type, extra = {}) {
  const event = {shiftKey: false, key: '', stopped: false, ...extra};
  event.stopPropagation = () => { event.stopped = true; };
  const deliver = current => {
    for (const fn of current.listeners[type] || []) fn(event);
    if (event.stopped) return;
    if (type === 'click' && typeof current.onclick === 'function') current.onclick(event);
    if (event.stopped || !current.parent) return;
    deliver(current.parent);
  };
  deliver(node);
  return event;
}

function documentStub() { return {createElement: tag => new Node(tag)}; }

function tile(doc, id, title) {
  const node = doc.createElement('button');
  node.className = 'publication-tile';
  node.type = 'button';
  if (id) node.dataset.publicationId = id;
  const poster = doc.createElement('div');
  poster.className = 'publication-poster';
  const nested = doc.createElement('strong');
  nested.textContent = 'Poster ' + title;
  poster.append(nested);
  const name = doc.createElement('strong');
  name.textContent = title;
  const meta = doc.createElement('span');
  meta.textContent = '1 / 2 issues in library';
  node.append(poster, name, meta);
  return node;
}

function selectButton(node) { return node.querySelector(':scope>button.poster-select'); }
function pressed(node) { return selectButton(node).getAttribute('aria-pressed') === 'true'; }

function setup(ids = [['a', 'Alpha'], ['b', 'Beta'], ['c', 'Gamma'], ['d', 'Delta']]) {
  const doc = documentStub();
  const grid = doc.createElement('div');
  const edited = [];
  const ui = bindPosterSelect(grid, {onEdit: ids => edited.push([...ids]), document: doc});
  const tiles = ids.map(([id, title]) => tile(doc, id, title));
  grid.append(...tiles);
  ui.refresh();
  return {doc, grid, ui, tiles, edited};
}

test('poster select toggles a tile without activating it', () => {
  const {ui, tiles} = setup([['a', 'Alpha']]);
  const [magazine] = tiles;
  let opened = 0;
  magazine.onclick = () => { opened += 1; };
  const button = selectButton(magazine);
  assert.equal(magazine.children[0], button);
  assert.equal(button.tagName, 'BUTTON');
  assert.equal(button.type, 'button');
  assert.equal(button.getAttribute('aria-label'), 'Select Alpha');
  assert.equal(button.classList.contains('poster-select'), true);
  assert.equal(pressed(magazine), false);
  assert.equal(ui.bar.hidden, true);
  assert.equal(ui.bar.classList.contains('poster-select-bar'), true);

  fire(magazine, 'click');
  assert.equal(opened, 1);
  assert.deepEqual(ui.selectedIds(), []);
  assert.equal(pressed(magazine), false);

  const event = fire(button, 'click');
  assert.equal(event.stopped, true);
  assert.equal(opened, 1);
  assert.equal(pressed(magazine), true);
  assert.equal(button.classList.contains('is-selected'), true);
  assert.equal(ui.bar.hidden, false);
  assert.equal(ui.bar.querySelector('span').textContent, '1 magazine selected');
  assert.deepEqual(ui.selectedIds(), ['a']);

  fire(button, 'click');
  assert.equal(pressed(magazine), false);
  assert.equal(button.classList.contains('is-selected'), false);
  assert.equal(button.getAttribute('aria-pressed'), 'false');
  assert.equal(ui.bar.hidden, true);
  assert.deepEqual(ui.selectedIds(), []);
});

test('shift-click selects the inclusive range between posters', () => {
  const {ui, tiles} = setup();
  fire(selectButton(tiles[0]), 'click');
  const ranged = fire(selectButton(tiles[2]), 'click', {shiftKey: true});
  assert.equal(ranged.stopped, true);
  assert.deepEqual(tiles.map(pressed), [true, true, true, false]);
  assert.deepEqual(ui.selectedIds(), ['a', 'b', 'c']);
  assert.equal(ui.bar.querySelector('span').textContent, '3 magazines selected');

  fire(selectButton(tiles[3]), 'click');
  fire(selectButton(tiles[1]), 'click', {shiftKey: true});
  assert.deepEqual(tiles.map(pressed), [true, true, true, true]);
  assert.deepEqual(ui.selectedIds(), ['a', 'b', 'c', 'd']);

  fire(selectButton(tiles[0]), 'click');
  fire(selectButton(tiles[3]), 'click', {shiftKey: true});
  assert.deepEqual(ui.selectedIds(), ['a', 'b', 'c', 'd']);
});

test('edit reports selected publication ids and skips tiles without ids', () => {
  const {ui, tiles, edited} = setup([['a', 'Alpha'], ['', 'Untitled'], ['c', 'Gamma']]);
  fire(selectButton(tiles[0]), 'click');
  fire(selectButton(tiles[2]), 'click', {shiftKey: true});
  assert.equal(pressed(tiles[1]), true);
  assert.deepEqual(ui.selectedIds(), ['a', 'c']);
  assert.equal(ui.bar.querySelector('span').textContent, '2 magazines selected');
  fire(ui.bar.querySelector('button'), 'click');
  assert.equal(ui.bar.querySelector('button').textContent, 'Edit');
  assert.deepEqual(edited, [['a', 'c']]);
});

test('escape on the grid clears the selection', () => {
  const {grid, ui, tiles, edited} = setup([['a', 'Alpha'], ['b', 'Beta']]);
  fire(selectButton(tiles[0]), 'click');
  fire(selectButton(tiles[1]), 'click', {shiftKey: true});
  assert.deepEqual(ui.selectedIds(), ['a', 'b']);
  fire(grid, 'keydown', {key: 'Escape'});
  assert.deepEqual(tiles.map(pressed), [false, false]);
  assert.equal(tiles[0].querySelector(':scope>button.poster-select').classList.contains('is-selected'), false);
  assert.deepEqual(ui.selectedIds(), []);
  assert.equal(ui.bar.hidden, true);
  assert.equal(ui.bar.querySelector('span').textContent, '0 magazines selected');
  assert.deepEqual(edited, []);
  fire(selectButton(tiles[1]), 'click', {shiftKey: true});
  assert.deepEqual(ui.selectedIds(), ['b']);
});

test('refresh rebinds tiles and keeps selection for ids that remain', () => {
  const {doc, grid, ui, tiles} = setup([['a', 'Alpha'], ['b', 'Beta'], ['c', 'Gamma']]);
  fire(selectButton(tiles[0]), 'click');
  fire(selectButton(tiles[2]), 'click');
  assert.deepEqual(ui.selectedIds(), ['a', 'c']);

  const redrawn = [tile(doc, 'a', 'Alpha'), tile(doc, 'c', 'Gamma renamed'), tile(doc, 'd', 'Delta')];
  let opened = 0;
  redrawn[1].onclick = () => { opened += 1; };
  grid.replaceChildren(...redrawn);
  ui.refresh();

  assert.deepEqual(ui.selectedIds(), ['a', 'c']);
  assert.equal(pressed(redrawn[0]), true);
  assert.equal(selectButton(redrawn[0]).classList.contains('is-selected'), true);
  assert.equal(selectButton(redrawn[1]).getAttribute('aria-label'), 'Select Gamma renamed');
  assert.equal(pressed(redrawn[1]), true);
  assert.equal(pressed(redrawn[2]), false);
  assert.equal(redrawn[0].children[0], selectButton(redrawn[0]));
  assert.equal(redrawn[0].querySelectorAll(':scope>button.poster-select').length, 1);
  ui.refresh();
  assert.equal(redrawn[0].querySelectorAll(':scope>button.poster-select').length, 1);
  assert.equal(ui.bar.hidden, false);
  assert.equal(ui.bar.querySelector('span').textContent, '2 magazines selected');

  const event = fire(selectButton(redrawn[1]), 'click');
  assert.equal(event.stopped, true);
  assert.equal(opened, 0);
  assert.deepEqual(ui.selectedIds(), ['a']);
});
