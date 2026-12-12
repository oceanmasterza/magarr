import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {sealRestore} from '../src/restore-application.mjs';

test('sealRestore ignores SQLite wal/shm sidecars left by restore transforms', async () => {
  const root = await mkdtemp(path.resolve('runtime/test/restore-seal-'));
  const id = 'restored-runtime-12345678-1234-1234-1234-1234567890ab';
  const destination = path.join(root, 'runtime/connection-secrets', id);
  await mkdir(destination, {recursive: true});
  await writeFile(path.join(destination, 'settings.json'), '{"bindAddress":"127.0.0.1"}');
  await writeFile(path.join(destination, 'metadata.sqlite'), 'db');
  await writeFile(path.join(destination, 'metadata.sqlite-wal'), 'wal');
  await writeFile(path.join(destination, 'metadata.sqlite-shm'), 'shm');
  const sealed = await sealRestore(root, destination);
  assert.equal(sealed.id, id);
  assert.equal(sealed.files, 2);
});
