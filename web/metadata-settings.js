export async function renderMetadataSettings(host, api, {catalogue, publisher}) {
  const el = (tag, text, className) => {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  };
  const status = await api('metadata-sources/status');
  let revision = status.revision;
  let enabled = status.settings?.enabled === true;
  let intervalHours = status.settings?.intervalHours ?? 24;
  const heading = el('h2', 'Metadata');
  const note = el('p', 'Metadata consumers write extra files for other apps. Magazine catalogues and publisher checks stay available here and do not replace original files.', 'muted');
  const grid = el('div', undefined, 'grid');
  const message = el('p');
  message.setAttribute('role', 'status');

  const openDialog = (title, body) => {
    const dialog = el('dialog', undefined, 'bulk-editor');
    const close = el('button', 'Close');
    close.type = 'button';
    close.onclick = () => dialog.close();
    dialog.append(el('h2', title), body, close);
    dialog.onclose = () => dialog.remove();
    document.body.append(dialog);
    dialog.showModal();
    return dialog;
  };

  const sourceCard = el('article', undefined, 'card');
  const sourceButton = el('button', 'Issue source checks');
  sourceButton.type = 'button';
  sourceButton.setAttribute('aria-label', 'Metadata Issue source checks');
  const sourceStatus = el('p', enabled ? 'Enabled' : 'Disabled');
  sourceButton.onclick = () => {
    const form = el('form');
    const check = el('input');
    check.type = 'checkbox';
    check.checked = enabled;
    const checkLabel = el('label', ' Enable scheduled source checks');
    checkLabel.prepend(check);
    const hours = el('input');
    hours.type = 'number';
    hours.min = '6';
    hours.max = '168';
    hours.required = true;
    hours.value = String(intervalHours);
    hours.setAttribute('aria-label', 'Check interval (hours)');
    const hoursLabel = el('label', 'Check interval (hours)');
    hoursLabel.append(hours);
    const save = el('button', 'Save', 'primary');
    save.type = 'submit';
    const error = el('p');
    error.setAttribute('role', 'status');
    form.append(checkLabel, hoursLabel, save, error);
    const dialog = openDialog('Issue source checks', form);
    form.onsubmit = async event => {
      event.preventDefault();
      save.disabled = true;
      try {
        const result = await api('metadata-sources/settings', {method: 'PUT', body: JSON.stringify({expectedRevision: revision, settings: {enabled: check.checked, intervalHours: Number(hours.value)}})});
        revision = result.revision;
        enabled = result.settings.enabled === true;
        intervalHours = result.settings.intervalHours;
        sourceStatus.textContent = enabled ? 'Enabled' : 'Disabled';
        message.textContent = 'Metadata settings saved. Original files were not changed.';
        dialog.close();
      } catch (failure) {
        error.textContent = failure.message;
        save.disabled = false;
      }
    };
  };
  sourceCard.append(sourceButton, sourceStatus);

  const publisherCard = el('article', undefined, 'card');
  const publisherButton = el('button', 'Publisher catalogue');
  publisherButton.type = 'button';
  publisherButton.setAttribute('aria-label', 'Metadata Publisher catalogue');
  publisherButton.onclick = () => openDialog('Publisher catalogue', publisher());
  publisherCard.append(publisherButton, el('p', 'Magazine publisher issues'));

  const catalogueCard = el('article', undefined, 'card');
  const catalogueButton = el('button', 'Catalogue JSON');
  catalogueButton.type = 'button';
  catalogueButton.setAttribute('aria-label', 'Metadata Catalogue JSON');
  catalogueButton.onclick = () => openDialog('Catalogue JSON', catalogue());
  catalogueCard.append(catalogueButton, el('p', 'PDF, EPUB and CBZ catalogue transfer'));

  grid.append(sourceCard, publisherCard, catalogueCard);
  host.append(heading, note, grid, message);
}
