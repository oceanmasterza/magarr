import test from 'node:test';
import assert from 'node:assert/strict';
import {eventSnapshot} from '../src/event-snapshot.mjs';

test('history names every download source Magarr has, and nothing it does not know',()=>{
 for(const protocol of ['torrent','usenet','direct','manual','telegram','irc','relay'])assert.equal(eventSnapshot({protocol}).protocol,protocol);
 assert.equal(eventSnapshot({protocol:'relay',provider:'relay'}).provider,'relay');
 assert.equal(eventSnapshot({protocol:'ftp',provider:'ftp'}).protocol,'unknown');
 assert.equal(eventSnapshot({protocol:'ftp',provider:'ftp'}).provider,null);
});
