const RESCAN = new Set(['always', 'afterManual', 'never']);

function validateLibraryWatchPolicy(input = {}) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid library watch policy');
  const extra = Object.keys(input).filter(key => key !== 'watchLibrary' && key !== 'rescan');
  if (extra.length) throw new Error('Unexpected library watch field: ' + extra[0]);
  const watchLibrary = input.watchLibrary === undefined ? false : input.watchLibrary;
  const rescan = input.rescan === undefined ? 'afterManual' : input.rescan;
  if (typeof watchLibrary !== 'boolean') throw new Error('Library watch must be true or false');
  if (!RESCAN.has(rescan)) throw new Error('Rescan policy must be always, afterManual, or never');
  return {watchLibrary, rescan};
}

const RESCAN_OPTIONS = [
  ['always', 'Always rescan after refresh'],
  ['afterManual', 'Rescan only after a manual library refresh'],
  ['never', 'Never automatically rescan']
];

export function renderLibraryWatchSettings(host, {policy, onSave, document: doc = globalThis.document} = {}) {
  const current = validateLibraryWatchPolicy(policy);
  const panel = doc.createElement('section');
  panel.className = 'card';
  const heading = doc.createElement('h2');
  heading.textContent = 'Library watch';
  const note = doc.createElement('p');
  note.textContent = 'Watching never deletes, moves, or renames existing files.';
  const form = doc.createElement('form');
  const watchLabel = doc.createElement('label');
  const watch = doc.createElement('input');
  watch.type = 'checkbox';
  watch.checked = current.watchLibrary;
  watchLabel.textContent = 'Watch library for new files';
  watchLabel.append(watch);
  const rescanLabel = doc.createElement('label');
  const rescan = doc.createElement('select');
  rescan.setAttribute('aria-label', 'Rescan policy');
  for (const [value, label] of RESCAN_OPTIONS) {
    const option = doc.createElement('option');
    option.value = value;
    option.textContent = label;
    option.selected = value === current.rescan;
    rescan.append(option);
  }
  rescan.value = current.rescan;
  rescanLabel.textContent = 'Rescan policy';
  rescanLabel.append(rescan);
  const save = doc.createElement('button');
  save.type = 'submit';
  save.textContent = 'Save';
  const message = doc.createElement('p');
  message.setAttribute('role', 'status');
  form.append(watchLabel, rescanLabel, save, message);
  panel.append(heading, note, form);
  host.append(panel);
  form.onsubmit = async event => {
    event?.preventDefault?.();
    if (save.disabled || host.isConnected === false) return;
    let next;
    try {
      next = validateLibraryWatchPolicy({watchLibrary: watch.checked === true, rescan: rescan.value});
    } catch (error) {
      message.textContent = error.message;
      return;
    }
    save.disabled = true;
    try {
      await onSave(next);
      if (host.isConnected !== false) message.textContent = 'Library watch settings saved. Restart Magarr to apply. Existing files stay in place.';
    } catch (error) {
      if (host.isConnected !== false) message.textContent = error.message;
    } finally {
      save.disabled = false;
    }
  };
  return panel;
}
