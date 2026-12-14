// Library Import file browser. Words match Sonarr's File Browser.
// "..." goes to the parent folder. On Windows a drive root goes up to every drive,
// including a mounted RClone folder. Ok returns that folder for the import scan.
// This dialog only reads directory names. It has no delete, move, or import action.
const COMPUTER = 'computer://';

export function openFolderBrowser({api, includeFiles = false, current = '', onSelect} = {}) {
  const dialog = document.createElement('dialog');
  dialog.className = 'bulk-editor';
  const heading = document.createElement('h2');
  heading.textContent = 'File Browser';
  const pathInput = document.createElement('input');
  pathInput.type = 'text';
  pathInput.setAttribute('aria-label', 'Path');
  pathInput.placeholder = 'Start typing or select a path below';
  const pathLine = document.createElement('p');
  const status = document.createElement('p');
  status.setAttribute('role', 'status');
  const table = document.createElement('table');
  table.className = 'arr-table';
  const actions = document.createElement('div');
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.textContent = 'Cancel';
  cancel.onclick = () => dialog.close();
  const ok = document.createElement('button');
  ok.type = 'button';
  ok.textContent = 'Ok';
  ok.onclick = () => {
    const chosen = pathDirty ? pathInput.value.trim() : selected;
    onSelect?.(chosen === COMPUTER ? '' : chosen);
    dialog.close();
  };
  actions.append(cancel, ok);
  dialog.append(heading, pathInput, pathLine, status, table, actions);

  const initial = typeof current === 'string' ? current : '';
  let selected = initial;
  let listed = folderOf(initial);
  let pathDirty = false;

  const row = (type, name, onclick) => {
    const line = document.createElement('tr');
    const kind = document.createElement('td');
    const label = document.createElement('td');
    const button = document.createElement('button');
    kind.textContent = type;
    button.type = 'button';
    button.textContent = name;
    button.onclick = onclick;
    label.append(button);
    line.append(kind, label);
    return line;
  };

  const draw = data => {
    const atComputer = data.path === COMPUTER;
    if (atComputer) selected = COMPUTER;
    pathInput.value = atComputer ? '' : (data.current || data.path || '');
    pathDirty = false;
    pathLine.textContent = atComputer ? 'My Computer' : (selected ? selected : 'Download folder');
    table.replaceChildren();
    const header = document.createElement('tr');
    for (const title of ['Type', 'Name']) {
      const cell = document.createElement('th');
      cell.textContent = title;
      header.append(cell);
    }
    table.append(header);
    if (data.unavailable === 'download-root') status.textContent = 'The configured download folder does not exist yet.';
    else if (data.unavailable === 'selected-folder') status.textContent = 'That folder could not be read.';
    else status.textContent = data.truncated ? 'Showing the first 400 entries.' : '';
    if (data.parent != null) table.append(row('Parent', '...', () => load(data.parent)));
    for (const directory of data.directories || []) {
      table.append(row(directory.type === 'drive' ? 'Drive' : 'Folder', directory.name, () => load(directory.path)));
    }
    for (const file of data.files || []) {
      table.append(row('File', file.name, () => {
        selected = file.path;
        pathLine.textContent = selected;
        pathInput.value = selected;
        pathDirty = false;
      }));
    }
    if (!(data.directories || []).length && !(data.files || []).length && data.unavailable !== 'download-root') {
      const extra = 'No subfolders here.';
      status.textContent = status.textContent ? `${status.textContent} ${extra}` : extra;
    }
  };

  const load = async (directory, keepSelection = false) => {
    if (!dialog.open) return;
    listed = directory;
    if (directory === COMPUTER) selected = COMPUTER;
    else if (!keepSelection) selected = directory;
    status.textContent = 'Reading folder…';
    try {
      const data = await api(`manual-browse?directory=${encodeURIComponent(directory ?? '')}${includeFiles ? '&files=1' : ''}`);
      if (!dialog.open) return;
      listed = typeof data.path === 'string' ? data.path : directory;
      if (!keepSelection) selected = data.path === COMPUTER ? COMPUTER : (data.current || data.path || '');
      draw(data);
    } catch (error) {
      if (!dialog.open) return;
      table.replaceChildren();
      status.textContent = error.message || 'The folder could not be read.';
    }
  };

  pathInput.addEventListener('input', () => { pathDirty = true; });
  pathInput.addEventListener('change', () => load(pathInput.value));
  pathInput.addEventListener('keydown', event => {
    if (event.key === 'Enter') {
      event.preventDefault();
      load(pathInput.value);
    }
  });

  document.body.append(dialog);
  dialog.showModal();
  dialog.onclose = () => dialog.remove();
  load(listed, Boolean(initial) && initial !== listed);
  return dialog;
}

function folderOf(value) {
  const normalized = String(value || '').replace(/\\/g, '/');
  if (/\.(pdf|epub|cbz|cbr)$/i.test(normalized)) {
    const slash = normalized.lastIndexOf('/');
    return slash < 0 ? '' : normalized.slice(0, slash);
  }
  return value;
}
