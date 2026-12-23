import test from 'node:test';
import assert from 'node:assert/strict';
import {matcher,matchIndex} from '../src/telegram-matches.mjs';
import {combineCover,printedIssns} from '../src/gpu-cover.mjs';
import {DatabaseSync} from 'node:sqlite';
const row={publicationId:'p',editionId:'e',issueId:'i',publication:'Home & Garden',number:'12',status:'missing'};
const issue={id:'i',document:{coverDate:'2026-10'}};
test('different date, conflicting number and multiple editions stay in review',()=>{
 const match=matcher([row],[issue]);
 assert.equal(match('Home Garden - October 2026.pdf').issueId,'i');
 for(const file of ['November 2026','Issue 13, October 2026','2026'])assert.equal(match('Home Garden - '+file+'.pdf')?.issueId??null,null);
 assert.equal(matcher([row,{...row,editionId:'other'}],[issue])('Home Garden - October 2026.pdf').issueId,null);
});
test('approved channels only, deduplicate across messages and exclude non-PDF media',async()=>{
 const db=new DatabaseSync(':memory:');
 try{
 db.exec('CREATE TABLE telegram_channels(id TEXT,document TEXT); CREATE TABLE telegram_media(channel_id TEXT,document TEXT)');
 for(const approved of [true,false]){
 const id=String(approved);
 db.prepare('INSERT INTO telegram_channels VALUES (?,?)').run(id,JSON.stringify({magazineApproved:approved}));
 for(const ext of ['pdf','pdf','zip'])db.prepare('INSERT INTO telegram_media VALUES (?,?)').run(id,JSON.stringify({name:'Home Garden - October 2026.'+ext}));
 }
 const r=await matchIndex({db},[row],[issue]);
 assert.deepEqual([r.scanned,r.issueMatches,r.missingMatches],[2,2,1]);
 }finally{db.close();}
});
test('ISSNs require label and checksum and retain conflicting candidates',()=>{
 assert.deepEqual(printedIssns('ISSN No. 8750-345X ISSN 21553513 ISSN 0000-0000 ISSN 1234-5678 0028-792X'),['8750-345X','2155-3513']);
});
test('ignore price before date, prefer corroborated masthead over story title',()=>{
 const r=combineCover({text:'$10.99 OCT. 19, 2026 Home Garden',vision:{title:'The perfect table'}},'Home Garden.pdf');
 assert.equal(r.coverDate,'2026-10-19');assert.equal(r.publicationTitle,'Home Garden');
});
