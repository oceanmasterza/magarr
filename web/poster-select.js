// Poster multi-select for the magazine grid. Tile clicks stay with the page;
// this module only owns the select control, the selection bar, and rebinding.
export function bindPosterSelect(grid, {onEdit, onDelete, document} = {}) {
  const doc = document ?? globalThis.document;
  const chosen = new Set();
  let anchorTile = null;
  let anchorId = null;

  const bar = doc.createElement('div');
  bar.classList.add('poster-select-bar');
  const count = doc.createElement('span');
  const edit = doc.createElement('button');
  edit.type = 'button';
  edit.textContent = 'Edit';
  const clearButton = doc.createElement('button');
  clearButton.type = 'button';
  clearButton.textContent = 'Unselect All';
  clearButton.addEventListener('click', clear);
  const remove = doc.createElement('button');
  remove.type = 'button';
  remove.textContent = 'Delete';
  remove.classList.add('danger');
  remove.addEventListener('click', () => {
    if (typeof onDelete === 'function') onDelete(selectedIds());
  });
  const all = doc.createElement('button');
  all.type = 'button';
  all.textContent = 'Select All';
  all.addEventListener('click', () => {
    for (const tile of tiles()) paint(tile, true);
    updateBar();
  });
  count.setAttribute('aria-live', 'polite');
  bar.append(count, edit);
  if (typeof onDelete === 'function') bar.append(remove);
  bar.append(all, clearButton);
  bar.hidden = true;

  const tiles = () => [...grid.querySelectorAll('.publication-tile')];
  const publicationId = tile => {
    const value = tile.dataset?.publicationId;
    return value == null || value === '' ? '' : String(value);
  };
  const titleOf = tile => tile.dataset.title ?? tile.querySelector(':scope>strong')?.textContent ?? '';
  const selectButton = tile => tile.querySelector(':scope>button.poster-select');

  function ensureSelect(tile) {
    let button = selectButton(tile);
    if (!button) {
      button = doc.createElement('button');
      button.type = 'button';
      button.classList.add('poster-select');
      button.setAttribute('aria-pressed', 'false');
      button.addEventListener('click', event => onSelect(event, tile));
      tile.prepend(button);
    }
    button.setAttribute('aria-label', 'Select ' + titleOf(tile));
    return button;
  }

  function applyVisual(tile, on) {
    const button = ensureSelect(tile);
    button.setAttribute('aria-pressed', on ? 'true' : 'false');
    button.classList.toggle('is-selected', on);
    return button;
  }

  function paint(tile, on) {
    applyVisual(tile, on);
    const id = publicationId(tile);
    if (!id) return;
    if (on) chosen.add(id);
    else chosen.delete(id);
  }

  function selectedIds() {
    const ids = [];
    for (const tile of tiles()) {
      const button = selectButton(tile);
      if (!button || button.getAttribute('aria-pressed') !== 'true') continue;
      const id = publicationId(tile);
      if (id) ids.push(id);
    }
    return ids;
  }

  function updateBar() {
    const ids = selectedIds();
    count.textContent = ids.length + (ids.length === 1 ? ' magazine selected' : ' magazines selected');
    edit.disabled = remove.disabled = ids.length === 0;
    bar.hidden = ids.length === 0 && !grid.dataset?.selecting;
  }

  function currentAnchor() {
    const list = tiles();
    if (anchorTile && list.includes(anchorTile)) return anchorTile;
    if (!anchorId) return null;
    return list.find(tile => publicationId(tile) === anchorId) ?? null;
  }

  function onSelect(event, tile) {
    event.stopPropagation();
    const list = tiles();
    const anchor = currentAnchor();
    if (event.shiftKey && anchor && list.includes(tile)) {
      const start = list.indexOf(anchor);
      const end = list.indexOf(tile);
      const from = Math.min(start, end);
      const to = Math.max(start, end);
      for (let index = from; index <= to; index += 1) paint(list[index], true);
    } else {
      const button = ensureSelect(tile);
      paint(tile, button.getAttribute('aria-pressed') !== 'true');
    }
    anchorTile = tile;
    anchorId = publicationId(tile) || null;
    updateBar();
  }

  function clear() {
    chosen.clear();
    anchorTile = null;
    anchorId = null;
    for (const tile of tiles()) if (selectButton(tile)) applyVisual(tile, false);
    updateBar();
  }

  function refresh() {
    const list = tiles();
    const alive = new Set(list.map(publicationId).filter(Boolean));
    for (const id of [...chosen]) if (!alive.has(id)) chosen.delete(id);
    if (anchorId && !alive.has(anchorId)) anchorId = null;
    if (!list.includes(anchorTile)) anchorTile = null;
    for (const tile of list) applyVisual(tile, Boolean(publicationId(tile) && chosen.has(publicationId(tile))));
    updateBar();
  }

  grid.addEventListener('keydown', event => {
    if (event.key === 'Escape') clear();
  });
  edit.addEventListener('click', () => {
    if (typeof onEdit === 'function') onEdit(selectedIds());
  });
  refresh();
  return {bar, selectedIds, refresh, clear};
}
