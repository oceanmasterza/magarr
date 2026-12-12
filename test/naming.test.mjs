import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {previewPath,validateNamingTemplate} from '../src/matcher.mjs';
import {namingPreview} from '../src/naming-preview.mjs';

const libraryRoot = process.platform === 'win32' ? 'C:\\Library' : '/tmp/magarr-library';
const sepRe = path.sep.replace('\\', '\\\\');

test('preview resolves catalogue parents and rejects unsafe paths without mutating settings',()=>{
 const records={issue:{id:'i',document:{editionId:'e',number:'137',coverDate:'2024-01'}},edition:{id:'e',document:{publicationId:'p',label:'English'}},publication:{id:'p',document:{title:'The MagPi'}}};
 const metadata={get:(kind,id)=>records[kind]?.id===id?records[kind]:null};
 const settings=Object.freeze({libraryRoot,namingTemplate:null});
 const result=namingPreview(metadata,settings,{issueId:'i',template:'{Publication}/{Number}'});
 assert.match(result.path,new RegExp(`The MagPi${sepRe}137 - [a-f0-9]{12}\\.pdf$`));
 assert.equal(settings.namingTemplate,null);
 assert.throws(()=>namingPreview(metadata,settings,{issueId:'i',template:'../{Issue}'}),{status:400});
 assert.throws(()=>namingPreview(metadata,settings,{issueId:'absent'}),{status:404});
 assert.throws(()=>namingPreview(metadata,settings,{issueId:'i',libraryRoot:process.platform==='win32'?'C:\\Elsewhere':'/tmp/elsewhere'}),{status:400});
});
test('custom naming preserves safe folders, unknown dates and stable collision suffixes',()=>{
 const issue={id:'one',edition:'English',number:'137',coverLabel:'January 2024',coverDate:'2024-01'};
 const template='{Publication}/{Year}/{Edition} - {Number} - {Issue}';
 const result=previewPath(libraryRoot,'The MagPi',issue,'pdf',template);
 assert.match(result,new RegExp(`The MagPi${sepRe}2024${sepRe}English - 137 - January 2024 - [a-f0-9]{12}\\.pdf$`));
 assert.notEqual(result,previewPath(libraryRoot,'The MagPi',{...issue,id:'two'},'pdf',template));
 assert.ok(previewPath(libraryRoot,'../CON',{...issue,coverDate:null},'pdf',template).includes('Undated'));
});
test('naming templates reject traversal, absolute roots and unknown variables',()=>{
 for(const value of ['../{Issue}','C:\\{Issue}','/{Issue}','{Unknown}','{Issue','{Issue}//file','{Issue}:file'])assert.throws(()=>validateNamingTemplate(value));
});
test('previewPath uses the host path style for absolute roots',()=>{
 const root=path.resolve(process.platform==='win32'?'C:\\MagarrLibrary':'/tmp/magarr-host-library');
 const issue={id:'one',edition:'English',number:'137',coverLabel:'January 2024',coverDate:'2024-01'};
 const result=previewPath(root,'The MagPi',issue);
 assert.equal(path.isAbsolute(result),true);
 assert.match(result,new RegExp(`${sepRe}The MagPi${sepRe}`));
 assert.throws(()=>previewPath('relative-root','The MagPi',issue));
});
