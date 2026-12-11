// Magazine-library equivalent of Lidarr watchLibraryForChanges and rescanAfterRefresh.
// Describes whether a refresh, manual command, or future watch event should rescan.
// Does not start a filesystem watcher and never deletes, moves, or renames files.

const RESCAN = new Set(['always', 'afterManual', 'never']);
const TRIGGERS = new Set(['manual', 'refresh', 'watch']);

export function validateLibraryWatchPolicy(input = {}) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid library watch policy');
  const extra = Object.keys(input).filter(key => key !== 'watchLibrary' && key !== 'rescan');
  if (extra.length) throw new Error('Unexpected library watch field: ' + extra[0]);
  const watchLibrary = input.watchLibrary === undefined ? false : input.watchLibrary;
  const rescan = input.rescan === undefined ? 'afterManual' : input.rescan;
  if (typeof watchLibrary !== 'boolean') throw new Error('Library watch must be true or false');
  if (!RESCAN.has(rescan)) throw new Error('Rescan policy must be always, afterManual, or never');
  return {watchLibrary, rescan};
}

export function decideRescan({policy, trigger} = {}) {
  const validated = validateLibraryWatchPolicy(policy);
  if (!TRIGGERS.has(trigger)) throw new Error('Invalid rescan trigger');
  if (trigger === 'manual') return true;
  if (trigger === 'refresh') return validated.rescan === 'always';
  return validated.watchLibrary === true && validated.rescan === 'always';
}

export function planWatch(policy) {
  return {enabled: validateLibraryWatchPolicy(policy).watchLibrary};
}
