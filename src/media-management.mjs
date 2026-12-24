// Port of Sonarr.Api.V3.Config.MediaManagementConfigController.
// Magazine nouns only. An import stays a verified copy, so hardlinks are never used.
// The recycling bin, empty-folder deletion, file dates and unmonitoring apply to library copies only
// (library-files.mjs). The remaining Sonarr fields are kept so saved settings stay readable; the form shows them as not used.

import path from 'node:path';

const TITLE = new Set(['always', 'bulkPacks', 'never']);
const PROPERS = new Set(['preferAndUpgrade', 'doNotUpgrade', 'doNotPrefer']);
const FILE_DATE = new Set(['none', 'localCoverDate', 'utcCoverDate']);
const PACK = new Set(['all', 'threshold', 'any']);
const DOCUMENT_EXT = new Set(['pdf', 'epub', 'cbz', 'cbr']);
const ARCHIVE_EXT = new Set(['zip', 'rar', '7z', 'cbz', 'cbr', 'cbt']);

export function defaultMediaManagement() {
  return {
    createEmptyMagazineFolders: false,
    deleteEmptyFolders: false,
    issueTitleRequired: 'always',
    skipFreeSpaceCheckWhenGrabbing: false,
    skipFreeSpaceCheckWhenImporting: false,
    copyUsingHardlinks: false,
    useScriptImport: false,
    scriptImportPath: '',
    userRejectedExtensions: '',
    packUpgrade: 'all',
    packUpgradeThreshold: 0,
    autoUnmonitorPreviouslyDownloadedIssues: false,
    downloadPropersAndRepacks: 'preferAndUpgrade',
    enableDocumentInfo: true,
    fileDate: 'none',
    recycleBin: '',
    recycleBinCleanupDays: 7
  };
}

const invalid = (message, code = 'media_management_invalid') => Object.assign(new Error(message), {code});

function flag(value, name) {
  if (typeof value !== 'boolean') throw invalid('Invalid ' + name);
  return value;
}

function suffixes(value) {
  if (typeof value !== 'string' || value.length > 300) throw new Error('Invalid rejected extensions');
  return value.split(',').map(item => item.trim().replace(/^\./, '').toLowerCase()).filter(Boolean);
}

export function validateMediaManagement(input) {
  const defaults = defaultMediaManagement();
  const source = input === undefined ? {} : input;
  if (!source || typeof source !== 'object' || Array.isArray(source)) throw new Error('Invalid media management settings');
  for (const key of Object.keys(source)) {
    if (!Object.hasOwn(defaults, key)) throw new Error('Unexpected media management field: ' + key);
  }
  const value = {...defaults, ...source};
  for (const key of ['createEmptyMagazineFolders', 'deleteEmptyFolders', 'skipFreeSpaceCheckWhenGrabbing', 'skipFreeSpaceCheckWhenImporting', 'copyUsingHardlinks', 'useScriptImport', 'autoUnmonitorPreviouslyDownloadedIssues', 'enableDocumentInfo']) {
    value[key] = flag(value[key], key);
  }
  if (!TITLE.has(value.issueTitleRequired)) throw new Error('Issue title requirement must be always, bulkPacks, or never');
  if (!PROPERS.has(value.downloadPropersAndRepacks)) throw new Error('Propers and repacks must be preferAndUpgrade, doNotUpgrade, or doNotPrefer');
  if (!FILE_DATE.has(value.fileDate)) throw invalid('File date must be none, localCoverDate, or utcCoverDate');
  if (!PACK.has(value.packUpgrade)) throw new Error('Pack upgrade must be all, threshold, or any');
  if (typeof value.packUpgradeThreshold !== 'number' || Number.isNaN(value.packUpgradeThreshold) || value.packUpgradeThreshold < 0 || value.packUpgradeThreshold > 100) throw new Error('Pack upgrade threshold must be between 0 and 100');
  if (!Number.isInteger(value.recycleBinCleanupDays) || value.recycleBinCleanupDays < 0 || value.recycleBinCleanupDays > 3650) throw invalid('Recycling bin cleanup days must be between 0 and 3650', 'invalid_recycle_bin_cleanup');
  if (typeof value.scriptImportPath !== 'string' || value.scriptImportPath.length > 300) throw new Error('Invalid import script path');
  if (value.useScriptImport && !value.scriptImportPath.trim()) throw new Error('Import script path is required');
  if (typeof value.recycleBin !== 'string' || value.recycleBin.length > 300) throw invalid('Invalid recycling bin path', 'invalid_recycle_bin');
  value.recycleBin = value.recycleBin.trim();
  if (value.recycleBin && (!path.isAbsolute(value.recycleBin) || path.parse(value.recycleBin).root === path.resolve(value.recycleBin))) throw invalid('Recycling bin must be a folder with a full path', 'invalid_recycle_bin');
  if (value.recycleBin) value.recycleBin = path.resolve(value.recycleBin);
  const rejected = suffixes(value.userRejectedExtensions);
  for (const extension of rejected) {
    if (!/^[a-z0-9]{1,8}$/.test(extension)) throw new Error('Rejected extensions must be short file suffixes');
    if (ARCHIVE_EXT.has(extension)) throw new Error('Rejected extensions may not include valid archive extensions: .' + extension);
    if (DOCUMENT_EXT.has(extension)) throw new Error('Rejected extensions may not include valid magazine file extensions: .' + extension);
  }
  return {...value, userRejectedExtensions: rejected.join(',')};
}

// Radarr skips the free-space reserve when this is set. The copy must still fit.
export function importReserveMiB(settings) {
  const media = validateMediaManagement(settings?.mediaManagement);
  if (media.skipFreeSpaceCheckWhenImporting) return 0;
  const reserve = settings?.minimumFreeSpaceMiB ?? 1024;
  if (!Number.isSafeInteger(reserve) || reserve < 0) throw new Error('Invalid minimum free space');
  return reserve;
}

const within = (parent, child) => {
  const relative = path.relative(path.resolve(parent), path.resolve(child));
  return relative === '' || (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative));
};

// The recycling bin holds files taken out of the library, so it may not be a library or download folder,
// lie inside one, or contain one.
export function assertRecycleBinSeparate(recycleBin, folders) {
  if (!recycleBin) return;
  for (const folder of folders) {
    if (folder && (within(folder, recycleBin) || within(recycleBin, folder))) throw Object.assign(new Error('Recycling bin must be outside the library, download and Magarr data folders'), {status: 400, code: 'invalid_recycle_bin'});
  }
}

// What Magarr does with library copies. Hardlinks are never used: an import is a copy.
export function appliedMediaActions(settings) {
  const media = validateMediaManagement(settings?.mediaManagement);
  return {
    copyUsingHardlinks: false,
    deleteEmptyFolders: media.deleteEmptyFolders,
    createEmptyMagazineFolders: media.createEmptyMagazineFolders && !media.deleteEmptyFolders,
    unmonitorDeletedIssues: media.autoUnmonitorPreviouslyDownloadedIssues,
    fileDate: media.fileDate,
    recycleBin: media.recycleBin,
    recycleBinCleanupDays: media.recycleBinCleanupDays
  };
}
