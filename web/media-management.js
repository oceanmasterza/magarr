// Settings → Media Management, after Sonarr's MediaManagement.tsx and Naming.tsx.
// Episode, series and season are issue, magazine and year. An import is always a copy, so the
// Sonarr options that only make sense for a moved or hardlinked file are shown as not used.

import {addBrowse} from './folder-browser.js';
import {openRenamePreview} from './library-files.js';

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function row(label, control, help) {
  const line = el('label', label);
  line.append(control);
  const wrap = el('div', undefined, 'form-row');
  wrap.append(line);
  if (help) wrap.append(el('p', help, 'muted'));
  return wrap;
}

function select(label, value, options, help) {
  const input = el('select');
  input.setAttribute('aria-label', label);
  for (const [id, text] of options) {
    const option = el('option', text);
    option.value = id;
    option.selected = id === value;
    input.append(option);
  }
  input.value = value;
  return {input, line: row(label, input, help)};
}

function check(label, checked, help) {
  const input = el('input');
  input.type = 'checkbox';
  input.checked = checked === true;
  const line = el('label', ' ' + label);
  line.prepend(input);
  const wrap = el('div', undefined, 'form-row check-row');
  wrap.append(line);
  if (help) wrap.append(el('p', help, 'muted'));
  return {input, line: wrap};
}

function numberField(label, value, help, {min = 0, max = 1048576, step = 1} = {}) {
  const input = el('input');
  input.type = 'number';
  input.min = String(min);
  input.max = String(max);
  input.step = String(step);
  input.value = value ?? '';
  input.setAttribute('aria-label', label);
  return {input, line: row(label, input, help)};
}

function textField(label, value, help) {
  const input = el('input');
  input.type = 'text';
  input.value = value ?? '';
  input.setAttribute('aria-label', label);
  return {input, line: row(label, input, help)};
}

// A Sonarr option Magarr has no use for: shown in its place, switched off, with the reason.
function notUsed(label, reason) {
  const entry = check(label, false, 'Not used: ' + reason);
  entry.input.disabled = true;
  return entry.line;
}

export const mediaDefaults = {
  createEmptyMagazineFolders: false,
  deleteEmptyFolders: false,
  skipFreeSpaceCheckWhenImporting: false,
  autoUnmonitorPreviouslyDownloadedIssues: false,
  fileDate: 'none',
  recycleBin: '',
  recycleBinCleanupDays: 7
};

export async function renderMediaManagement(host, api) {
  const data = await api('ui-settings');
  const record = data.settings;
  const document = structuredClone(record.document);
  const effective = data.effective;
  const media = {...mediaDefaults, ...(effective.mediaManagement || {})};
  const extra = effective.extraFiles || {enabled: false, extensions: []};
  const panel = el('article', undefined, 'card');
  panel.append(el('h2', 'Media Management'));
  const form = el('form');
  form.id = 'mediaManagementSettings';

  // Issue naming: the format, the tokens it may use, and an example that follows what is typed.
  const naming = el('fieldset');
  naming.append(el('legend', 'Issue Naming'));
  const template = textField('Standard Issue Format', document.namingTemplate ?? effective.namingTemplate ?? '', 'Blank: {Magazine}/{Edition}/{Year}/{Magazine} - {Issue}. A short code and the file type are added to every name.');
  template.input.spellcheck = false;
  const tokens = el('p', 'File Name Tokens: ');
  const previewIssue = el('select');
  previewIssue.setAttribute('aria-label', 'Example issue');
  const sample = el('option', 'Sample issue');
  sample.value = '';
  previewIssue.append(sample);
  const example = el('p');
  example.setAttribute('role', 'status');
  const renameButton = el('button', 'Preview Rename');
  renameButton.type = 'button';
  naming.append(template.line, tokens, row('Example issue', previewIssue), example, renameButton);
  let previewSequence = 0, previewTimer = null;
  const showExample = async () => {
    const sequence = ++previewSequence;
    try {
      const input = {template: template.input.value.trim() || null};
      if (previewIssue.value) input.issueId = previewIssue.value;
      const preview = await api('naming-preview', {method: 'POST', body: JSON.stringify(input)});
      if (sequence !== previewSequence) return;
      if (!tokens.children.length) for (const item of preview.tokens || []) {
        const button = el('button', item.token);
        button.type = 'button';
        button.title = 'Example: ' + item.example;
        button.onclick = () => {
          const field = template.input, start = field.selectionStart ?? field.value.length, end = field.selectionEnd ?? start;
          field.value = field.value.slice(0, start) + item.token + field.value.slice(end);
          field.focus();
          field.setSelectionRange?.(start + item.token.length, start + item.token.length);
          showExample();
        };
        tokens.append(button, ' ');
      }
      example.replaceChildren('Example: ', el('code', preview.path));
    } catch (error) {
      if (sequence === previewSequence) example.textContent = error.message;
    }
  };
  template.input.oninput = () => { clearTimeout(previewTimer); previewTimer = setTimeout(showExample, 250); };
  previewIssue.onchange = showExample;
  showExample();
  api('issues').then(({items}) => {
    for (const item of items.slice(0, 500)) {
      const option = el('option', item.document.coverLabel || item.document.number || item.id);
      option.value = item.id;
      previewIssue.append(option);
    }
  }).catch(() => { /* the sample issue is enough */ });
  renameButton.onclick = () => { openRenamePreview({api}); };

  const folders = el('fieldset');
  folders.append(el('legend', 'Folders'));
  const downloadRoot = textField('Download folder', document.downloadRoot ?? effective.downloadRoot, 'Where completed downloads are found.');
  const libraryRoot = textField('Library root folder', document.libraryRoot ?? effective.libraryRoot, 'Where magazine copies are written.');
  for (const [entry, title] of [[downloadRoot, 'Choose the download folder'], [libraryRoot, 'Choose the library root folder']]) addBrowse(entry.input, {api, host: entry.line.children[0], allowCreate: true, title});
  const createEmpty = check('Create Empty Magazine Folders', media.createEmptyMagazineFolders, 'Create missing magazine folders during library scan.');
  const deleteEmpty = check('Delete Empty Folders', media.deleteEmptyFolders, 'Delete empty magazine and year folders during library scan and when issue files are deleted.');
  folders.append(downloadRoot.line, libraryRoot.line, createEmpty.line, deleteEmpty.line);

  const importing = el('fieldset');
  importing.append(el('legend', 'Importing'));
  const skipImport = check('Skip Free Space Check', media.skipFreeSpaceCheckWhenImporting, 'Import without keeping the minimum free space. The file must still fit.');
  const minimum = numberField('Minimum Free Space', effective.minimumFreeSpaceMiB, 'Prevent import if it would leave less than this amount of disk space available, in MB.', {min: 0, max: 1048576});
  minimum.input.setAttribute('aria-label', 'Minimum free space (MB)');
  const extraEnabled = check('Import Extra Files', extra.enabled === true, 'Import matching extra files (nfo, jpg, etc) after importing an issue file.');
  const extraExtensions = textField('Extra file extensions', Array.isArray(extra.extensions) ? extra.extensions.join(', ') : '', "Comma separated list of extra files to import. Examples: 'nfo, jpg'.");
  const sidecars = check('Write magazine JSON and OPF sidecars', effective.metadataSidecars === true, 'Write a .magarr.json and an .opf file beside each imported issue.');
  importing.append(
    notUsed('Issue Title Required', 'issues are matched by date and number.'),
    notUsed('Skip Free Space Check When Grabbing', 'free space is checked when the file is imported.'),
    skipImport.line, minimum.line,
    notUsed('Use Hardlinks instead of Copy', 'an import is always a copy.'),
    notUsed('Import Using Script', 'Magarr copies and verifies the file itself.'),
    extraEnabled.line, extraExtensions.line,
    notUsed('User Rejected Extensions', 'only PDF, EPUB, CBZ and CBR files are imported.'),
    notUsed('Pack Upgrade', 'every file of a pack is reviewed before it is imported.'),
    sidecars.line);

  const files = el('fieldset');
  files.append(el('legend', 'File Management'));
  const unmonitor = check('Unmonitor Deleted Issues', media.autoUnmonitorPreviouslyDownloadedIssues, 'Issues deleted from disk are automatically unmonitored in Magarr.');
  const fileDate = select('Change File Date', media.fileDate, [['none', 'None'], ['localCoverDate', 'Local Cover Date'], ['utcCoverDate', 'UTC Cover Date']], 'Change file date on import/rescan.');
  const recycle = textField('Recycling Bin', media.recycleBin, 'Deleted library files go here instead of being permanently deleted. With a recycling bin, an upgrade also moves the copy it replaces here.');
  addBrowse(recycle.input, {api, host: recycle.line.children[0], allowCreate: true, title: 'Choose the recycling bin folder'});
  const cleanup = numberField('Recycling Bin Cleanup', media.recycleBinCleanupDays, 'Days before recycled files are removed for good. Set to 0 to disable automatic cleanup.', {min: 0, max: 3650});
  files.append(
    unmonitor.line,
    notUsed('Download Propers and Repacks', 'quality profiles decide upgrades.'),
    notUsed('Analyse document files', 'every file is always checked before it is imported.'),
    notUsed('Rescan Magazine Folder after Refresh', 'Refresh & Scan on the Files page scans the library.'),
    fileDate.line, recycle.line, cleanup.line);

  const save = el('button', 'Save Changes', 'primary');
  save.type = 'submit';
  const message = el('p');
  message.setAttribute('role', 'status');
  form.append(naming, folders, importing, files, save, message);
  panel.append(form);
  host.prepend(panel);

  form.onsubmit = async event => {
    event.preventDefault();
    const days = Number(cleanup.input.value), reserve = Number(minimum.input.value);
    if (!Number.isInteger(days) || days < 0 || days > 3650) { message.textContent = 'Enter the days to keep recycled files, from 0 to 3650.'; return; }
    if (!Number.isInteger(reserve) || reserve < 0 || reserve > 1048576) { message.textContent = 'Enter the minimum free space in MB, from 0 to 1048576.'; return; }
    save.disabled = true;
    message.textContent = 'Saving…';
    try {
      const extensions = extraExtensions.input.value.split(',').map(item => item.trim().replace(/^\./, '').toLowerCase()).filter(Boolean);
      const foldersChanged = downloadRoot.input.value.trim() !== (document.downloadRoot ?? effective.downloadRoot) || libraryRoot.input.value.trim() !== (document.libraryRoot ?? effective.libraryRoot);
      const next = {
        ...document,
        downloadRoot: downloadRoot.input.value.trim(),
        libraryRoot: libraryRoot.input.value.trim(),
        minimumFreeSpaceMiB: reserve,
        metadataSidecars: sidecars.input.checked,
        extraFiles: {enabled: extraEnabled.input.checked, extensions},
        // Values of options this page does not show are kept as they were saved.
        mediaManagement: {
          ...(document.mediaManagement || {}),
          createEmptyMagazineFolders: createEmpty.input.checked,
          deleteEmptyFolders: deleteEmpty.input.checked,
          skipFreeSpaceCheckWhenImporting: skipImport.input.checked,
          copyUsingHardlinks: false,
          autoUnmonitorPreviouslyDownloadedIssues: unmonitor.input.checked,
          fileDate: fileDate.input.value,
          recycleBin: recycle.input.value.trim(),
          recycleBinCleanupDays: days
        }
      };
      if (template.input.value.trim()) next.namingTemplate = template.input.value.trim();
      else delete next.namingTemplate;
      const result = await api('ui-settings', {method: 'PUT', body: JSON.stringify({kind: 'settings', document: next, expectedRevision: record.revision})});
      record.revision = result.revision;
      for (const key of Object.keys(document)) delete document[key];
      Object.assign(document, result.document);
      message.textContent = foldersChanged ? 'Saved. Restart Magarr to use the new folders.' : 'Saved.';
    } catch (error) {
      message.textContent = error.message;
    } finally {
      save.disabled = false;
    }
  };
  return panel;
}
