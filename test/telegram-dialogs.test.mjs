import test from 'node:test';
import assert from 'node:assert/strict';
import {filterTelegramDialogs} from '../web/telegram.js';

const items=[
 {id:'-1001',title:'En Magazine',username:'enmagazine'},
 {id:'-1002',title:'Private shelf',username:null},
 {id:'-1003',title:'PC Gamer leaks',username:'pcgamer'}
];

test('channel list filter matches title, username, or id and keeps the first page',()=>{
 const all=filterTelegramDialogs(items,'');
 assert.equal(all.total,3);
 assert.equal(all.matched,3);
 assert.equal(all.shown.length,3);
 const named=filterTelegramDialogs(items,'@pcgamer');
 assert.equal(named.matched,1);
 assert.equal(named.shown[0].id,'-1003');
 const many=Array.from({length:60},(_,index)=>({id:String(index),title:'Magazine '+index,username:null}));
 const page=filterTelegramDialogs(many,'magazine');
 assert.equal(page.matched,60);
 assert.equal(page.shown.length,40);
});
