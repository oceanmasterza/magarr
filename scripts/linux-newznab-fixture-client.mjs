#!/usr/bin/env node
import { NewznabClient } from '../src/usenet.mjs';
import { parseWithArr } from '../src/arr-bridge.mjs';

const port = process.env.MAGARR_FIXTURE_PORT || '18888';
const client = new NewznabClient(
  { baseUrl: `http://127.0.0.1:${port}`, apiKey: 'fixture', apiPath: '/api' },
  fetch,
  parseWithArr
);
const rows = await client.search('MagPi');
if (rows.length !== 1) throw new Error('expected 1 release, got ' + rows.length);
if (rows[0].title !== 'The.MagPi-Issue.137.January.2024.TruePDF') throw new Error('bad title: ' + rows[0].title);
if (rows[0].size !== 12345) throw new Error('bad size');
console.log('LINUX_NEWZNAB_FIXTURE_OK title=' + rows[0].title);
