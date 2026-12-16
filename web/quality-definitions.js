export async function renderQualityDefinitions(host, api) {
  const el = (tag, text, className) => {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  };
  const data = await api('qualitydefinition');
  const panel = el('article', undefined, 'card');
  panel.append(el('h2', 'Quality definitions'), el('p', 'Quality names and size limits. Profile minimum and maximum still decide whether a release can be grabbed. Existing files are not changed.', 'muted'));
  const form = el('form');
  const table = el('table', undefined, 'arr-table');
  const head = el('tr');
  for (const title of ['Quality', 'Title', 'Minimum (MB)', 'Preferred (MB)', 'Maximum (MB)']) head.append(el('th', title));
  table.append(head);
  const rows = [];
  for (const item of data.items) {
    const row = el('tr');
    const title = el('input');
    title.value = item.title;
    title.required = true;
    title.maxLength = 100;
    title.setAttribute('aria-label', item.quality.name + ' title');
    const fields = {};
    row.append(el('td', item.quality.name));
    const titleCell = el('td');
    titleCell.append(title);
    row.append(titleCell);
    for (const key of ['minSize', 'preferredSize', 'maxSize']) {
      const input = el('input');
      input.type = 'number';
      input.min = '0';
      input.max = '1000';
      input.step = '0.1';
      input.value = item[key] ?? '';
      input.setAttribute('aria-label', item.quality.name + ' ' + key);
      const cell = el('td');
      cell.append(input);
      row.append(cell);
      fields[key] = input;
    }
    rows.push({item, title, fields});
    table.append(row);
  }
  const save = el('button', 'Save', 'primary');
  save.type = 'submit';
  const message = el('p');
  message.setAttribute('role', 'status');
  form.append(table, save, message);
  panel.append(form);
  host.append(panel);
  let revision = data.revision;
  form.onsubmit = async event => {
    event.preventDefault();
    save.disabled = true;
    try {
      const items = rows.map(({item, title, fields}) => ({
        ...item,
        title: title.value.trim(),
        minSize: fields.minSize.value === '' ? null : Number(fields.minSize.value),
        preferredSize: fields.preferredSize.value === '' ? null : Number(fields.preferredSize.value),
        maxSize: fields.maxSize.value === '' ? null : Number(fields.maxSize.value)
      }));
      const result = await api('qualitydefinition', {method: 'PUT', body: JSON.stringify({items, expectedRevision: revision})});
      revision = result.revision;
      message.textContent = 'Quality definitions saved. Existing files were not changed.';
    } catch (error) {
      message.textContent = error.message;
    } finally {
      save.disabled = false;
    }
  };
  return panel;
}
