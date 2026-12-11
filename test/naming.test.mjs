import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {previewPath,validateNamingTemplate} from '../src/matcher.mjs';
import {namingPreview} from '../src/naming-preview.mjs';

test('preview resolves catalogue parents and rejects unsafe paths without mutating settings',()=>{
 const records={issue:{id:'i',document:{editionId:'e',number:'137',coverDate:'2024-01'}},edition:{id:'e',document:{publicationId:'p',label:'English'}},publication:{id:'p',document:{title:'The MagPi'}}};
 const metadata={get:(kind,id)=>records[kind]?.id===id?records[kind]:null};
 const settings=Object.freeze({libraryRoot:'C:\\Library',namingTemplate:null});
 const result=namingPreview(metadata,settings,{issueId:'i',template:'{Publication}/{Number}'});
 assert.match(result.path,/The MagPi\\137 - [a-f0-9]{12}\.pdf$/);
 assert.equal(settings.namingTemplate,null);
 assert.throws(()=>namingPreview(metadata,settings,{issueId:'i',template:'../{Issue}'}),{status:400});
 assert.throws(()=>namingPreview(metadata,settings,{issueId:'absent'}),{status:404});
 assert.throws(()=>namingPreview(metadata,settings,{issueId:'i',libraryRoot:'C:\\Elsewhere'}),{status:400});
});
test('custom naming preserves safe folders, unknown dates and stable collision suffixes',()=>{
 const issue={id:'one',edition:'English',number:'137',coverLabel:'January 2024',coverDate:'2024-01'};
 const template='{Publication}/{Year}/{Edition} - {Number} - {Issue}';
 const result=previewPath('C:\\Library','The MagPi',issue,'pdf',template);
 assert.match(result,/The MagPi\\2024\\English - 137 - January 2024 - [a-f0-9]{12}\.pdf$/);
 assert.notEqual(result,previewPath('C:\\Library','The MagPi',{...issue,id:'two'},'pdf',template));
 assert.ok(previewPath('C:\\Library','../CON',{...issue,coverDate:null},'pdf',template).includes('Undated'));
});
test('naming templates reject traversal, absolute roots and unknown variables',()=>{
 for(const value of ['../{Issue}','C:\\{Issue}','/{Issue}','{Unknown}','{Issue','{Issue}//file','{Issue}:file'])assert.throws(()=>validateNamingTemplate(value));
});
test('previewPath uses the host path style for absolute roots',()=>{
 const root=path.resolve('C:', 'MagarrLibrary');
 const issue={id:'one',edition:'English',number:'137',coverLabel:'January 2024',coverDate:'2024-01'};
 const result=previewPath(root,'The MagPi',issue);
 assert.equal(path.isAbsolute(result),true);
 assert.match(result,new RegExp(`${path.sep.replace('\\','\\\\')}The MagPi${path.sep.replace('\\','\\\\')}`));
 assert.throws(()=>previewPath('relative-root','The MagPi',issue));
});
