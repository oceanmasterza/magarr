import {resultCard} from './magazine-add.js';

// How many magazine titles are listed before "Show all".
const titleRows = 8;

export function renderSourceSearch(root, {api, query: initial = '', onDownload = () => {}, onIrcDownload = () => {}, onMagazine = () => {}}) {
 const el = (tag, text) => {const node = document.createElement(tag); if (text !== undefined) node.textContent = text; return node;};
 const panel = el('section'), query = el('input'), find = el('button', 'Search all sources'), status = el('p'), titles = el('div'), results = el('div');
 panel.className = 'card'; query.type = 'search'; query.value = initial; query.maxLength = 100; query.setAttribute('aria-label', 'Search all magazine sources');
 status.setAttribute('role', 'status');
 const searchRow = el('div'); searchRow.className = 'input-row'; query.placeholder = 'Magazine or issue name'; find.className = 'primary'; searchRow.append(query, find);
 titles.className = 'discover-titles';
 panel.append(el('h2', 'Search all magazine sources'), searchRow, status, titles, results); root.append(panel);
 const action = (label, run) => {const button = el('button', label); button.type = 'button'; button.onclick = async () => {button.disabled = true; try {await run();} catch (error) {status.textContent = error.message;} finally {button.disabled = false;}}; return button;};
 const safeLink = (row, url, label) => {try {const parsed = new URL(url); if (parsed.protocol !== 'https:') return; const link = el('a', label); link.href = parsed.href; link.target = '_blank'; link.rel = 'noopener noreferrer'; row.append(link);} catch {}};
 const draw = result => {
  results.replaceChildren(); found.files = result.total; found.sources = result.sources.filter(s => s.status === 'responded').length; say();
  if (result.sources.length) results.append(el('h3', 'Issues and files'));
  for (const source of result.sources) {
   const section = el('section'), summary = el('p', source.status === 'responded' ? source.items.length + ' results' + (source.partialFailure ? ' — some indexers failed' : '') + (source.limited ? ' (more may be available in the source view)' : '') : source.status === 'not-configured' ? 'Not set up yet. ' : source.status + (source.code ? ': ' + source.code : ' — configure this source in Settings'));
   // A source that was never set up says so in plain words and links to where it is configured.
   if (source.status === 'not-configured') {const link = el('a', 'Set it up under Settings → Sources'); link.href = '#settings/sources'; summary.className = 'muted'; summary.append(link, '.');}
   section.append(el('h4', source.name), summary); results.append(section);
   if(source.details?.length){const details=el('details');details.append(el('summary','Individual indexer status'));for(const item of source.details)details.append(el('p',(item.name||'Indexer '+item.id)+': '+item.status+' · '+(item.returned||0)+' results'+(item.code?' · '+item.code:'')));section.append(details);}
   for (const item of source.items) {
    const row = el('div'); row.className = 'card'; row.append(el('strong', item.title || item.name || item.media?.name || item.channelTitle || 'Telegram post'));
    if (item.host) row.append(el('p', item.host + ' · ' + item.channel + ' · ' + item.bot + ' #' + item.pack));
    if (item.kind === 'archive') row.append(action('Inspect files', async () => {
     const details = await api('discovery/details', {method: 'POST', body: JSON.stringify({id: item.id})}); const files = el('div');
     for (const file of details.files) {const line = el('p', file.name + (file.restricted ? ' — restricted' : '')); if (!file.restricted) line.append(action('Review download', async () => onDownload({url: file.url, filename: file.name.split('/').at(-1)}))); files.append(line);}
     row.append(files);
    }));
    if (item.kind === 'xdcc') row.append(action('Queue with Relay', async () => {
     if (!(await api('plugins')).relay) throw Error('Enable Relay XDCC in Settings → Plugins first.');
     const connection = await api('relay-downloads/test', {method: 'POST', body: '{}'});
     const network = connection.networks.find(n => String(n.host || '').toLowerCase() === item.host.toLowerCase());
     if (!network) throw Error('Configure and connect ' + item.host + ' in Relay first.');
     const issues = await api('issues'), select = el('select'); select.setAttribute('aria-label', 'Issue to import');
     const blank = el('option', 'Select the matching catalogue issue'); blank.value = ''; select.append(blank);
     for (const issue of issues.items) {const option = el('option', issue.document.title || issue.document.label || issue.id); option.value = issue.id; select.append(option);}
     row.append(select, action('Confirm Relay download', async () => {if (!select.value) throw Error('Select the matching catalogue issue first.'); await api('relay-downloads/queue', {method: 'POST', body: JSON.stringify({networkId: network.id, bot: item.bot, pack: item.pack, filename: item.title, issueId: select.value, priority: 0})}); status.textContent = 'Queued in Relay. Progress is available in Activity.';}));
    }));
    if (item.kind === 'irc' && item.full && item.filename) row.append(el('p', (item.author || '') + ' · ' + item.format + ' · ' + item.size + ' · ' + item.server), action('Review IRC transfer', async () => onIrcDownload({request:{mode:'book',command:item.full},filename:item.filename})));
    if (item.kind === 'telegram') row.append(action('Queue Telegram download', async () => {await api('telegram/jobs', {method: 'POST', body: JSON.stringify({mediaId: item.id})}); status.textContent = 'Queued in Telegram Downloads.';}));
    if (item.kind === 'release') {
     row.append(el('p', (item.indexerName || item.protocol) + ' · ' + (item.reasons || []).join(', ')));
     if (item.eligible) row.append(action('Download / check upgrade', async () => {const job = await api('grab', {method: 'POST', body: JSON.stringify({resultId: item.id, upgrade: true})}); status.textContent = job.existing ? 'You already have this issue.' : 'Download ' + job.state;}));
     else if (item.protocol === 'torrent' && !item.blocked) row.append(action('Review inspection download', async () => {row.append(el('p', 'This has no verified issue match. It will require Library Import review.'), action('Confirm inspection download', async () => {const job = await api('grab-inspection', {method: 'POST', body: JSON.stringify({resultId: item.id, confirmed: true})}); status.textContent = 'Inspection download ' + job.state;}));}));
    }
    safeLink(row, item.postUrl || item.url, 'Open source record'); section.append(row);
   }
  }
 };
 // Two searches run side by side. Magazine titles come from the Magarr server at once and are then
 // completed by the other title sources. Issues and files come from the online sources, which are slower.
 let sequence = 0, titleTimer = null, sourceTimer = null;
 const found = {titles: null, files: null, sources: 0};
 const count = (number, one, many) => number + ' ' + (number === 1 ? one : many);
 const say = () => {
  const parts = [];
  if (found.titles !== null) parts.push(count(found.titles, 'magazine', 'magazines'));
  if (found.files !== null) parts.push(count(found.files, 'issue or file', 'issues and files') + ' from ' + count(found.sources, 'source', 'sources'));
  status.textContent = parts.join(' · ') + (found.titles === null || found.files === null ? (parts.length ? ' · ' : '') + 'Searching…' : '');
 };
 const drawTitles = items => {
  titles.replaceChildren(); if (!items.length) return;
  titles.append(el('h3', 'Magazines'));
  const show = list => {for (const item of list) {const choose = el('button', item.title); choose.type = 'button'; choose.className = 'link-button'; choose.onclick = () => onMagazine(item); titles.append(resultCard(item, choose));}};
  show(items.slice(0, titleRows));
  if (items.length > titleRows) {const all = el('button', 'Show all ' + items.length + ' magazines'); all.type = 'button'; all.onclick = () => {drawAll = true; titles.replaceChildren(el('h3', 'Magazines')); show(items);}; if (drawAll) all.onclick(); else titles.append(all);}
 };
 let drawAll = false;
 const findTitles = async current => {
  const route = 'publication-discovery?query=' + encodeURIComponent(query.value.trim()), full = api(route); full.catch(() => {});
  const first = await api(route + '&first=1').catch(() => null);
  if (current !== sequence) return;
  if (first?.items?.length) drawTitles(first.items);
  const all = await full.catch(() => null);
  if (current !== sequence) return;
  const items = (all || first)?.items || []; drawTitles(items); found.titles = items.length; say();
 };
 const findFiles = async current => {
  find.disabled = true;
  try {const result = await api('source-search', {method: 'POST', body: JSON.stringify({query: query.value})}); if (current === sequence) draw(result);}
  catch (error) {if (current === sequence) {found.files = 0; found.sources = 0; say(); results.replaceChildren(el('p', error.message));}}
  finally {if (current === sequence) find.disabled = false;}
 };
 const reset = () => {clearTimeout(titleTimer); clearTimeout(sourceTimer); found.titles = found.files = null; found.sources = 0; drawAll = false; find.disabled = false; return ++sequence;};
 const run = () => {if (query.value.trim().length < 2) return; const current = reset(); results.replaceChildren(); say(); void findTitles(current); void findFiles(current);};
 find.onclick = run; query.onkeydown = event => {if (event.key === 'Enter') {event.preventDefault(); run();}};
 // While typing, titles follow after a short pause and the slower online sources after a longer one.
 query.oninput = () => {
  const current = reset(); titles.replaceChildren(); results.replaceChildren(); status.textContent = '';
  if (query.value.trim().length < 2) return;
  titleTimer = setTimeout(() => {say(); void findTitles(current);}, 350);
  sourceTimer = setTimeout(() => void findFiles(current), 1000);
 };
 if (initial) void run();
 return panel;
}
