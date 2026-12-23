import test from 'node:test';import assert from 'node:assert/strict';import {apiErrorMessage,errorCodeMessage} from '../web/api-errors.js';import {readFileSync} from 'node:fs';
test('known add and profile failures have actionable messages; unknown server text stays private',()=>{assert.match(apiErrorMessage(409,'add_draft_expired'),/select the magazine/);assert.match(apiErrorMessage(409,'profile_in_use'),/Reassign/);assert.equal(apiErrorMessage(500,'secret URL password'), 'Request failed (500).');assert.equal(apiErrorMessage(500,'constructor'),'Request failed (500).');assert.match(apiErrorMessage(401),/Sign in/);});

// Each source module and the screen that may hold its own code-to-text map (null: api-errors.js only).
const codeSources={'irc-transport':'irc-downloads','irc-downloads':'irc-downloads','openbooks-results':'irc-downloads','direct-downloads':'direct-downloads','direct-download-network':'direct-downloads','direct-feeds':'direct-feeds',usenet:null,'nzbget-client':null,'nzbvortex-client':null,'usenet-blackhole':null,'sab-worker':null,'failed-downloads':null,'telegram-service':'telegram'};
// Codes are snake_case literals in the first argument of fail(), error(), coded() or Error(), or assigned to a code-like field.
function thrownCodes(text){
 const found=new Set(),snake=/'([a-z0-9]+(?:_[a-z0-9]+)+)'/g;
 for(const call of text.matchAll(/\b(?:fail|error|coded|Error)\(/g)){
  let depth=1,index=call.index+call[0].length,quote=null;const start=index;
  for(;index<text.length&&depth>0;index++){const c=text[index];if(quote){if(c==='\\')index++;else if(c===quote)quote=null;}else if(c==="'"||c==='"'||c==='`')quote=c;else if(c==='(')depth++;else if(c===')')depth--;else if(c===','&&depth===1)break;}
  for(const literal of text.slice(start,index).matchAll(snake))found.add(literal[1]);
 }
 for(const field of text.matchAll(/\b(?:code|error|lastError|reason)\s*[:=]\s*'([a-z0-9]+(?:_[a-z0-9]+)+)'/g))found.add(field[1]);
 return found;
}
test('the code scanner reads direct, conditional and assigned codes',()=>{
 assert.deepEqual([...thrownCodes("throw fail(busy?'synthetic_busy':'synthetic_idle',409);x={code:'synthetic_field'};error('synthetic_call');fail('plain')")].sort(),['synthetic_busy','synthetic_call','synthetic_field','synthetic_idle']);
});
test('every error code a download source can raise has user-facing text',()=>{
 const missing=[];let total=0;
 for(const [name,screen] of Object.entries(codeSources)){
  const screenText=screen?readFileSync(new URL('../web/'+screen+'.js',import.meta.url),'utf8'):'';
  for(const code of thrownCodes(readFileSync(new URL('../src/'+name+'.mjs',import.meta.url),'utf8'))){
   total++;
   const shared=errorCodeMessage(code)!==code.replaceAll('_',' '),local=new RegExp("(?:^|[\\s{,'\"])"+code+"['\"]?\\s*:").test(screenText);
   if(!shared&&!local)missing.push(name+': '+code);
  }
 }
 assert.ok(total>100,'scanner found only '+total+' codes');
 assert.deepEqual(missing,[],'add a message to web/api-errors.js for each of these codes');
});
