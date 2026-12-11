import test from 'node:test';
import assert from 'node:assert/strict';
import {guidedAddPlan} from '../web/header-search-add.js';

test('library hit opens the existing publication',()=>{
 const record={id:'pub-pi',revision:3,document:{title:'Raspberry Pi Official Magazine',aliases:['The MagPi'],publisher:'Raspberry Pi Press'}};
 assert.deepEqual(guidedAddPlan(record),{action:'open',publicationId:'pub-pi'});
});

test('discovery hit starts guided add with the discovery candidate and its title',()=>{
 const candidate={id:'edge-uk',title:'Edge',source:'Pocketmags',sourceUrl:'https://pocketmags.example/edge',publisher:'Future',aliases:[]};
 const record={...candidate,discovery:true,candidate,document:{title:candidate.title,aliases:[]}};
 const plan=guidedAddPlan(record);
 assert.equal(plan.action,'guided-add');
 assert.equal(plan.candidate,candidate);
 assert.equal(plan.candidate.title,'Edge');
 const untitled={id:'edge-uk',source:'Pocketmags',sourceUrl:'https://pocketmags.example/edge'};
 const wrapped={discovery:true,id:untitled.id,title:'Edge',candidate:untitled,document:{title:'Edge',aliases:[]}};
 const preserved=guidedAddPlan(wrapped);
 assert.equal(preserved.action,'guided-add');
 assert.equal(preserved.candidate.title,'Edge');
 assert.equal(preserved.candidate.id,'edge-uk');
 assert.equal(preserved.candidate.source,'Pocketmags');
 assert.notEqual(preserved.action,'open');
});

test('identity candidate starts guided add with the identity object and its title',()=>{
 const identity={id:'Q54819',title:'The Economist',source:'Wikidata',sourceUrl:'https://www.wikidata.org/wiki/Q54819',aliases:['Economist'],coverage:'Identity candidate; review edition and source before adding.'};
 const record={...identity,title:'Wrapped title',discovery:true,candidate:identity,document:{title:identity.title,aliases:identity.aliases}};
 const plan=guidedAddPlan(record);
 assert.equal(plan.action,'guided-add');
 assert.equal(plan.candidate,identity);
 assert.equal(plan.candidate.title,'The Economist');
 const bare={...identity,discovery:true};
 assert.equal(guidedAddPlan(bare).candidate,bare);
 assert.equal(guidedAddPlan({candidate:identity}).candidate,identity);
});

test('invalid header search input is ignored',()=>{
 for(const value of [null,undefined,'',0,false,{},[],{id:'pub-pi'},{document:{title:'Edge'}},{discovery:true},{candidate:{}},{candidate:{title:'  '}},{discovery:true,candidate:{title:'   '}},{id:'',document:{title:'Edge'}},{id:'pub-pi',document:{title:'  '}}]){
  assert.deepEqual(guidedAddPlan(value),{action:'ignore'});
 }
});
