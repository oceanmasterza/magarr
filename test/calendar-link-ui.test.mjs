import test from 'node:test';
import assert from 'node:assert/strict';
import {calendarFeedUrl,openCalendarLink} from '../web/calendar-link.js';
class Node{constructor(tag){this.tagName=tag.toUpperCase();this.children=[];this.attributes={};this.value='';this._text='';this.open=false;}get textContent(){return this._text+this.children.map(c=>c.textContent).join('');}set textContent(v){this._text=String(v);this.children=[];}append(...n){this.children.push(...n);}setAttribute(k,v){this.attributes[k]=v;}removeAttribute(k){delete this.attributes[k];delete this[k];}showModal(){this.open=true;}close(){this.open=false;this.onclose?.();}remove(){this.removed=true;}}
const page=()=>({createElement:tag=>new Node(tag),body:new Node('body')});
test('the feed address carries the key, the unmonitored choice and the date kind under the app base',()=>{
 assert.equal(calendarFeedUrl({origin:'http://nas:8786',base:'/magarr',apiKey:'a b&c',unmonitored:true,basis:'release'}),'http://nas:8786/magarr/feed/v1/calendar/magarr.ics?unmonitored=true&basis=release&apikey=a%20b%26c');
 assert.equal(calendarFeedUrl({origin:'https://x',apiKey:'k'}),'https://x/feed/v1/calendar/magarr.ics?unmonitored=false&basis=cover&apikey=k');
 assert.match(calendarFeedUrl({origin:'https://x',apiKey:'k',basis:'<script>'}),/basis=cover/);
});
test('iCal Link reads the API key once, follows its two options and copies the address',async()=>{
 const document=page(),copied=[],calls=[];
 const ui=await openCalendarLink({api:async route=>{calls.push(route);return {apiKey:'secret-key'};},appBase:'/app',document,location:{origin:'https://magarr.example'},navigator:{clipboard:{writeText:async text=>copied.push(text)}}});
 assert.deepEqual(calls,['auth/api-key']);assert.equal(ui.dialog.open,true);assert.match(ui.dialog.textContent,/Magarr Calendar Feed/);
 assert.equal(ui.controls.address.value,'https://magarr.example/app/feed/v1/calendar/magarr.ics?unmonitored=false&basis=cover&apikey=secret-key');
 assert.equal(ui.controls.subscribe.href,'webcal://magarr.example/app/feed/v1/calendar/magarr.ics?unmonitored=false&basis=cover&apikey=secret-key');
 ui.controls.include.checked=true;ui.controls.include.onchange();ui.controls.dates.value='release';ui.controls.dates.onchange();
 assert.match(ui.controls.address.value,/unmonitored=true&basis=release/);
 await ui.controls.copy.onclick();assert.deepEqual(copied,[ui.controls.address.value]);assert.equal(ui.controls.status.textContent,'Copied');
 ui.controls.close.onclick();assert.equal(ui.dialog.open,false);assert.equal(ui.dialog.removed,true);
});
test('iCal Link shows the failure and no address when the key cannot be read or copied',async()=>{
 const failed=await openCalendarLink({api:async()=>{throw Error('Sign in again.');},document:page(),location:{origin:'http://x'},navigator:{}});
 assert.equal(failed.controls.address.value,'');assert.equal(failed.controls.copy.disabled,true);assert.equal(failed.controls.status.textContent,'Sign in again.');assert.equal(failed.controls.subscribe.href,undefined);
 await failed.controls.copy.onclick();assert.equal(failed.controls.status.textContent,'Sign in again.');
 const blocked=await openCalendarLink({api:async()=>({apiKey:'k'}),document:page(),location:{origin:'http://x'},navigator:{clipboard:{writeText:async()=>{throw Error('denied');}}}});
 await blocked.controls.copy.onclick();assert.equal(blocked.controls.status.textContent,'Press Ctrl+C to copy');
});
