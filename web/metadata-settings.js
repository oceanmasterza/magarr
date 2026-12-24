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
  const grid = el('div', undefined, 'settings-cards');
  // A card as on the other settings tabs: the name opens it, the labels say its state.
  const namedCard = (button, labels) => {
    const card = el('article', undefined, 'settings-card'), row = el('div', undefined, 'settings-card-labels');
    button.className = 'link-button settings-card-name';
    row.append(...labels);
    card.append(button, row);
    return card;
  };
  const message = el('p');
  message.setAttribute('role', 'status');

  const openDialog = (title, body) => {
    const dialog = el('dialog', undefined, 'modal metadata-dialog');
    const header = el('header', undefined, 'modal-header'), content = el('div', undefined, 'modal-body'), footer = el('footer', undefined, 'modal-footer');
    const close = el('button', 'Close');
    close.type = 'button';
    close.onclick = () => dialog.close();
    header.append(el('h2', title));
    content.append(body);
    footer.append(close);
    dialog.append(header, content, footer);
    dialog.onclose = () => dialog.remove();
    document.body.append(dialog);
    dialog.showModal();
    return dialog;
  };

  const sourceButton = el('button', 'Issue source checks');
  sourceButton.type = 'button';
  sourceButton.setAttribute('aria-label', 'Metadata Issue source checks');
  const sourceStatus = el('span', enabled ? 'Enabled' : 'Disabled', enabled ? 'pill good' : 'pill danger');
  sourceButton.onclick = () => {
    const form = el('form', undefined, 'arr-form');
    const check = el('input');
    check.type = 'checkbox';
    check.checked = enabled;
    const checkLabel = el('label', 'Enable', 'form-row check-row');
    checkLabel.append(check);
    const hours = el('input');
    hours.type = 'number';
    hours.min = '6';
    hours.max = '168';
    hours.required = true;
    hours.value = String(intervalHours);
    hours.setAttribute('aria-label', 'Check interval (hours)');
    const hoursLabel = el('label', 'Interval', 'form-row');
    hoursLabel.append(hours);
    const save = el('button', 'Save', 'primary');
    save.type = 'submit';
    const error = el('p', undefined, 'form-status');
    error.setAttribute('role', 'status');
    form.append(checkLabel, hoursLabel, el('p', 'Hours between checks of each magazine\'s source for new issues, 6 to 168', 'help-text'), save, error);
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
        sourceStatus.className = enabled ? 'pill good' : 'pill danger';
        message.textContent = 'Metadata settings saved.';
        dialog.close();
      } catch (failure) {
        error.textContent = failure.message;
        save.disabled = false;
      }
    };
  };
  const sourceCard = namedCard(sourceButton, [sourceStatus]);

  const publisherButton = el('button', 'Publisher catalogue');
  publisherButton.type = 'button';
  publisherButton.setAttribute('aria-label', 'Metadata Publisher catalogue');
  publisherButton.onclick = () => openDialog('Publisher catalogue', publisher());
  const publisherCard = namedCard(publisherButton, [el('span', 'Publisher issue lists', 'pill')]);

  const catalogueButton = el('button', 'Catalogue JSON');
  catalogueButton.type = 'button';
  catalogueButton.setAttribute('aria-label', 'Metadata Catalogue JSON');
  catalogueButton.onclick = () => openDialog('Catalogue JSON', catalogue());
  const catalogueCard = namedCard(catalogueButton, [el('span', 'Import and export', 'pill')]);

  grid.append(sourceCard, publisherCard, catalogueCard);
  host.append(heading, message, grid);
}
