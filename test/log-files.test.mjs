import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {mkdtemp,mkdir,rm,writeFile,readdir,utimes,symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {LogFiles} from '../src/log-files.mjs';
import {fixtureRequests} from './app-fixture.mjs';
async function folder(t){
 const root=await mkdtemp(path.join(tmpdir(),'magarr-logs-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const directory=path.join(root,'runtime');await mkdir(path.join(directory,'nested.log'),{recursive:true});
 const put=async(name,text,seconds)=>{const file=path.join(directory,name);await writeFile(file,text);await utimes(file,seconds,seconds);return file;};
 await put('background-1.stdout.log','first\n',1000);await put('background-2.stderr.log','second line\n',2000);await put('api-token','secret',3000);await put('settings.json','{}',3000);await put('notes.log.txt','x',3000);await put('.hidden.log','x',3000);
 await symlink(path.join(directory,'api-token'),path.join(directory,'link.log')).catch(()=>{});
 return {root,directory,logs:new LogFiles({directory})};
}
test('only plain .log files in the runtime folder are listed, newest first',async t=>{
 const {logs,root}=await folder(t),{items}=await logs.list();
 assert.deepEqual(items.map(i=>[i.name,i.size]),[['background-2.stderr.log',12],['background-1.stdout.log',6]]);assert.equal(items[0].lastWriteTime,'1970-01-01T00:33:20.000Z');
 assert.deepEqual((await new LogFiles({directory:path.join(root,'missing')}).list()).items,[]);
});
test('a log file is read by its listed name only; paths, other files and links are refused',async t=>{
 const {logs}=await folder(t);
 assert.equal((await logs.read('background-1.stdout.log')).bytes.toString(),'first\n');assert.equal((await logs.read('background-2.stderr.log',5)).bytes.toString(),'line\n','a file over the limit gives its end');
 for(const name of ['api-token','settings.json','../runtime/background-1.stdout.log','..\\x.log','nested.log','link.log','.hidden.log','',null,'a/b.log','C:\\x.log'])await assert.rejects(()=>logs.file(name),error=>[400,404].includes(error.status),String(name));
});
test('Clear removes the log files and nothing else, and counts a file that is in use as kept',async t=>{
 const {logs,directory}=await folder(t);
 const busy=new LogFiles({directory,remove:async file=>{if(file.endsWith('stderr.log'))throw Object.assign(Error('busy'),{code:'EBUSY'});await rm(file);}});
 assert.deepEqual(await busy.clear(),{deleted:1,kept:1});
 assert.deepEqual(await logs.clear(),{deleted:1,kept:0});
 const left=(await readdir(directory)).filter(name=>name!=='link.log').sort();assert.deepEqual(left,['.hidden.log','api-token','nested.log','notes.log.txt','settings.json']);
 assert.deepEqual(await logs.clear(),{deleted:0,kept:0});
});
test('the API lists, downloads as plain text and clears log files',async t=>{
 const {logs}=await folder(t),request=fixtureRequests({logFiles:logs});
 const list=await request('/api/v1/log-files');assert.equal(list.status,200);assert.equal(JSON.parse(list.body).items.length,2);
 const file=await request('/api/v1/log-files/background-2.stderr.log');assert.equal(file.status,200);assert.equal(String(file.body),'second line\n');assert.match(file.headers['Content-Type'],/^text\/plain/);assert.match(file.headers['Content-Disposition'],/attachment; filename="background-2\.stderr\.log"/);assert.equal(file.headers['X-Content-Type-Options'],'nosniff');
 assert.equal((await request('/api/v1/log-files/api-token')).status,400);assert.equal((await request('/api/v1/log-files/gone.log')).status,404);assert.equal((await request('/api/v1/log-files/..%2Fsettings.json')).status,400);
 assert.equal((await request('/api/v1/log-files','POST','{}')).status,405);
 const cleared=await request('/api/v1/log-files','DELETE','{}');assert.equal(cleared.status,200);assert.deepEqual(JSON.parse(cleared.body),{deleted:2,kept:0});
 assert.deepEqual(JSON.parse((await request('/api/v1/log-files')).body).items,[]);
});
test('Events can be cleared, and the count of removed rows is returned',async()=>{
 const {DatabaseSync}=await import('node:sqlite'),{SystemLog}=await import('../src/system-log.mjs');
 const db=new DatabaseSync(':memory:'),log=new SystemLog(db,{logLevel:'debug'});
 try{
  log.record('info','startup');log.record('error','api-error',{status:500,operation:'read'});assert.equal(log.list().items.length,2);
  const request=fixtureRequests({systemLog:log});
  const cleared=await request('/api/v1/logs','DELETE','{}');assert.equal(cleared.status,200);assert.equal(JSON.parse(cleared.body).deleted>=2,true);
  assert.deepEqual(log.list().items.filter(item=>item.event==='startup'),[]);log.clear();assert.deepEqual(log.list().items,[]);assert.deepEqual(log.clear(),{deleted:0});
 }finally{db.close();}
});
