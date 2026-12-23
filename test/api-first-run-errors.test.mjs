import test from 'node:test';
import assert from 'node:assert/strict';
import {fixtureRequests} from './app-fixture.mjs';
import {apiErrorMessage} from '../web/api-errors.js';

const json=result=>JSON.parse(String(result.body));
const rejecting=message=>()=>{throw new Error(message);};

test('malformed selections and missing identifiers are client errors, not internal errors',async()=>{
 const calls=[];
 const request=fixtureRequests({
  jobs:{all:()=>[]},profiles:{list:()=>[]},
  monitors:{queueMissingSearches:ids=>{calls.push(ids);return {queued:ids,skipped:[]};},queueUpgradeSearches:ids=>{calls.push(ids);return {queued:ids,skipped:[]};}},
  packs:{inventory:rejecting('store reached without a parent'),settings:()=>({})},
  libraryReorganize:{preview:rejecting('store reached without a job')},
  manualImporter:{recognitionEvidence:async()=>{throw Object.assign(new Error('ENOENT: synthetic'),{code:'ENOENT'});}}
 });
 for(const route of ['/api/v1/monitors/search','/api/v1/monitors/search-upgrades'])for(const body of ['{}','{"issueIds":[]}','{"issueIds":["a","a"]}','{"issueIds":[1]}']){
  const result=await request(route,'POST',body);assert.equal(result.status,400,route+' '+body);assert.equal(json(result).error,'invalid_issue_selection');
 }
 assert.deepEqual(calls,[]);
 assert.deepEqual(json(await request('/api/v1/monitors/search','POST','{"issueIds":["issue-1"]}')).queued,['issue-1']);
 let result=await request('/api/v1/packs/inventory','POST','{}');assert.equal(result.status,409);assert.equal(json(result).error,'pack_not_ready');
 result=await request('/api/v1/library/reorganize/preview','POST','{}');assert.equal(result.status,409);assert.equal(json(result).error,'library_job_unavailable');
 result=await request('/api/v1/manual-recognition?relativePath=missing.pdf');assert.equal(result.status,404);assert.equal(json(result).error,'file_not_found');
});

test('a status without a code still reaches the browser as a named failure',async()=>{
 const request=fixtureRequests({manualImporter:{recognitionEvidence:async()=>{throw Object.assign(new Error('Recognition queue is full'),{status:429});}}});
 const result=await request('/api/v1/manual-recognition?relativePath=a.pdf');assert.equal(result.status,429);assert.equal(json(result).error,'request_failed');
 assert.match(apiErrorMessage(429,'request_failed'),/Too many requests/);
});

test('first-run failures are readable and an unrelated conflict is not reported as an edit conflict',()=>{
 assert.match(apiErrorMessage(502,'indexer_inventory_failed'),/Settings → Indexers/);
 assert.match(apiErrorMessage(403,'telegram_plugin_disabled'),/Settings → Plugins/);
 assert.match(apiErrorMessage(400,'invalid_issue_selection'),/between 1 and 100/);
 assert.match(apiErrorMessage(409,'rss_disabled'),/RSS sync is turned off/);
 assert.match(apiErrorMessage(409,'revision_conflict'),/Refresh before editing/);
 assert.match(apiErrorMessage(409),/Refresh before editing/);
 // A fixed server identifier the browser has no sentence for is shown as words, never as an edit conflict.
 assert.equal(apiErrorMessage(409,'synthetic_feature_disabled'),'Request failed (409): synthetic feature disabled.');
 assert.equal(apiErrorMessage(400,'Free text from a server'),'Request failed (400).');
 assert.equal(apiErrorMessage(500,'synthetic_internal_detail'),'Request failed (500).');
});

test('a failure reason reaches the browser only when it is a fixed class name and a short plain phrase',async()=>{
 const failing=extra=>fixtureRequests({manualImporter:{recognitionEvidence:async()=>{throw Object.assign(new Error('synthetic'),{status:502,code:'download_client_test_failed',...extra});}}});
 let result=await failing({reason:'unreachable',detail:'ECONNREFUSED'})('/api/v1/manual-recognition?relativePath=a.pdf');
 assert.equal(result.status,502);assert.deepEqual(json(result),{error:'download_client_test_failed',reason:'unreachable',detail:'ECONNREFUSED'});
 result=await failing({reason:'http://user:secret@host/',detail:'https://host/api?apikey=secret'})('/api/v1/manual-recognition?relativePath=a.pdf');
 assert.deepEqual(json(result),{error:'download_client_test_failed'});
 result=await failing({reason:{toString:()=>'unreachable'},detail:'x'.repeat(81)})('/api/v1/manual-recognition?relativePath=a.pdf');
 assert.deepEqual(json(result),{error:'download_client_test_failed'});
});

test('a destination preview with no file, no issue or a missing file is a client error, not an internal error',async()=>{
 const calls=[];
 const request=fixtureRequests({manualImporter:{preview:async input=>{calls.push(input);if(input.relativePath==='missing.pdf')throw Object.assign(new Error('ENOENT: synthetic'),{code:'ENOENT'});return {previewId:'p',issueId:input.issueId};}}});
 for(const body of ['{}','{"issueId":"issue-1"}','{"relativePath":"a.pdf"}','{"issueId":7,"relativePath":"a.pdf"}','{"issueId":"","relativePath":""}']){
  const result=await request('/api/v1/manual-import/preview','POST',body);assert.equal(result.status,400,body);assert.equal(json(result).error,'invalid_manual_import_request');
 }
 assert.deepEqual(calls,[]);
 let result=await request('/api/v1/manual-import/preview','POST','{"issueId":"issue-1","relativePath":"missing.pdf"}');assert.equal(result.status,404);assert.equal(json(result).error,'file_not_found');
 result=await request('/api/v1/manual-import/preview','POST','{"issueId":"issue-1","relativePath":"a.pdf","extra":"dropped"}');assert.equal(result.status,200);assert.deepEqual(calls.at(-1),{issueId:'issue-1',relativePath:'a.pdf'});
 for(const code of ['connection_not_configured','invalid_manual_import_request'])assert.doesNotMatch(apiErrorMessage(409,code),/Request failed/);
});
