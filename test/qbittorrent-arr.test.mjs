import test from 'node:test';
import assert from 'node:assert/strict';
import {QbitClient} from '../src/clients.mjs';
import {describeTorrent,decideRemoval,normalizeSeedPolicy,seedingGoalsMet,torrentStateLabel} from '../src/qbittorrent-policy.mjs';
import {torrentProgress} from '../src/download-progress.mjs';
import {ClientRegistry} from '../src/client-registry.mjs';

const hash='a'.repeat(40);
const done={hash,progress:1,amount_left:0,state:'pausedUP',category:'magarr',tags:'magarr',ratio:1,ratio_limit:1,seeding_time:0,seeding_time_limit:-1,inactive_seeding_time_limit:-1};

test('qBittorrent states distinguish paused downloads, paused seeding, and active seeding',()=>{
 assert.deepEqual(describeTorrent('pausedDL'),{activity:'paused',paused:true,seeding:false});
 assert.deepEqual(describeTorrent('stoppedDL'),{activity:'paused',paused:true,seeding:false});
 assert.deepEqual(describeTorrent('pausedUP'),{activity:'paused',paused:true,seeding:true});
 assert.deepEqual(describeTorrent('stoppedUP'),{activity:'paused',paused:true,seeding:true});
 assert.deepEqual(describeTorrent('stalledUP'),{activity:'seeding',paused:false,seeding:true});
 assert.deepEqual(describeTorrent('uploading'),{activity:'seeding',paused:false,seeding:true});
 assert.equal(describeTorrent('queuedDL').activity,'queued');
 assert.equal(describeTorrent('error').activity,'warning');
 assert.equal(torrentStateLabel({activity:'paused',seeding:true}),'paused seeding');
 assert.equal(torrentStateLabel({activity:'seeding'}),'seeding');
 const progress=torrentProgress({state:'stalledUP',size:10,completed:4,dlspeed:0,eta:8640000,save_path:'/secret/docker'});
 assert.equal(progress.activity,'seeding');assert.equal(progress.seeding,true);assert.equal(JSON.stringify(progress).includes('/secret'),false);
});

test('seed goals are met by ratio or seed time and never by unlimited limits',()=>{
 assert.equal(seedingGoalsMet({ratio_limit:-1,seeding_time_limit:-1,ratio:5,seeding_time:99999}),false);
 assert.equal(seedingGoalsMet({ratio_limit:-2,seeding_time_limit:-2,ratio:5,seeding_time:99999}),false);
 assert.equal(seedingGoalsMet({ratio_limit:1,seeding_time_limit:-1,ratio:1,seeding_time:0}),true);
 assert.equal(seedingGoalsMet({ratio_limit:2,seeding_time_limit:10,ratio:0.5,seeding_time:600}),true);
 assert.equal(seedingGoalsMet({ratio_limit:2,seeding_time_limit:10,ratio:0.5,seeding_time:599}),false);
 assert.equal(seedingGoalsMet({ratio_limit:0,seeding_time_limit:-1,ratio:0,seeding_time:0}),true);
 assert.equal(decideRemoval({removeCompleted:false},done),'retain');
 assert.equal(decideRemoval({removeCompleted:true},{...done,category:'radarr'}),'refuse');
 assert.equal(decideRemoval({removeCompleted:true},{...done,tags:'movies'}),'refuse');
 assert.equal(decideRemoval({removeCompleted:true},{...done,ratio_limit:-1}),'wait');
 assert.equal(decideRemoval({removeCompleted:true},{...done,state:'downloading',progress:.4,amount_left:10}),'wait');
 assert.equal(decideRemoval({removeCompleted:true},done),'remove');
 assert.throws(()=>normalizeSeedPolicy({removeCompleted:true}),/seed_goal_required/);
 assert.throws(()=>normalizeSeedPolicy({directory:'relative/path'}));
});

test('configured client sends magarr placement and its own seed policy, and deletion stays gated',async()=>{
 const calls=[];const client=new QbitClient({seedRatio:1.5,seedTimeMinutes:30,removeCompleted:true,directory:'/downloads/magarr',remoteMappings:[{remote:'/downloads/magarr',local:'/tmp/host-magazines'}]},async(url,options)=>{
  calls.push({url:String(url),body:options.body});
  if(String(url).includes('/torrents/info'))return new Response(calls.some(call=>call.url.includes('/torrents/add'))?JSON.stringify([{...done,hash,ratio_limit:1.5,seeding_time_limit:30}]):'[]');
  if(String(url).includes('/torrents/categories'))return new Response('{}');
  return new Response('Ok.');
 });
 assert.equal(client.mapSavePath('/downloads/magarr/issue.pdf',[{remote:'/other',local:'/nope'}]),'/tmp/host-magazines/issue.pdf');
 await assert.rejects(client.submit(Buffer.from('fixture'),{hash,savePath:'/tmp',category:'movies'}));
 await client.submit(Buffer.from('fixture'),{hash,savePath:'/should-not-win'});
 const form=calls.at(-1).body;
 assert.equal(form.get('category'),'magarr');assert.equal(form.get('tags'),'magarr');assert.equal(form.get('savepath'),'/downloads/magarr');
 assert.equal(form.get('ratioLimit'),'1.5');assert.equal(form.get('seedingTimeLimit'),'30');assert.equal(form.get('paused'),'false');
 await assert.rejects(client.request('torrents/setShareLimits',{hashes:hash,ratioLimit:'-1',seedingTimeLimit:'-1',inactiveSeedingTimeLimit:'-1'},'POST'));
 await assert.rejects(client.request('torrents/delete',{hashes:'all',deleteFiles:'true'},'POST'),/forbidden/);
 await assert.rejects(client.removeAfterImport(hash,{...done,ratio_limit:-1}));
 assert.equal(calls.some(call=>String(call.url).includes('/delete')),false);
 await client.enforceSeedPolicy(hash);
 await client.removeAfterImport(hash,{...done,hash,ratio:1.5,ratio_limit:1.5,seeding_time_limit:30});
 const removal=calls.at(-1);assert.match(removal.url,/\/torrents\/delete$/);assert.match(removal.body.toString(),new RegExp('hashes='+hash));assert.match(removal.body.toString(),/deleteFiles=true/);
});

test('download client registry stores qBittorrent seed policy without secrets and rejects a removal option that has no goal',async()=>{
 const registry=new ClientRegistry({jobs:{all:()=>[]},factories:{qbittorrent:config=>config,sabnzbd:config=>config}});
 const item={id:'client-a',name:'Magazine qBit',type:'qbittorrent',enabled:true,priority:1,tagIds:[],baseUrl:'http://127.0.0.1:8091',username:'user',password:'secret-password',directory:'/downloads/magarr',seedRatio:0,seedTimeMinutes:null,removeCompleted:true,remoteMappings:[{remote:'/downloads/magarr',local:'/tmp/host-magazines'}]};
 await registry.save({expectedRevision:0,items:[item]});
 const status=registry.status().items[0];
 assert.equal(status.category,'magarr');assert.deepEqual(status.torrentTags,['magarr']);assert.equal(status.seedRatio,0);assert.equal(status.removeCompleted,true);
 assert.equal(JSON.stringify(status).includes('secret-password'),false);
 assert.equal(registry.forJob({protocol:'torrent',downloadClientId:'client-a'}).directory,'/downloads/magarr');
 await assert.rejects(registry.save({expectedRevision:1,items:[{...item,password:'',seedRatio:null,removeCompleted:true}]}),/seed_goal_required/);
 await assert.rejects(registry.save({expectedRevision:1,items:[{id:'sab',name:'SAB',type:'sabnzbd',enabled:true,priority:1,tagIds:[],baseUrl:'http://127.0.0.1:8081',apiKey:'key',removeCompleted:true,seedRatio:1}]}),/invalid_client/);
});
