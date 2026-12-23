import test from 'node:test';
import assert from 'node:assert/strict';
import {openbooksResults} from '../src/openbooks-results.mjs';
test('large first bot catalogues do not hide alternatives; unsupported wrappers and unsafe names are excluded',()=>{
 const rows=Array.from({length:200},(_,i)=>({format:'epub',full:`!FirstBot Magazine ${i}.epub`,title:'Magazine'}));
 rows.push({format:'pdf',full:'!OtherBot abcdef123456 | Magazine.pdf',title:'Magazine'});
 rows.push({format:'epub',full:'!OtherBot Magazine.epub.rar'},{format:'pdf',full:'!OtherBot ../Magazine.pdf'});
 const result=openbooksResults(rows,50);assert.equal(result.items.length,50);assert.equal(result.items[1].server,'OtherBot');assert.equal(result.items[1].filename,'Magazine.pdf');assert(result.truncated);assert(!result.items.some(x=>x.full.endsWith('.rar')));
});
