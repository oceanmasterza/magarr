import test from 'node:test';
import assert from 'node:assert/strict';
import {trackerReadiness} from '../src/tracker-readiness.mjs';
const connections={indexerId:51,prowlarr:async()=>({baseUrl:'http://local:9696',apiKey:'private-key'})};
const tracker={id:51,name:'Pilot tracker',enable:true,protocol:'torrent',fields:[{value:'private-passkey'}],capabilities:{categories:[{id:7000,subCategories:[{id:7010}]}]}};
test('tracker readiness projects only safe fields and does not equate configuration with freeleech',async()=>{
 const result=await trackerReadiness(connections,async(url,options)=>{assert.equal(url,'http://local:9696/api/v1/indexer');assert.equal(options.redirect,'error');assert.equal(options.method,undefined);return Response.json([tracker]);});
 assert.equal(result.status,'tracker-configured');assert.equal(result.indexerId,51);assert.ok(!JSON.stringify(result).includes('private'));assert.match(result.guidance,/not verified/);
});
test('tracker readiness distinguishes missing, disabled, wrong protocol and unknown magazine mapping',async()=>{
 for(const [rows,status] of [[[],'tracker-missing'],[[{...tracker,enable:false}],'tracker-disabled'],[[{...tracker,protocol:'usenet'}],'tracker-wrong-protocol'],[[{...tracker,capabilities:{categories:[{id:7000}]}}],'magazine-category-unconfirmed']]){
  assert.equal((await trackerReadiness(connections,async()=>Response.json(rows))).status,status);
 }
 await assert.rejects(trackerReadiness(connections,async()=>Response.json({error:'private'})),/Invalid indexer/);
});
