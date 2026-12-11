import test from 'node:test';
import assert from 'node:assert/strict';
import {mapSourcePath,validateMappings} from '../src/path-mapping.mjs';
test('source mapping uses directory boundaries and most specific prefix',()=>{
 const mappings=[{remote:'/downloads',local:'C:\\Downloads'},{remote:'/downloads/magazines',local:'D:\\Magazines'}];
 assert.equal(mapSourcePath('/downloads/magazines/issue/file.pdf',mappings),'D:\\Magazines\\issue\\file.pdf');
 assert.equal(mapSourcePath('/downloads-other/file.pdf',mappings),'/downloads-other/file.pdf');
 assert.equal(mapSourcePath('/downloads/../private/file.pdf',mappings),'/downloads/../private/file.pdf');
});
test('Windows mapping is case insensitive while POSIX mapping is case sensitive',()=>{
 assert.equal(mapSourcePath('Z:\\SEED\\file.pdf',[{remote:'z:\\seed',local:'C:\\Seed'}]),'C:\\Seed\\file.pdf');
 assert.equal(mapSourcePath('/Downloads/file.pdf',[{remote:'/downloads',local:'C:\\Seed'}]),'/Downloads/file.pdf');
 assert.throws(()=>validateMappings([{remote:'relative',local:'C:\\Seed'}]));
 assert.throws(()=>validateMappings([{remote:'Z:\\seed',local:'C:\\Seed'},{remote:'z:\\SEED',local:'D:\\Seed'}]));
});
