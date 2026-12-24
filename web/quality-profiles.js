import {qualityOrderControls} from './quality-order.js';
import {confirmAction} from './form-controls.js';
import {cardGrid, settingsCard, addCard} from './settings-cards.js';

const el = (tag, text, className) => {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
};

function newProfileId() {
  const bytes = crypto.randomUUID().replaceAll('-', '').toLowerCase().slice(0, 12);
  return 'profile-' + bytes;
}

export function profileEditor(record, api, {onSaved} = {}) {
  const profile = record.document;
  const node = el('div', undefined, 'profile-editor');
  const form = el('form');
  const inputs = {};
  if (record.revision > 0) {
    const clone = el('button', 'Clone profile');
    clone.type = 'button';
    clone.onclick = () => openProfileDialog(api, {revision: 0, document: {...structuredClone(profile), id: newProfileId(), name: profile.name + ' copy'}}, onSaved);
    node.append(clone);
    if (profile.id !== 'magazine-pdf') {
      const remove = el('button', 'Delete');
      remove.type = 'button';
      remove.className = 'danger';
      remove.onclick = async () => {
        if (!await confirmAction({title: 'Delete Quality Profile', message: 'Are you sure you want to delete the quality profile “' + profile.name + '”?'})) return;
        remove.disabled = true;
        try {
          await api('profiles/' + encodeURIComponent(profile.id), {method: 'DELETE', body: JSON.stringify({expectedRevision: record.revision})});
          onSaved?.();
        } catch (error) {
          const message = node.querySelector('[role=status]');
          if (message) message.textContent = error.message;
          remove.disabled = false;
        }
      };
      node.append(remove);
    }
  }
  const fields = [['name', 'Name', 'text', profile.name], ['minMiB', 'Minimum size (MB)', 'number', profile.minBytes / 1048576], ['maxMiB', 'Maximum size (MB)', 'number', profile.maxBytes / 1048576], ['preferredTerms', 'Preferred terms', 'text', profile.preferredTerms.join(', ')], ['rejectedTerms', 'Rejected terms', 'text', profile.rejectedTerms.join(', ')], ['minimumScore', 'Minimum custom format score', 'number', profile.minimumScore], ['upgradeCutoff', 'Upgrade until custom format score', 'number', profile.upgradeCutoff]];
  for (const [key, title, type, value] of fields) {
    const label = el('label', title);
    const input = el('input');
    input.id = profile.id + '-' + key;
    label.htmlFor = input.id;
    input.type = type;
    input.value = value;
    if (type === 'number') {
      input.min = '0';
      input.step = key.endsWith('MiB') ? 'any' : '1';
      input.required = true;
    }
    inputs[key] = input;
    form.append(label, input);
  }
  const formats = el('fieldset');
  formats.append(el('legend', 'Qualities'));
  const checked = {};
  for (const format of ['pdf', 'epub', 'cbz', 'cbr']) {
    const label = el('label', format.toUpperCase());
    const input = el('input');
    input.type = 'checkbox';
    input.checked = profile.formats.includes(format);
    if (format === 'cbr') label.append(document.createTextNode(' — requires UnRAR inspector'));
    checked[format] = input;
    label.prepend(input);
    formats.append(label);
  }
  form.append(formats);
  const applyQualityOrder = qualityOrderControls(form, profile, checked);
  const upgradeLabel = el('label', ' Upgrades allowed');
  const upgrade = el('input');
  upgrade.type = 'checkbox';
  upgrade.checked = profile.allowUpgrades;
  upgradeLabel.prepend(upgrade);
  form.append(upgradeLabel);
  form.append(el('p', 'PDF, EPUB and CBZ imports are inspected and copied. CBR requires a compatible UnRAR inspector. Existing files and torrents stay in place.', 'muted'));
  const scoreHint = el('p', undefined, 'muted');
  scoreHint.setAttribute('role', 'status');
  form.append(scoreHint);
  const updateScoreHint = () => {
    const terms = inputs.preferredTerms.value.split(',').map(value => value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()).filter(Boolean);
    const maximum = new Set(terms).size * 10 + (profile.customFormats || []).reduce((sum, item) => sum + Math.max(0, item.score), 0);
    scoreHint.textContent = 'Preference score upper bound: ' + maximum + '.' + (Number(inputs.minimumScore.value) > maximum ? ' The minimum score cannot be reached.' : '') + (upgrade.checked && Number(inputs.upgradeCutoff.value) > maximum ? ' The upgrade cutoff cannot be reached with these terms.' : '');
  };
  for (const input of [inputs.preferredTerms, inputs.minimumScore, inputs.upgradeCutoff, upgrade]) input.addEventListener('input', updateScoreHint);
  updateScoreHint();
  const message = el('p');
  message.setAttribute('role', 'status');
  const save = el('button', 'Save', 'primary');
  save.type = 'submit';
  form.append(message, save);
  node.append(form);
  form.onsubmit = async event => {
    event.preventDefault();
    save.disabled = true;
    message.textContent = '';
    try {
      const terms = value => value.split(',').map(item => item.trim()).filter(Boolean);
      const document = {...profile, name: inputs.name.value.trim(), minBytes: Math.round(Number(inputs.minMiB.value) * 1048576), maxBytes: Math.round(Number(inputs.maxMiB.value) * 1048576), preferredTerms: terms(inputs.preferredTerms.value), rejectedTerms: terms(inputs.rejectedTerms.value), minimumScore: Number(inputs.minimumScore.value), upgradeCutoff: Number(inputs.upgradeCutoff.value), formats: Object.keys(checked).filter(key => checked[key].checked), allowUpgrades: upgrade.checked};
      applyQualityOrder(document);
      const result = await api('profiles', {method: 'PUT', body: JSON.stringify({document, expectedRevision: record.revision})});
      record.revision = result.revision;
      Object.assign(profile, result.document);
      message.textContent = 'Profile saved. New searches and grabs use these preferences.';
      onSaved?.();
    } catch (error) {
      message.textContent = error.message;
    } finally {
      save.disabled = false;
    }
  };
  return node;
}

export function openProfileDialog(api, record, onSaved) {
  const dialog = el('dialog', undefined, 'modal bulk-editor quality-profile-dialog');
  const header = el('header', undefined, 'modal-header'), body = el('div', undefined, 'modal-body'), footer = el('footer', undefined, 'modal-footer');
  const close = el('button', 'Close');
  close.type = 'button';
  close.onclick = () => dialog.close();
  header.append(el('h2', record.revision ? 'Edit Quality Profile - ' + record.document.name : 'Add Quality Profile'));
  body.append(profileEditor(record, api, {onSaved}));
  footer.append(close);
  dialog.append(header, body, footer);
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
  return dialog;
}

export async function renderQualityProfiles(host, api, {onChanged} = {}) {
  const data = await api('profiles');
  const heading = el('h2', 'Quality Profiles');
  const grid = cardGrid();
  const items = [...data.items].sort((left, right) => left.document.name.localeCompare(right.document.name));
  for (const record of items) {
    const profile = record.document;
    // As on Sonarr's card: the allowed qualities as labels, the cutoff marked.
    const cutoff = profile.formatCutoff;
    const card = settingsCard({name: profile.name, label: 'Edit quality profile ' + profile.name, onOpen: () => openProfileDialog(api, record, onChanged), labels: [...profile.formats.map(format => [format.toUpperCase(), format === cutoff ? 'good' : '']), [profile.allowUpgrades ? (cutoff ? 'Upgrade until ' + cutoff.toUpperCase() : 'Upgrade until score ' + profile.upgradeCutoff) : 'Upgrades not allowed', '']]});
    const clone = el('button', 'Clone', 'small');
    clone.type = 'button';
    clone.title = 'Add a copy of ' + profile.name;
    clone.onclick = event => {
      event.stopPropagation();
      openProfileDialog(api, {revision: 0, document: {...structuredClone(profile), id: newProfileId(), name: profile.name + ' copy'}}, onChanged);
    };
    card.append(clone);
    grid.append(card);
  }
  grid.append(addCard('Add quality profile', () => openProfileDialog(api, {revision: 0, document: {schemaVersion: 1, id: newProfileId(), name: 'New profile', formats: ['pdf'], minBytes: 1048576, maxBytes: 268435456, preferredTerms: [], rejectedTerms: [], minimumScore: 0, upgradeCutoff: 0, allowUpgrades: true}}, onChanged)));
  host.append(heading, grid);
}
