// Settings → Media Management, from Radarr MediaManagement.tsx and Naming.tsx.
// Episode/series/season words are issue/magazine/year. Imports stay copies.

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

export async function renderMediaManagement(host, api) {
  const data = await api('ui-settings');
  const record = data.settings;
  const document = structuredClone(record.document);
  const effective = data.effective;
  const media = {...{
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
  }, ...(effective.mediaManagement || {})};
  const watch = effective.libraryWatch || {watchLibrary: false, rescan: 'afterManual'};
  const extra = effective.extraFiles || {enabled: false, extensions: []};
  const panel = el('article', undefined, 'card');
  panel.append(el('h2', 'Media Management'), el('p', 'Naming, folders, importing and file management for magazine copies. Original files and torrents are not deleted, moved, or hardlinked.', 'muted'));
  const form = el('form');
  form.id = 'mediaManagementSettings';

  const naming = el('fieldset');
  naming.append(el('legend', 'Issue naming'));
  const template = textField('Standard issue format', document.namingTemplate ?? effective.namingTemplate ?? '', 'Tokens: {Publication}, {Edition}, {Year}, {Issue}, {Number}. A stable suffix and the file extension are added. Blank uses the built-in format.');
  const previewIssue = el('select');
  previewIssue.setAttribute('aria-label', 'Issue to preview');
  const previewButton = el('button', 'Preview path');
  previewButton.type = 'button';
  previewButton.disabled = true;
  const previewResult = el('p');
  previewResult.setAttribute('role', 'status');
  naming.append(template.line, row('Issue to preview', previewIssue), previewButton, previewResult);
  api('issues').then(({items}) => {
    for (const item of items) {
      const option = el('option', item.id + ' · ' + (item.document.coverLabel || item.document.number || 'Undated'));
      option.value = item.id;
      previewIssue.append(option);
    }
    previewButton.disabled = !items.length;
  }).catch(error => { previewResult.textContent = error.message; });
  previewButton.onclick = async () => {
    previewButton.disabled = true;
    try {
      const input = {issueId: previewIssue.value};
      if (template.input.value.trim()) input.template = template.input.value.trim();
      const preview = await api('naming-preview', {method: 'POST', body: JSON.stringify(input)});
      previewResult.replaceChildren(el('code', preview.path), el('p', preview.scope, 'muted'));
    } catch (error) {
      previewResult.textContent = error.message + ' Check the template tokens and path length.';
    } finally {
      previewButton.disabled = !previewIssue.value;
    }
  };

  const folders = el('fieldset');
  folders.append(el('legend', 'Folders'));
  const downloadRoot = textField('Download folder', document.downloadRoot ?? effective.downloadRoot, 'Completed downloads stay here until a verified copy is made.');
  const libraryRoot = textField('Library root folder', document.libraryRoot ?? effective.libraryRoot, 'Magazine copies are written under this folder.');
  const createEmpty = check('Create empty magazine folders', media.createEmptyMagazineFolders, 'Create a magazine folder when the magazine is added.');
  const deleteEmpty = check('Delete empty folders', media.deleteEmptyFolders, 'Shown as in Radarr. Magarr does not delete empty folders or original files.');
  folders.append(downloadRoot.line, libraryRoot.line, createEmpty.line, deleteEmpty.line);

  const importing = el('fieldset');
  importing.append(el('legend', 'Importing'));
  const titleRequired = select('Issue title required', media.issueTitleRequired, [['always', 'Always'], ['bulkPacks', 'Only for bulk pack releases'], ['never', 'Never']], 'Reject releases that do not include an issue title.');
  const skipGrab = check('Skip free space check when grabbing', media.skipFreeSpaceCheckWhenGrabbing, 'Grabbing does not require the free-space reserve. The later copy still has to fit.');
  const skipImport = check('Skip free space check when importing', media.skipFreeSpaceCheckWhenImporting, 'Importing still checks that the verified copy fits, without the extra reserve.');
  const minimum = numberField('Minimum free space', effective.minimumFreeSpaceMiB, 'Copies pause when the destination cannot keep this reserve. Existing files stay in place.', {min: 0, max: 1048576});
  minimum.input.setAttribute('aria-label', 'Minimum free space (MB)');
  const hardlinks = check('Use hardlinks instead of copy', media.copyUsingHardlinks, 'Shown as in Radarr. Magarr always writes a separate verified copy.');
  const script = check('Import using script', media.useScriptImport, 'A custom import script path. Magarr still verifies a separate copy and does not run a script that would move the original.');
  const scriptPath = textField('Import script path', media.scriptImportPath, '');
  const extraEnabled = check('Import extra files', extra.enabled === true, 'Copy approved sidecars next to the magazine. Sources are not moved.');
  const extraExtensions = textField('Extra file extensions', Array.isArray(extra.extensions) ? extra.extensions.join(', ') : '', 'Comma-separated suffixes without dots, such as nfo, jpg. Document types cannot be sidecars.');
  const rejected = textField('User rejected extensions', media.userRejectedExtensions, 'Comma-separated suffixes. Archive and magazine extensions (pdf, epub, cbz, cbr) are not allowed.');
  const packUpgrade = select('Pack upgrade', media.packUpgrade, [['all', 'All files'], ['threshold', 'Threshold'], ['any', 'Any file']], 'How many files in a pack must be wanted before an upgrade is allowed.');
  const threshold = numberField('Pack upgrade threshold', media.packUpgradeThreshold, 'Percent of the pack that must be wanted when the threshold policy is selected.', {min: 0, max: 100, step: 0.01});
  const sidecars = check('Write magazine JSON and OPF sidecars', effective.metadataSidecars === true, 'Sidecars describe the copy. They do not replace the original download.');
  importing.append(titleRequired.line, skipGrab.line, skipImport.line, minimum.line, hardlinks.line, script.line, scriptPath.line, extraEnabled.line, extraExtensions.line, rejected.line, packUpgrade.line, threshold.line, sidecars.line);

  const files = el('fieldset');
  files.append(el('legend', 'File management'));
  const unmonitor = check('Unmonitor deleted issues', media.autoUnmonitorPreviouslyDownloadedIssues, 'When a library copy disappears, stop monitoring that issue. Original downloads are left alone.');
  const propers = select('Download propers and repacks', media.downloadPropersAndRepacks, [['preferAndUpgrade', 'Prefer and upgrade'], ['doNotUpgrade', 'Do not upgrade automatically'], ['doNotPrefer', 'Do not prefer']], 'Proper and repack preference for later grabs. Existing torrents keep seeding.');
  const analyse = check('Analyse document files', media.enableDocumentInfo, 'Read PDF, EPUB and CBZ details while importing. The source file is not modified.');
  const rescan = select('Rescan magazine folder after refresh', watch.rescan || 'afterManual', [['always', 'Always'], ['afterManual', 'After manual refresh'], ['never', 'Never']], 'A rescan lists copies. It does not delete, move, or rename files.');
  const watchLibrary = check('Watch library for new files', watch.watchLibrary === true, 'Watching never deletes, moves, or renames existing files.');
  const fileDate = select('Change file date', media.fileDate, [['none', 'None'], ['localCoverDate', 'Local cover date'], ['utcCoverDate', 'UTC cover date']], 'Compared with the cover date. The file is not renamed or replaced.');
  const recycle = textField('Recycling bin', media.recycleBin, 'Shown as in Radarr. Magarr does not move copies or originals into a recycling bin.');
  const cleanup = numberField('Recycling bin cleanup', media.recycleBinCleanupDays, 'Stored with the form. Magarr does not delete files from a recycling bin.', {min: 0, max: 3650});
  files.append(unmonitor.line, propers.line, analyse.line, rescan.line, watchLibrary.line, fileDate.line, recycle.line, cleanup.line);

  const save = el('button', 'Save changes', 'primary');
  save.type = 'submit';
  const message = el('p');
  message.setAttribute('role', 'status');
  form.append(naming, folders, importing, files, save, message);
  panel.append(form);
  host.prepend(panel);

  form.onsubmit = async event => {
    event.preventDefault();
    save.disabled = true;
    try {
      const extensions = extraExtensions.input.value.split(',').map(item => item.trim().replace(/^\./, '').toLowerCase()).filter(Boolean);
      const next = {
        ...document,
        downloadRoot: downloadRoot.input.value.trim(),
        libraryRoot: libraryRoot.input.value.trim(),
        minimumFreeSpaceMiB: Number(minimum.input.value),
        metadataSidecars: sidecars.input.checked,
        libraryWatch: {watchLibrary: watchLibrary.input.checked, rescan: rescan.input.value},
        extraFiles: {enabled: extraEnabled.input.checked, extensions},
        mediaManagement: {
          createEmptyMagazineFolders: createEmpty.input.checked,
          deleteEmptyFolders: deleteEmpty.input.checked,
          issueTitleRequired: titleRequired.input.value,
          skipFreeSpaceCheckWhenGrabbing: skipGrab.input.checked,
          skipFreeSpaceCheckWhenImporting: skipImport.input.checked,
          copyUsingHardlinks: hardlinks.input.checked,
          useScriptImport: script.input.checked,
          scriptImportPath: scriptPath.input.value.trim(),
          userRejectedExtensions: rejected.input.value.trim(),
          packUpgrade: packUpgrade.input.value,
          packUpgradeThreshold: Number(threshold.input.value),
          autoUnmonitorPreviouslyDownloadedIssues: unmonitor.input.checked,
          downloadPropersAndRepacks: propers.input.value,
          enableDocumentInfo: analyse.input.checked,
          fileDate: fileDate.input.value,
          recycleBin: recycle.input.value.trim(),
          recycleBinCleanupDays: Number(cleanup.input.value)
        }
      };
      if (template.input.value.trim()) next.namingTemplate = template.input.value.trim();
      else delete next.namingTemplate;
      const result = await api('ui-settings', {method: 'PUT', body: JSON.stringify({kind: 'settings', document: next, expectedRevision: record.revision})});
      record.revision = result.revision;
      Object.assign(document, result.document);
      message.textContent = 'Media management saved. Restart Magarr to apply the free-space reserve. No original file or torrent was changed.';
    } catch (error) {
      message.textContent = error.message;
    } finally {
      save.disabled = false;
    }
  };
  return panel;
}
