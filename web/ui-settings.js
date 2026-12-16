export function applyUiTheme(theme = localStorage.getItem('magarr-theme') || 'Dark') {
  const normalized = String(theme).toLowerCase();
  const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  const light = normalized === 'light' || (normalized === 'auto' && !prefersDark);
  document.body.classList.toggle('light', light);
  document.body.dataset.headerColor = localStorage.getItem('magarr-header-color') || 'fullColor';
}

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function selectRow(label, key, options, fallback) {
  const wrap = el('div', undefined, 'form-row');
  const caption = el('label', label);
  const input = el('select');
  input.setAttribute('aria-label', label);
  const current = localStorage.getItem(key) || fallback;
  for (const [value, text] of options) {
    const option = el('option', text);
    option.value = value;
    option.selected = value === current;
    input.append(option);
  }
  input.value = current;
  caption.append(input);
  wrap.append(caption);
  return {wrap, input, key};
}

export function renderUiSettings(host) {
  const form = el('form');
  form.id = 'uiSettings';
  const calendar = el('fieldset');
  calendar.append(el('legend', 'Calendar'));
  const week = selectRow('First day of week', 'magarr-week-start', [['0', 'Sunday'], ['1', 'Monday'], ['6', 'Saturday']], '1');
  const columns = selectRow('Week column header', 'magarr-calendar-column-header', [['weekday', 'Weekday'], ['weekday-mdy', 'Weekday MM/DD'], ['weekday-dmy', 'Weekday DD/MM']], 'weekday');
  calendar.append(week.wrap, columns.wrap);
  const dates = el('fieldset');
  dates.append(el('legend', 'Dates'));
  const shortDate = selectRow('Short date format', 'magarr-date-format', [['locale', 'Browser locale'], ['iso', 'YYYY-MM-DD'], ['mdy', 'MM/DD/YYYY'], ['dmy', 'DD/MM/YYYY']], 'locale');
  const longDate = selectRow('Long date format', 'magarr-long-date-format', [['locale', 'Browser locale'], ['mdy', 'Month day year'], ['dmy', 'Day month year']], 'locale');
  const time = selectRow('Time format', 'magarr-time-format', [['locale', 'Browser locale'], ['12', '12-hour'], ['24', '24-hour']], 'locale');
  const relative = selectRow('Show relative dates', 'magarr-relative-dates', [['false', 'Exact date and time'], ['true', 'Relative']], 'false');
  dates.append(shortDate.wrap, longDate.wrap, time.wrap, relative.wrap);
  const style = el('fieldset');
  style.append(el('legend', 'Style'));
  const theme = selectRow('Theme', 'magarr-theme', [['auto', 'Auto'], ['Dark', 'Dark'], ['Light', 'Light']], 'Dark');
  const header = selectRow('Header color', 'magarr-header-color', [['fullColor', 'Full color'], ['gradient', 'Gradient']], 'fullColor');
  const color = selectRow('Enable color impaired mode', 'magarr-accessible-colors', [['false', 'Standard'], ['true', 'Blue / orange with status symbols']], 'false');
  const density = selectRow('Table density', 'magarr-density', [['Compact', 'Compact'], ['Comfortable', 'Comfortable']], 'Compact');
  const rows = selectRow('Default page size', 'magarr-page-size', [['25', '25'], ['50', '50'], ['100', '100']], '25');
  style.append(theme.wrap, header.wrap, color.wrap, density.wrap, rows.wrap);
  const save = el('button', 'Save', 'primary');
  save.type = 'submit';
  const message = el('p');
  message.setAttribute('role', 'status');
  form.append(calendar, dates, style, save, message);
  const panel = el('article', undefined, 'card');
  panel.append(el('h2', 'UI'), el('p', 'Calendar, dates and style for this browser. These choices do not change magazine files.', 'muted'), form);
  host.append(panel);
  const fields = [week, columns, shortDate, longDate, time, relative, theme, header, color, density, rows];
  form.onsubmit = event => {
    event.preventDefault();
    for (const field of fields) localStorage.setItem(field.key, field.input.value);
    applyUiTheme(theme.input.value);
    document.body.classList.toggle('accessible-colors', color.input.value === 'true');
    document.body.classList.toggle('comfortable', density.input.value === 'Comfortable');
    message.textContent = 'UI settings saved in this browser.';
  };
}
