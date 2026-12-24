// The folder and file window used by every path field. Like Sonarr's File Browser it walks the
// computer Magarr runs on, one folder at a time; the side list, path bar and filter are additions.
// It reads names only, except for New folder, which creates one empty folder.
const COMPUTER = 'computer://';
const svg = body => `<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
const icons = {
  folder: svg('<path d="M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2.5h8.5A1.5 1.5 0 0 1 21 9v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18z"/>'),
  drive: svg('<rect x="3" y="13" width="18" height="6" rx="1.5"/><path d="M5.5 13 7 5.5h10l1.5 7.5M17 16h.01"/>'),
  network: svg('<rect x="8" y="3" width="8" height="6" rx="1"/><path d="M12 9v4M5 13h14M5 13v3M19 13v3"/><rect x="2" y="16" width="6" height="5" rx="1"/><rect x="16" y="16" width="6" height="5" rx="1"/>'),
  file: svg('<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/>'),
  computer: svg('<rect x="3" y="4" width="18" height="12" rx="1.5"/><path d="M9 20h6M12 16v4"/>'),
  up: svg('<path d="M12 19V6M6 11l6-6 6 6"/>')
};
const el = (tag, text, className) => {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
};
const button = (text, onclick, className) => {
  const node = el('button', text, className);
  node.type = 'button';
  node.onclick = onclick;
  return node;
};
const icon = name => {
  const node = el('span', undefined, 'folder-icon');
  node.innerHTML = icons[name] || icons.folder;
  return node;
};
export const sizeText = bytes => !Number.isFinite(bytes) ? '' : bytes >= 1024 ** 4 ? (bytes / 1024 ** 4).toFixed(1) + ' TB' : bytes >= 1024 ** 3 ? (bytes / 1024 ** 3).toFixed(bytes >= 10 * 1024 ** 3 ? 0 : 1) + ' GB' : bytes >= 1024 ** 2 ? (bytes / 1024 ** 2).toFixed(1) + ' MB' : Math.max(1, Math.round(bytes / 1024)) + ' KB';

// Splits a full path into the steps shown in the path bar: a drive, a network share or / first.
export function pathSteps(value) {
  const text = String(value || '');
  const share = /^\\\\([^\\/]+)[\\/]([^\\/]+)/.exec(text), drive = /^[A-Za-z]:/.exec(text);
  const root = share ? share[0] + '\\' : drive ? drive[0] + '\\' : text.startsWith('/') ? '/' : '';
  if (!root) return [];
  const separator = root === '/' ? '/' : '\\';
  const steps = [{name: share ? share[0] : drive ? drive[0] : '/', path: root}];
  let current = root;
  for (const part of text.slice(share ? share[0].length : drive ? 2 : 1).split(/[\\/]+/).filter(Boolean)) {
    current += (current.endsWith(separator) ? '' : separator) + part;
    steps.push({name: part, path: current});
  }
  return steps;
}

// mode 'folder' returns the open folder; 'file' returns the chosen file.
// files names what the server lists besides folders: documents, programs or certificates.
export function openFolderBrowser({api, mode = 'folder', files = mode === 'file' ? 'documents' : '', current = '', title, confirmText, allowCreate = false, onSelect} = {}) {
  const pickFile = mode === 'file';
  const dialog = el('dialog', undefined, 'modal folder-browser');
  const heading = title || (pickFile ? 'Choose a file' : 'Choose a folder');
  dialog.setAttribute('aria-label', heading);
  const header = el('header', undefined, 'modal-header'), body = el('div', undefined, 'modal-body'), footer = el('footer', undefined, 'modal-footer');
  const places = el('div', undefined, 'folder-places'), main = el('div', undefined, 'folder-main');
  const steps = el('div', undefined, 'folder-steps'), tools = el('div', undefined, 'folder-tools');
  const pathInput = el('input'), filter = el('input'), list = el('ul', undefined, 'folder-list'), status = el('p', undefined, 'folder-status'), choice = el('p', undefined, 'folder-choice');
  header.append(el('h2', heading));
  places.setAttribute('role', 'navigation');
  places.setAttribute('aria-label', 'Places');
  steps.setAttribute('role', 'navigation');
  steps.setAttribute('aria-label', 'Current folder');
  pathInput.type = 'text';
  pathInput.spellcheck = false;
  pathInput.setAttribute('aria-label', 'Path');
  pathInput.placeholder = 'Type or paste a path, then press Enter';
  filter.type = 'search';
  filter.setAttribute('aria-label', 'Filter this folder');
  filter.placeholder = 'Filter this folder';
  status.setAttribute('role', 'status');
  const up = button('Up', () => page?.parent != null && load(page.parent));
  const create = button('New folder', () => { newFolder.hidden = false; newName.value = ''; newName.focus?.(); });
  const newFolder = el('form', undefined, 'folder-new'), newName = el('input'), newSave = el('button', 'Create', 'primary');
  newFolder.hidden = true;
  newName.placeholder = 'Name of the new folder';
  newName.setAttribute('aria-label', 'Name of the new folder');
  newName.maxLength = 200;
  newSave.type = 'submit';
  newFolder.append(newName, newSave, button('Cancel', () => { newFolder.hidden = true; }));
  tools.append(up, filter);
  if (allowCreate) tools.append(create);
  main.append(steps, pathInput, tools, newFolder, status, list);
  body.append(places, main);
  const ok = button(confirmText || (pickFile ? 'Use this file' : 'Use this folder'), () => choose(), 'primary');
  footer.append(choice, button('Cancel', () => dialog.close()), ok);
  dialog.append(header, body, footer);

  let page = null, selected = '', sequence = 0, wanted = '';
  const showChoice = () => {
    choice.textContent = selected || (pickFile ? 'No file chosen yet' : 'No folder chosen yet');
    choice.title = selected;
    ok.disabled = !selected;
  };
  const choose = () => {
    if (!selected) return;
    onSelect?.(selected);
    dialog.close();
  };
  const entry = (kind, name, detail, onclick, chosen = false) => {
    const line = el('li'), control = button(undefined, onclick, 'folder-entry' + (chosen ? ' selected' : ''));
    control.append(icon(kind), el('span', name, 'folder-name'));
    if (detail) control.append(el('span', detail, 'folder-detail'));
    if (chosen) control.setAttribute('aria-pressed', 'true');
    line.append(control);
    return line;
  };
  const drawList = () => {
    const query = filter.value.trim().toLowerCase(), shown = item => !query || item.name.toLowerCase().includes(query);
    const directories = (page.directories || []).filter(shown), documents = (page.files || []).filter(shown), lines = [];
    for (const item of directories) lines.push(entry(item.type === 'drive' ? (item.network ? 'network' : 'drive') : 'folder', item.name, item.type === 'drive' ? [item.network, Number.isFinite(item.free) ? sizeText(item.free) + ' free' : ''].filter(Boolean).join(' · ') : '', () => load(item.path)));
    for (const item of documents) {
      if (pickFile) lines.push(entry('file', item.name, sizeText(item.size), () => { selected = item.path; pathInput.value = item.path; showChoice(); drawList(); }, item.path === selected));
      else {
        // In a folder window files are only shown, so the user can see this is the right folder.
        const line = el('li', undefined, 'folder-entry folder-file');
        line.append(icon('file'), el('span', item.name, 'folder-name'), el('span', sizeText(item.size), 'folder-detail'));
        lines.push(line);
      }
    }
    list.replaceChildren(...lines);
    const count = (page.files || []).length;
    if (page.unavailable === 'download-root') status.textContent = 'The download folder does not exist yet. Choose another place.';
    else if (page.unavailable) status.textContent = 'Magarr could not open this folder. It may not exist, or Magarr may not have permission to read it.' + (page.service ? ' Magarr runs as a Windows service, which does not see your mapped network drives. Try the network path, for example \\\\server\\share.' : '');
    else if (query && !lines.length) status.textContent = 'Nothing here matches “' + filter.value.trim() + '”.';
    else if (!lines.length) status.textContent = files ? 'This folder has no subfolders or matching files.' : 'This folder has no subfolders.';
    else status.textContent = [count && files === 'documents' ? count + (count === 1 ? ' magazine file' : ' magazine files') + ' in this folder' : '', page.truncated ? 'Only the first part of this very large folder is listed. Type the path to go further' : ''].filter(Boolean).join('. ');
  };
  const draw = () => {
    const atComputer = page.path === COMPUTER, here = atComputer ? '' : page.current || (page.unavailable ? '' : page.path) || '';
    pathInput.value = here || (atComputer ? '' : wanted);
    if (!pickFile) selected = page.unavailable ? '' : here;
    up.disabled = page.parent == null;
    create.disabled = !here || Boolean(page.unavailable);
    newFolder.hidden = true;
    filter.value = '';
    const trail = pathSteps(here), computer = button('This PC', () => load(COMPUTER));
    steps.replaceChildren(computer, ...trail.flatMap((step, index) => {
      const control = button(step.name, () => load(step.path));
      if (index === trail.length - 1) control.setAttribute('aria-current', 'location');
      return [el('span', '›', 'folder-separator'), control];
    }));
    showChoice();
    drawList();
    list.scrollTop = 0;
  };
  const load = async (directory, keep = '') => {
    const run = ++sequence;
    wanted = directory === COMPUTER ? '' : String(directory ?? '');
    selected = keep;
    showChoice();
    status.textContent = 'Opening…';
    try {
      const data = await api('manual-browse?directory=' + encodeURIComponent(directory ?? '') + (files ? '&files=' + files : ''));
      if (run !== sequence) return;
      page = data;
      draw();
      // A path typed or saved with the file name in it opens its folder with that file chosen.
      const match = pickFile && (page.files || []).find(item => item.path.toLowerCase() === wanted.toLowerCase());
      if (match) { selected = match.path; pathInput.value = match.path; showChoice(); drawList(); }
    } catch (error) {
      if (run !== sequence) return;
      page = {path: wanted, parent: page?.parent ?? COMPUTER, directories: [], files: [], unavailable: 'selected-folder'};
      draw();
      status.textContent = error.message || 'Magarr could not open this folder.';
    }
  };

  pathInput.addEventListener('input', () => { if (!pickFile) { selected = ''; showChoice(); } });
  pathInput.addEventListener('change', () => load(pathInput.value.trim()));
  pathInput.addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); load(pathInput.value.trim()); } });
  filter.addEventListener('input', () => page && drawList());
  newFolder.onsubmit = async event => {
    event.preventDefault();
    const name = newName.value.trim();
    if (!name || !page?.current) return;
    newSave.disabled = true;
    try {
      const made = await api('manual-browse/folder', {method: 'POST', body: JSON.stringify({parent: page.current, name})});
      await load(made.path);
    } catch (error) { status.textContent = error.message; } finally { newSave.disabled = false; }
  };
  api('browse-places').then(data => {
    const known = [{name: 'This PC', path: COMPUTER, kind: 'computer'}, ...(data.items || [])];
    places.replaceChildren(...known.map(item => {
      const control = button(undefined, () => load(item.path), 'folder-place');
      control.append(icon(item.kind || 'folder'), el('span', item.name));
      control.title = item.path === COMPUTER ? 'All drives' : item.path;
      return control;
    }));
  }).catch(() => { places.replaceChildren(button('This PC', () => load(COMPUTER), 'folder-place')); });

  document.body.append(dialog);
  // Going back or to another page closes the window with the page it belongs to.
  const leave = () => dialog.close();
  globalThis.addEventListener?.('hashchange', leave);
  dialog.onclose = () => { sequence++; globalThis.removeEventListener?.('hashchange', leave); dialog.remove(); };
  dialog.showModal();
  showChoice();
  load(typeof current === 'string' ? current.trim() : '');
  return dialog;
}

// Adds a Browse button beside a path field. host is the field's label, or any row that holds the input.
export function addBrowse(input, {api, host, label = '', onChoose, ...options}) {
  const browse = button('Browse…', () => openFolderBrowser({api, current: input.value, ...options, onSelect: path => {
    input.value = path;
    if (input.dispatchEvent && typeof Event === 'function') {
      input.dispatchEvent(new Event('input', {bubbles: true}));
      input.dispatchEvent(new Event('change', {bubbles: true}));
    }
    onChoose?.(path);
    input.focus?.();
  }}), 'browse-button');
  if (label) { browse.setAttribute('aria-label', 'Browse for ' + label); input.setAttribute('aria-label', label); }
  if (host) { host.className = ((host.className || '') + ' has-browse').trim(); host.append(browse); }
  return browse;
}
