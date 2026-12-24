import test from 'node:test';
import assert from 'node:assert/strict';
import {renderSourceSearch} from '../web/source-search.js';

// A page small enough for the Discover search: elements with children, text and handlers.
class Node {
 constructor(tag) {this.tagName = tag.toUpperCase(); this.children = []; this.text = ''; this.attributes = {};}
 get textContent() {return this.text + this.children.map(child => child.textContent).join('');}
 set textContent(value) {this.text = String(value); this.children = [];}
 append(...items) {for (const item of items) this.children.push(typeof item === 'string' ? Object.assign(new Node('#text'), {text: item}) : item);}
 replaceChildren(...items) {this.children = []; this.text = ''; this.append(...items);}
 setAttribute(name, value) {this.attributes[name] = String(value);}
}
const all = node => [node, ...node.children.flatMap(all)];
const cards = root => all(root).filter(node => node.className === 'magazine-card').map(node => all(node).find(child => child.tagName === 'BUTTON').textContent);
const flush = async () => {for (let i = 0; i < 6; i++) await new Promise(resolve => setImmediate(resolve));};
async function page(run) {
 const before = globalThis.document; globalThis.document = {createElement: tag => new Node(tag)};
 try {await run();} finally {globalThis.document = before;}
}
function discover(api, options = {}) {
 const root = new Node('main'), panel = renderSourceSearch(root, {api, ...options});
 const query = all(panel).find(node => node.tagName === 'INPUT'), find = all(panel).find(node => node.tagName === 'BUTTON' && node.textContent === 'Search all sources');
 return {panel, query, find, status: all(panel).find(node => node.attributes.role === 'status')};
}
const server = [{id: 'srv-1', title: 'Flower magazine', source: 'Magarr server', country: 'United States'}, {id: 'srv-2', title: 'Flower and Garden', source: 'Magarr server'}];

test('Discover lists the server\'s magazines before the online sources have answered', () => page(async () => {
 const calls = []; let files;
 const {panel, query, status} = discover(async (route, options) => {
  calls.push(route);
  if (route === 'publication-discovery?query=flower&first=1') return {items: server};
  if (route === 'publication-discovery?query=flower') return {items: [...server, {id: 'pm-1', title: 'Flower Arranger', source: 'Pocketmags'}]};
  if (route === 'source-search') {assert.deepEqual(JSON.parse(options.body), {query: 'flower'}); return new Promise(resolve => {files = resolve;});}
  throw Error('unexpected ' + route);
 });
 query.value = 'flower'; query.onkeydown({key: 'Enter', preventDefault() {}});
 await flush();
 assert.deepEqual(cards(panel), ['Flower magazine', 'Flower and Garden', 'Flower Arranger']);
 assert.equal(status.textContent, '3 magazines · Searching…');
 assert.ok(calls.includes('source-search'), 'the online sources are searched at the same time');
 files({total: 1, sources: [{name: 'Internet Archive', status: 'responded', items: [{id: 'a', kind: 'archive', title: 'Flower Garden 1838'}]}]});
 await flush();
 assert.equal(status.textContent, '3 magazines · 1 issue or file from 1 source');
 assert.match(panel.textContent, /Issues and files/);
 assert.match(panel.textContent, /Flower Garden 1838/);
 assert.deepEqual(cards(panel), ['Flower magazine', 'Flower and Garden', 'Flower Arranger'], 'the magazines stay above the files');
}));

test('choosing a magazine on Discover hands it to the add window', () => page(async () => {
 let chosen;
 const {panel, query, find} = discover(async route => route.startsWith('publication-discovery') ? {items: server} : {total: 0, sources: []}, {onMagazine: item => {chosen = item;}});
 query.value = 'flower'; find.onclick();
 await flush();
 all(panel).find(node => node.tagName === 'BUTTON' && node.textContent === 'Flower and Garden').onclick();
 assert.equal(chosen.id, 'srv-2');
}));

test('Discover keeps the server\'s magazines when the other title sources fail, and shows only the first few of a long list', () => page(async () => {
 const many = Array.from({length: 11}, (_, index) => ({id: 'srv-' + index, title: 'Flower ' + index, source: 'Magarr server'}));
 const {panel, query, find, status} = discover(async route => {
  if (route.endsWith('&first=1')) return {items: many};
  if (route.startsWith('publication-discovery')) throw Error('offline');
  throw Error('Indexers are not set up');
 });
 query.value = 'flower'; find.onclick();
 await flush();
 assert.equal(cards(panel).length, 8);
 assert.equal(status.textContent, '11 magazines · 0 issues and files from 0 sources');
 assert.match(panel.textContent, /Indexers are not set up/);
 all(panel).find(node => node.tagName === 'BUTTON' && node.textContent === 'Show all 11 magazines').onclick();
 assert.equal(cards(panel).length, 11);
}));

test('an answer for an earlier search is not drawn after the search text changed', () => page(async () => {
 const waiting = [];
 const {panel, query, find} = discover(route => new Promise(resolve => waiting.push({route, resolve})));
 query.value = 'flower'; find.onclick();
 query.value = 'vogue'; find.onclick();
 await flush();
 for (const {route, resolve} of waiting) if (route.includes('flower') || route === 'source-search') resolve(route === 'source-search' ? {total: 0, sources: []} : {items: server});
 await flush();
 assert.deepEqual(cards(panel), []);
 for (const {route, resolve} of waiting) if (route.includes('vogue')) resolve({items: [{id: 'v', title: 'Vogue', source: 'Magarr server'}]});
 await flush();
 assert.deepEqual(cards(panel), ['Vogue']);
}));

test('a search of one letter asks nothing', () => page(async () => {
 let asked = 0;
 const {query, find} = discover(async () => {asked++; return {items: []};});
 query.value = 'f'; find.onclick();
 await flush();
 assert.equal(asked, 0);
}));
