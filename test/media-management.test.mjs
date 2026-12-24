import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir} from 'node:fs/promises';
import path from 'node:path';
import {validateMediaManagement, defaultMediaManagement, importReserveMiB, appliedMediaActions} from '../src/media-management.mjs';
import {loadRuntimeConfig} from '../src/config.mjs';
import {UiSettings} from '../src/ui-settings.mjs';
import {namingPreview} from '../src/naming-preview.mjs';
import {apiErrorMessage} from '../web/api-errors.js';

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

const binPath = path.resolve('runtime/test/recycle-bin-example');

test('the recycling bin must be a full folder path and its cleanup a sensible number of days', () => {
  assert.equal(validateMediaManagement({recycleBin: '  ' + binPath + '  '}).recycleBin, binPath);
  assert.throws(() => validateMediaManagement({recycleBin: 'bin'}), {code: 'invalid_recycle_bin'});
  assert.throws(() => validateMediaManagement({recycleBin: path.parse(binPath).root}), {code: 'invalid_recycle_bin'});
  assert.throws(() => validateMediaManagement({recycleBinCleanupDays: -1}), {code: 'invalid_recycle_bin_cleanup'});
  assert.throws(() => validateMediaManagement({recycleBinCleanupDays: 5000}), {code: 'invalid_recycle_bin_cleanup'});
  assert.throws(() => validateMediaManagement({recycleBinCleanupDays: 1.5}), {code: 'invalid_recycle_bin_cleanup'});
  assert.throws(() => validateMediaManagement({fileDate: 'yesterday'}), {code: 'media_management_invalid'});
  assert.equal(validateMediaManagement({recycleBinCleanupDays: 0}).recycleBinCleanupDays, 0);
});

test('import reserve follows the skip flag and destructive Radarr actions are not applied', () => {
  assert.equal(importReserveMiB({minimumFreeSpaceMiB: 2048, mediaManagement: {skipFreeSpaceCheckWhenImporting: true}}), 0);
  assert.equal(importReserveMiB({minimumFreeSpaceMiB: 2048}), 2048);
  // Hardlinks are never used; the library file options are what was saved.
  assert.deepEqual(appliedMediaActions({mediaManagement: {deleteEmptyFolders: true, createEmptyMagazineFolders: true, copyUsingHardlinks: true, autoUnmonitorPreviouslyDownloadedIssues: true, fileDate: 'utcCoverDate', recycleBin: binPath, recycleBinCleanupDays: 30}}),
    {copyUsingHardlinks: false, deleteEmptyFolders: true, createEmptyMagazineFolders: false, unmonitorDeletedIssues: true, fileDate: 'utcCoverDate', recycleBin: binPath, recycleBinCleanupDays: 30});
  assert.deepEqual(appliedMediaActions({}), {copyUsingHardlinks: false, deleteEmptyFolders: false, createEmptyMagazineFolders: false, unmonitorDeletedIssues: false, fileDate: 'none', recycleBin: '', recycleBinCleanupDays: 7});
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

test('a recycling bin inside the library, the download folder or the Magarr data folder is refused when saving', async () => {
  await mkdir('runtime/test', {recursive: true});
  const root = await mkdtemp(path.resolve('runtime/test/media-management-bin-'));
  const downloadRoot = path.join(root, 'downloads'), libraryRoot = path.join(root, 'library');
  await mkdir(downloadRoot);
  await mkdir(libraryRoot);
  const load = recycleBin => loadRuntimeConfig(root, {}, {downloadRoot, libraryRoot, mediaManagement: {recycleBin}});
  for (const inside of [path.join(libraryRoot, 'bin'), libraryRoot, path.join(downloadRoot, 'bin'), path.join(root, 'runtime', 'bin'), root]) await assert.rejects(load(inside), {code: 'invalid_recycle_bin'}, inside);
  assert.equal((await load(path.join(root, 'recycle bin'))).mediaManagement.recycleBin, path.join(root, 'recycle bin'));
  // The saved setting reaches the settings page with a reason, and the running importers without a restart.
  const store = new UiSettings(root);
  await mkdir(path.join(root, 'runtime'), {recursive: true});
  let applied = 0;
  store.onSettingsSaved = async () => { applied++; };
  const initial = await store.get();
  const document = {downloadRoot, libraryRoot};
  await assert.rejects(store.save({kind: 'settings', document: {...document, mediaManagement: {recycleBin: path.join(libraryRoot, 'bin')}}, expectedRevision: initial.settings.revision}), {status: 400, code: 'invalid_recycle_bin'});
  await assert.rejects(store.save({kind: 'settings', document: {...document, namingTemplate: '{Title}/{Issue}'}, expectedRevision: initial.settings.revision}), {status: 400, code: 'invalid_naming_token'});
  await assert.rejects(store.save({kind: 'settings', document: {...document, libraryRoot: downloadRoot}, expectedRevision: initial.settings.revision}), {status: 400, code: 'content_folders_overlap'});
  assert.equal(applied, 0);
  const saved = await store.save({kind: 'settings', document: {...document, namingTemplate: '{Magazine}/{Issue}', mediaManagement: {recycleBin: path.join(root, 'recycle bin'), fileDate: 'localCoverDate'}}, expectedRevision: initial.settings.revision});
  assert.equal(applied, 1);
  assert.equal(saved.document.mediaManagement.fileDate, 'localCoverDate');
  assert.equal((await loadRuntimeConfig(root, {})).namingTemplate, '{Magazine}/{Issue}');
  for (const code of ['invalid_recycle_bin', 'invalid_recycle_bin_cleanup', 'media_management_invalid', 'invalid_naming_token', 'invalid_naming_format', 'content_folders_overlap', 'invalid_content_folder']) assert.match(apiErrorMessage(400, code), /^[A-Z].*\.$/, code);
  assert.doesNotMatch(apiErrorMessage(400, 'invalid_recycle_bin'), /Request failed/);
});

test('the naming example works without any issue and {Magazine} names the magazine', () => {
  const libraryRoot = path.resolve('runtime/test/naming-example-library');
  const settings = {libraryRoot, namingTemplate: null}, metadata = {get: () => null};
  const standard = namingPreview(metadata, settings, {});
  assert.match(path.relative(libraryRoot, standard.path), /^The Example Magazine[\\/]UK[\\/]2026[\\/]The Example Magazine - November 2026 - [0-9a-f]{12}\.pdf$/);
  assert.deepEqual(standard.tokens.map(item => item.token), ['{Magazine}', '{Edition}', '{Year}', '{Issue}', '{Number}']);
  const custom = namingPreview(metadata, settings, {template: '{Magazine} ({Year})/{Magazine} {Number} - {Issue}'});
  assert.match(path.relative(libraryRoot, custom.path), /^The Example Magazine \(2026\)[\\/]The Example Magazine 412 - November 2026 - [0-9a-f]{12}\.pdf$/);
  // {Publication} keeps working for formats saved before {Magazine} existed.
  assert.equal(namingPreview(metadata, settings, {template: '{Publication}/{Issue}'}).path, namingPreview(metadata, settings, {template: '{Magazine}/{Issue}'}).path);
  assert.equal(namingPreview(metadata, settings, {template: null}).path, standard.path);
  assert.throws(() => namingPreview(metadata, settings, {template: '{Title}/{Issue}'}), {status: 400, code: 'invalid_naming_token'});
  assert.throws(() => namingPreview(metadata, settings, {template: 'C:\\{Issue}'}), {status: 400, code: 'invalid_naming_format'});
  assert.throws(() => namingPreview(metadata, settings, {template: ('{Magazine} '.repeat(12) + '/').repeat(3) + '{Issue}'}), {status: 400});
  assert.throws(() => namingPreview(metadata, settings, {issueId: 'absent'}), {status: 404});
});
