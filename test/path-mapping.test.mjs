import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {mapSourcePath,validateMappings} from '../src/path-mapping.mjs';
// Only the remote side may use another OS's syntax. Local paths must be absolute on this host.
const downloads=path.resolve('Downloads'),magazines=path.resolve('Magazines'),seed=path.resolve('Seed');
test('source mapping uses directory boundaries and most specific prefix',()=>{
 const mappings=[{remote:'/downloads',local:downloads},{remote:'/downloads/magazines',local:magazines}];
 assert.equal(mapSourcePath('/downloads/magazines/issue/file.pdf',mappings),path.join(magazines,'issue','file.pdf'));
 assert.equal(mapSourcePath('/downloads-other/file.pdf',mappings),'/downloads-other/file.pdf');
 assert.equal(mapSourcePath('/downloads/../private/file.pdf',mappings),'/downloads/../private/file.pdf');
});
test('Windows mapping is case insensitive while POSIX mapping is case sensitive',()=>{
 assert.equal(mapSourcePath('Z:\\SEED\\file.pdf',[{remote:'z:\\seed',local:seed}]),path.join(seed,'file.pdf'));
 assert.equal(mapSourcePath('/Downloads/file.pdf',[{remote:'/downloads',local:seed}]),'/Downloads/file.pdf');
 assert.throws(()=>validateMappings([{remote:'relative',local:seed}]),/Invalid source mapping paths/);
 assert.throws(()=>validateMappings([{remote:'/downloads',local:'relative'}]),/Invalid source mapping paths/);
 assert.throws(()=>validateMappings([{remote:'Z:\\seed',local:seed},{remote:'z:\\SEED',local:downloads}]),/Duplicate source mapping/);
});
