import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {SystemLog,loggingSettings} from '../src/system-log.mjs';
test('structured logs retain only allowed fields, honour levels and bound volume and retention',()=>{
 const db=new DatabaseSync(':memory:');let now=100000;const log=new SystemLog(db,{logLevel:'info',logRetentionDays:1},()=>now);
 try{log.record('debug','api-request');assert.equal(log.list().items.length,0);log.record('info','startup',{token:'never-store',url:'https://private.invalid'});assert.ok(!JSON.stringify(log.list()).includes('never-store'));assert.throws(()=>log.record('info','private-token'),/Invalid/);assert.throws(()=>log.record('error','api-error',{status:500,operation:'secret'}),/Invalid/);
 for(let i=0;i<200;i++)log.record('error','api-error',{status:500,operation:'read'});assert.equal(log.list().items.length,100);now+=86400001;log.prune();assert.equal(log.list().items.length,0);log.record('warn','api-error',{status:503,operation:'write'});assert.equal(log.list('warn').items.length,1);assert.throws(()=>loggingSettings({logLevel:'trace'}),/Invalid/);assert.throws(()=>loggingSettings({logRetentionDays:0}),/Invalid/);
 }finally{db.close();}
});
