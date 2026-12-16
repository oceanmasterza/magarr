// Port of Sonarr.Api.V3.Config.MediaManagementConfigController.
// Magazine nouns only. Imports stay verified copies: empty-folder deletion,
// hardlinks and the recycling bin are stored for the form and are never applied.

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

function flag(value, name) {
  if (typeof value !== 'boolean') throw new Error('Invalid ' + name);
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
  if (!FILE_DATE.has(value.fileDate)) throw new Error('File date must be none, localCoverDate, or utcCoverDate');
  if (!PACK.has(value.packUpgrade)) throw new Error('Pack upgrade must be all, threshold, or any');
  if (typeof value.packUpgradeThreshold !== 'number' || Number.isNaN(value.packUpgradeThreshold) || value.packUpgradeThreshold < 0 || value.packUpgradeThreshold > 100) throw new Error('Pack upgrade threshold must be between 0 and 100');
  if (!Number.isInteger(value.recycleBinCleanupDays) || value.recycleBinCleanupDays < 0) throw new Error('Recycling bin cleanup days must be zero or greater');
  if (typeof value.scriptImportPath !== 'string' || value.scriptImportPath.length > 300) throw new Error('Invalid import script path');
  if (value.useScriptImport && !value.scriptImportPath.trim()) throw new Error('Import script path is required');
  if (typeof value.recycleBin !== 'string' || value.recycleBin.length > 300) throw new Error('Invalid recycling bin path');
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

// Magazine rule. These Radarr actions move or replace the original file.
export function appliedMediaActions(settings) {
  validateMediaManagement(settings?.mediaManagement);
  return {deleteEmptyFolders: false, copyUsingHardlinks: false, recycleBin: ''};
}
