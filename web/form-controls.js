// Small shared controls: a date chosen by parts, a language list, and Magarr's own confirmation window.
const make = (tag, text, className) => {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
};
const el = make;
const option = (select, value, text, create = make) => { const node = create('option', text); node.value = value; select.append(node); };
// Runs changed() whenever code sets a property of a control, so what the user sees stays in step.
const watch = (node, key, changed) => {
  let own = node[key], place = Object.getPrototypeOf(node), found;
  while (place && !(found = Object.getOwnPropertyDescriptor(place, key))) place = Object.getPrototypeOf(place);
  Object.defineProperty(node, key, {configurable: true, get: () => found?.get ? found.get.call(node) : own, set: value => { if (found?.set) found.set.call(node, value); else own = value; changed(); }});
};
const two = value => String(value).padStart(2, '0');
const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

// Many magazines only print a year or a month, so a normal date box does not fit. The hidden input
// keeps the plain YYYY, YYYY-MM or YYYY-MM-DD value the rest of the form already reads and writes.
export function coverDateControl(input, {label = 'Cover date', now = new Date(), el = make} = {}) {
  const wrap = el('div'), year = el('input'), month = el('select'), day = el('select');
  let writing = false;
  wrap.className = 'date-parts';
  year.type = 'number'; year.min = '1600'; year.max = String(now.getFullYear() + 2); year.step = '1'; year.placeholder = 'Year';
  year.setAttribute('aria-label', label + ': year');
  month.setAttribute('aria-label', label + ': month');
  day.setAttribute('aria-label', label + ': day');
  option(month, '', 'Month not known', el);
  months.forEach((name, index) => option(month, two(index + 1), name, el));
  const days = keep => {
    const count = /^\d{4}$/.test(year.value) && month.value ? new Date(Date.UTC(Number(year.value), Number(month.value), 0)).getUTCDate() : 31;
    day.replaceChildren();
    option(day, '', 'Day not known', el);
    for (let index = 1; index <= count; index++) option(day, two(index), String(index), el);
    day.value = keep && Number(keep) <= count ? keep : '';
  };
  const enable = () => { month.disabled = input.disabled || !year.value; day.disabled = input.disabled || !month.value || !year.value; year.disabled = Boolean(input.disabled); };
  const read = () => {
    const [y = '', m = '', d = ''] = String(input.value || '').split('-');
    year.value = y; month.value = m; days(d); enable();
  };
  const write = () => {
    if (!year.value) month.value = '';
    days(month.value ? day.value : '');
    enable();
    writing = true;
    input.value = [year.value, month.value, day.value].filter(Boolean).join('-');
    writing = false;
    input.dispatchEvent(new Event('input', {bubbles: true}));
  };
  year.oninput = month.onchange = day.onchange = write;
  input.type = 'hidden';
  wrap.append(year, month, day);
  watch(input, 'value', () => { if (!writing) read(); });
  watch(input, 'disabled', enable);
  read();
  return wrap;
}

const languageCodes = ['en', 'af', 'ar', 'bg', 'ca', 'cs', 'cy', 'da', 'de', 'el', 'es', 'et', 'eu', 'fa', 'fi', 'fr', 'ga', 'gl', 'he', 'hi', 'hr', 'hu', 'id', 'is', 'it', 'ja', 'ko', 'lt', 'lv', 'ms', 'nb', 'nl', 'no', 'pl', 'pt', 'ro', 'ru', 'sk', 'sl', 'sr', 'sv', 'th', 'tr', 'uk', 'ur', 'vi', 'xh', 'zh', 'zu'];
const languageName = code => {
  if (code === 'und') return 'Not known';
  try { return new Intl.DisplayNames(['en'], {type: 'language'}).of(code) || code; } catch { return code; }
};
export function languageSelect(value = 'en', el = make) {
  const select = el('select'), codes = [...languageCodes];
  if (value && value !== 'und' && !codes.includes(value)) codes.push(value);
  const [first, ...rest] = codes, named = rest.map(code => [code, languageName(code)]).sort((a, b) => a[1].localeCompare(b[1]));
  for (const [code, name] of [['und', languageName('und')], [first, languageName(first)], ...named]) option(select, code, name, el);
  select.value = value || 'und';
  return select;
}
// Setting a code the list does not have yet must not blank the field.
export function setLanguage(select, value, el = make) {
  // Title sources write the name, such as English; the list holds codes.
  const named = [...select.children].find(node => node.textContent && node.textContent.toLowerCase() === String(value || '').toLowerCase());
  const code = named?.value || value || 'und';
  if (![...select.children].some(node => node.value === code)) option(select, code, languageName(code), el);
  select.value = code;
}

// Resolves true only for the confirming button. Escape and Cancel both mean no.
export function confirmAction({title, message, confirmText = 'Delete'}) {
  return new Promise(resolve => {
    const dialog = el('dialog', undefined, 'modal confirm-dialog'), header = el('header', undefined, 'modal-header'), body = el('div', undefined, 'modal-body'), footer = el('footer', undefined, 'modal-footer');
    const cancel = el('button', 'Cancel'), yes = el('button', confirmText, 'danger');
    let answer = false;
    cancel.type = yes.type = 'button';
    cancel.onclick = () => dialog.close();
    yes.onclick = () => { answer = true; dialog.close(); };
    dialog.onclose = () => { dialog.remove(); resolve(answer); };
    header.append(el('h2', title)); body.append(el('p', message)); footer.append(cancel, yes);
    dialog.append(header, body, footer);
    document.body.append(dialog);
    dialog.showModal();
    cancel.focus?.();
  });
}
