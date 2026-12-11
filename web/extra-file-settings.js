const EXTENSION = /^[a-z0-9]{1,8}$/;
const DOCUMENT_EXTENSIONS = new Set(['pdf', 'epub', 'cbz', 'cbr', 'cbt', 'zip', 'rar', '7z']);

export function validateExtraFilePolicy(input) {
  if (input == null) return {enabled: false, extensions: []};
  if (typeof input !== 'object' || Array.isArray(input)) throw Error('Extra-file policy must be an object');
  const enabled = input.enabled === undefined ? false : input.enabled;
  if (typeof enabled !== 'boolean') throw Error('Extra-file enabled must be true or false');
  const extensions = input.extensions === undefined ? [] : input.extensions;
  if (!Array.isArray(extensions)) throw Error('Extra-file extensions must be a list');
  if (extensions.length > 20) throw Error('At most 20 extra-file extensions are allowed');
  const seen = new Set();
  for (const extension of extensions) {
    if (typeof extension !== 'string' || /[\\/]/.test(extension) || extension.includes('.') || !EXTENSION.test(extension)) {
      throw Error('Extra-file extensions must be 1 to 8 lowercase letters or digits with no dot or path separator');
    }
    if (DOCUMENT_EXTENSIONS.has(extension)) throw Error('Document types cannot be copied as extra-file sidecars: ' + extension);
    if (seen.has(extension)) throw Error('Duplicate extra-file extension: ' + extension);
    seen.add(extension);
  }
  return {enabled, extensions: [...extensions]};
}

function tokens(value) {
  return String(value ?? '').split(',').map(item => item.trim()).filter(item => item.length > 0);
}

export function renderExtraFileSettings(host, {policy, onSave, document = globalThis.document} = {}) {
  const el = (tag, text) => {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const panel = el('section'), form = el('form'), message = el('p');
  panel.className = 'card';
  message.setAttribute('role', 'status');
  const enabled = el('input');
  enabled.type = 'checkbox';
  enabled.checked = policy?.enabled === true;
  enabled.setAttribute('aria-label', 'Enabled');
  const enabledLabel = el('label', 'Enabled');
  enabledLabel.append(enabled);
  const extensions = el('input');
  extensions.type = 'text';
  extensions.value = Array.isArray(policy?.extensions) ? policy.extensions.join(', ') : '';
  extensions.setAttribute('aria-label', 'Approved sidecar extensions');
  const extensionsLabel = el('label', 'Approved sidecar extensions');
  extensionsLabel.append(extensions);
  const save = el('button', 'Save');
  save.type = 'submit';
  form.append(enabledLabel, extensionsLabel, save, message);
  panel.append(el('h2', 'Extra files'), el('p', 'Approved sidecar copies sit beside the library document. Existing different files are left unchanged. Sources are not moved.'), form);
  let busy = false;
  form.onsubmit = async event => {
    event.preventDefault();
    if (busy || host?.isConnected !== true) return;
    busy = true;
    save.disabled = true;
    try {
      const next = validateExtraFilePolicy({enabled: enabled.checked, extensions: tokens(extensions.value)});
      if (host?.isConnected !== true) return;
      await onSave(next);
      if (host?.isConnected === true) message.textContent = 'Extra-file settings saved.';
    } catch (error) {
      if (host?.isConnected === true) message.textContent = error.message;
    } finally {
      busy = false;
      if (host?.isConnected === true) save.disabled = false;
    }
  };
  host?.append?.(panel);
  return {panel, controls: {enabled, extensions, save, message, form}};
}
