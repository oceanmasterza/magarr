export async function renderCustomFormats(host, api) {
  const el = (tag, text, className) => {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  };
  const data = await api('custom-formats/library');
  let revision = data.revision;
  let items = data.items.map(item => structuredClone(item));
  const heading = el('h2', 'Custom formats');
  const note = el('p', 'Named rules add or subtract preference points. Profile scores stay on the quality profile. Rules never change files or torrents.', 'muted');
  const grid = el('div', undefined, 'grid');
  const message = el('p');
  message.setAttribute('role', 'status');

  const persist = async next => {
    const result = await api('custom-formats/library', {method: 'PUT', body: JSON.stringify({items: next, expectedRevision: revision})});
    revision = result.revision;
    items = result.items.map(item => structuredClone(item));
    draw();
    message.textContent = 'Custom formats saved.';
  };

  const open = record => {
    const dialog = el('dialog', undefined, 'bulk-editor');
    const form = el('form');
    const name = el('input');
    name.value = record?.name || '';
    name.required = true;
    name.maxLength = 100;
    name.setAttribute('aria-label', 'Name');
    const mode = el('select');
    mode.setAttribute('aria-label', 'Match');
    for (const [value, label] of [['all', 'All conditions'], ['any', 'Any condition']]) {
      const option = el('option', label);
      option.value = value;
      option.selected = value === (record?.mode || 'all');
      mode.append(option);
    }
    const conditions = el('div');
    const rows = [];
    const addCondition = (condition = {type: 'title', value: '', negate: false}) => {
      const row = el('div');
      const type = el('select');
      type.setAttribute('aria-label', 'Condition');
      for (const [value, label] of [['title', 'Release title contains'], ['format', 'Document format'], ['minSize', 'Minimum size (MB)'], ['maxSize', 'Maximum size (MB)']]) {
        const option = el('option', label);
        option.value = value;
        option.selected = value === condition.type;
        type.append(option);
      }
      const value = el('input');
      value.required = true;
      value.setAttribute('aria-label', 'Value');
      value.value = ['minSize', 'maxSize'].includes(condition.type) && condition.value !== '' ? String(Number(condition.value) / 1048576) : (condition.value ?? '');
      const negate = el('input');
      negate.type = 'checkbox';
      negate.checked = condition.negate === true;
      const negateLabel = el('label', ' Negate');
      negateLabel.prepend(negate);
      const remove = el('button', 'Remove condition');
      remove.type = 'button';
      const entry = {row, type, value, negate};
      rows.push(entry);
      remove.onclick = () => {
        rows.splice(rows.indexOf(entry), 1);
        row.remove();
      };
      row.append(type, value, negateLabel, remove);
      conditions.append(row);
    };
    for (const condition of record?.conditions || [{type: 'title', value: '', negate: false}]) addCondition(condition);
    const add = el('button', 'Add condition');
    add.type = 'button';
    add.onclick = () => addCondition();
    const save = el('button', 'Save', 'primary');
    save.type = 'submit';
    const cancel = el('button', 'Cancel');
    cancel.type = 'button';
    cancel.onclick = () => dialog.close();
    const error = el('p');
    error.setAttribute('role', 'status');
    const nameLabel = el('label', 'Name');
    nameLabel.append(name);
    const modeLabel = el('label', 'Match');
    modeLabel.append(mode);
    form.append(nameLabel, modeLabel, conditions, add, save, cancel, error);
    dialog.append(el('h2', record ? 'Edit custom format' : 'Add custom format'), form);
    dialog.onclose = () => dialog.remove();
    document.body.append(dialog);
    dialog.showModal();
    form.onsubmit = async event => {
      event.preventDefault();
      save.disabled = true;
      try {
        const format = {
          id: record?.id || ('fmt-' + crypto.randomUUID().replaceAll('-', '').toLowerCase().slice(0, 12)),
          name: name.value.trim(),
          mode: mode.value,
          conditions: rows.map(row => ({
            type: row.type.value,
            value: ['minSize', 'maxSize'].includes(row.type.value) ? Math.round(Number(row.value.value) * 1048576) : row.value.value.trim(),
            negate: row.negate.checked
          }))
        };
        const next = record ? items.map(item => item.id === record.id ? format : item) : [...items, format];
        await persist(next);
        dialog.close();
      } catch (failure) {
        error.textContent = failure.message;
        save.disabled = false;
      }
    };
  };

  const draw = () => {
    grid.replaceChildren();
    for (const item of items) {
      const card = el('article', undefined, 'card');
      const edit = el('button', item.name);
      edit.type = 'button';
      edit.setAttribute('aria-label', 'Edit custom format ' + item.name);
      edit.onclick = () => open(item);
      const remove = el('button', 'Delete');
      remove.type = 'button';
      remove.onclick = async () => {
        remove.disabled = true;
        try { await persist(items.filter(candidate => candidate.id !== item.id)); }
        catch (failure) { message.textContent = failure.message; remove.disabled = false; }
      };
      card.append(edit, el('p', item.conditions.length + ' condition' + (item.conditions.length === 1 ? '' : 's') + ' · ' + (item.mode === 'all' ? 'All' : 'Any')), remove);
      grid.append(card);
    }
  };
  const add = el('button', 'Add custom format', 'primary');
  add.type = 'button';
  add.onclick = () => open(null);
  draw();
  host.append(heading, note, grid, add, message);
}
