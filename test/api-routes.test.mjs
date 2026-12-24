import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {apiRoutes,allowedMethods} from '../src/api-routes.mjs';

test('every address handled in src/api.mjs is listed in src/api-routes.mjs',()=>{
 const source=readFileSync(new URL('../src/api.mjs',import.meta.url),'utf8');
 const addresses=[...new Set([...source.matchAll(/'(\/api\/v1\/[^']*)'/g)].map(match=>match[1]))];
 assert.ok(addresses.length>100);
 // A literal that ends in "/" is the start of a family of addresses; one listed address has to belong to it.
 const missing=addresses.filter(address=>address.endsWith('/')?!apiRoutes.some(route=>route.sample.startsWith(address)):!allowedMethods(address));
 assert.deepEqual(missing,[],'Add these to the table in src/api-routes.mjs, with the methods they take: '+missing.join(', '));
});

test('the route table is well formed',()=>{
 for(const route of apiRoutes){
  assert.ok(route.methods.length&&route.methods.every(method=>['GET','POST','PUT','PATCH','DELETE'].includes(method)),String(route.path));
  assert.ok(typeof route.path==='string'?route.sample===route.path:route.path.test(route.sample),String(route.path));
  assert.ok(route.sample.startsWith('/api/v1/'));
  for(const method of route.methods)assert.ok(allowedMethods(route.sample).includes(method),method+' '+route.sample);
 }
});

test('an address reports the methods of every entry that matches it, with HEAD wherever GET is',()=>{
 assert.deepEqual(allowedMethods('/api/v1/status'),['GET','HEAD']);
 assert.deepEqual(allowedMethods('/api/v1/publications'),['GET','HEAD','POST']);
 assert.deepEqual(allowedMethods('/api/v1/publications/the-magpi'),['GET','HEAD','PUT','DELETE']);
 assert.deepEqual(allowedMethods('/api/v1/publications/the-magpi/overrides'),['PATCH']);
 assert.deepEqual(allowedMethods('/api/v1/session'),['GET','HEAD','POST','DELETE']);
 assert.deepEqual(allowedMethods('/api/v1/backups/secure'),['POST']);
 assert.deepEqual(allowedMethods('/api/v1/backups/backup-20261224-101500'),['GET','HEAD','DELETE']);
 for(const unknown of ['/api/v1/nothing','/api/v1/status/','/api/v2/status','/api/v1/publications/../status','/','/api/v1/jobs/a/b/history',''])assert.equal(allowedMethods(unknown),null,unknown);
});
