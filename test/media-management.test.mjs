import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir} from 'node:fs/promises';
import path from 'node:path';
import {validateMediaManagement, defaultMediaManagement, importReserveMiB, appliedMediaActions} from '../src/media-management.mjs';
import {loadRuntimeConfig} from '../src/config.mjs';

test('media management defaults match Radarr and reject magazine or archive extensions', () => {
  assert.equal(validateMediaManagement().issueTitleRequired, 'always');
  assert.equal(validateMediaManagement().downloadPropersAndRepacks, 'preferAndUpgrade');
  assert.equal(validateMediaManagement().fileDate, 'none');
  assert.equal(validateMediaManagement({userRejectedExtensions: 'nfo, jpg'}).userRejectedExtensions, 'nfo,jpg');
  assert.throws(() => validateMediaManagement({userRejectedExtensions: 'pdf'}), /magazine file extensions/);
  assert.throws(() => validateMediaManagement({userRejectedExtensions: 'zip'}), /archive extensions/);
  assert.throws(() => validateMediaManagement({packUpgradeThreshold: 101}), /threshold/);
  assert.throws(() => validateMediaManagement({issueTitleRequired: 'sometimes'}), /Issue title/);
  assert.throws(() => validateMediaManagement({deleteFiles: true}), /Unexpected media management field/);
  assert.deepEqual(Object.keys(defaultMediaManagement()).includes('copyUsingHardlinks'), true);
});

test('import reserve follows the skip flag and destructive Radarr actions are not applied', () => {
  assert.equal(importReserveMiB({minimumFreeSpaceMiB: 2048, mediaManagement: {skipFreeSpaceCheckWhenImporting: true}}), 0);
  assert.equal(importReserveMiB({minimumFreeSpaceMiB: 2048}), 2048);
  assert.deepEqual(appliedMediaActions({mediaManagement: {deleteEmptyFolders: true, copyUsingHardlinks: true, recycleBin: 'D:\\recycle'}}), {deleteEmptyFolders: false, copyUsingHardlinks: false, recycleBin: ''});
});

test('runtime config accepts media management and keeps the copy reserve', async () => {
  await mkdir('runtime/test', {recursive: true});
  const root = await mkdtemp(path.resolve('runtime/test/media-management-'));
  const downloadRoot = path.join(root, 'downloads');
  const libraryRoot = path.join(root, 'library');
  await mkdir(downloadRoot);
  await mkdir(libraryRoot);
  const settings = await loadRuntimeConfig(root, {}, {downloadRoot, libraryRoot, mediaManagement: {skipFreeSpaceCheckWhenImporting: true, userRejectedExtensions: 'nfo'}});
  assert.equal(settings.mediaManagement.skipFreeSpaceCheckWhenImporting, true);
  assert.equal(settings.mediaManagement.userRejectedExtensions, 'nfo');
  assert.equal(importReserveMiB(settings), 0);
  await assert.rejects(loadRuntimeConfig(root, {}, {downloadRoot, libraryRoot, mediaManagement: {userRejectedExtensions: 'epub'}}), /magazine file extensions/);
});
