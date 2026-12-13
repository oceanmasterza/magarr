const root = document.querySelector('[data-api-docs]');
if (root) {
  const search = root.querySelector('#api-search');
  const hostInput = root.querySelector('#api-host');
  const tagsEl = root.querySelector('#api-tags');
  const results = root.querySelector('#api-results');
  const countEl = root.querySelector('#api-count');
  const specUrl = root.dataset.spec || 'openapi.json';

  const escape = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
  const shell = value => `'${String(value).replaceAll("'", "'\\''")}'`;

  function originOf(host) {
    try { return new URL(host).origin; }
    catch { return host; }
  }

  function curlFor(op, host) {
    const base = String(host || '').replace(/\/+$/, '');
    let path = op.path;
    for (const parameter of op.parameters || []) {
      if (parameter.in !== 'path') continue;
      const example = parameter.schema?.example ?? parameter.name;
      path = path.replaceAll(`{${parameter.name}}`, encodeURIComponent(String(example)));
    }
    const lines = [`curl -sS ${shell(base + path)}`];
    if (op.method !== 'get') lines.push(`-X ${op.method.toUpperCase()}`);
    const security = op.security || [];
    if (security.some(item => item.bearerAuth)) lines.push(`-H ${shell('Authorization: Bearer YOUR_API_TOKEN')}`);
    for (const parameter of op.parameters || []) {
      if (parameter.in !== 'header') continue;
      const value = parameter.name.toLowerCase() === 'origin' ? originOf(base) : (parameter.schema?.example ?? '');
      lines.push(`-H ${shell(`${parameter.name}: ${value}`)}`);
    }
    const body = op.requestBody?.content?.['application/json']?.schema;
    if (body) {
      lines.push(`-H ${shell('Content-Type: application/json')}`);
      lines.push(`-d ${shell(JSON.stringify(body.example ?? {}))}`);
    }
    return lines.join(' \\\n  ');
  }

  function authLabel(op) {
    const security = op.security || [];
    if (!security.length) return 'No token.';
    const bearer = security.some(item => item.bearerAuth);
    const cookie = security.some(item => item.sessionCookie);
    const open = security.some(item => Object.keys(item).length === 0);
    if (bearer && cookie && open) return 'Local setup, bearer token, or session cookie.';
    if (bearer && cookie) return 'Bearer token or session cookie.';
    if (bearer) return 'Bearer token.';
    return 'See the description.';
  }

  function parameterRows(op) {
    return (op.parameters || []).map(parameter => `<tr><td><code>${escape(parameter.name)}</code></td><td>${escape(parameter.in)}</td><td>${parameter.required ? 'yes' : 'no'}</td><td>${escape(parameter.description || parameter.schema?.description || '')}</td></tr>`).join('');
  }

  function propertyRows(schema) {
    const properties = schema?.properties || {};
    return Object.entries(properties).map(([name, property]) => {
      const required = schema.required?.includes(name) ? 'yes' : 'no';
      return `<tr><td><code>${escape(name)}</code></td><td>${escape(property.type || 'value')}</td><td>${required}</td><td>${escape(property.description || '')}</td></tr>`;
    }).join('');
  }

  function render(spec, tag, query) {
    const wanted = query.trim().toLowerCase();
    const groups = new Map();
    let shown = 0;
    for (const [path, methods] of Object.entries(spec.paths)) {
      for (const [method, op] of Object.entries(methods)) {
        const opTag = op.tags?.[0] || 'Other';
        if (tag && tag !== 'All' && opTag !== tag) continue;
        const haystack = `${method} ${path} ${op.summary || ''} ${op.description || ''} ${opTag}`.toLowerCase();
        if (wanted && !haystack.includes(wanted)) continue;
        shown += 1;
        if (!groups.has(opTag)) groups.set(opTag, []);
        groups.get(opTag).push({method, path, op});
      }
    }
    countEl.textContent = shown === 1 ? '1 route' : `${shown} routes`;
    if (!shown) {
      results.innerHTML = '<p class="api-empty">No routes match that filter.</p>';
      return;
    }
    const order = (spec.tags || []).map(item => item.name);
    const names = [...groups.keys()].sort((a, b) => {
      const ai = order.indexOf(a);
      const bi = order.indexOf(b);
      return (ai < 0 ? 99 : ai) - (bi < 0 ? 99 : bi);
    });
    results.innerHTML = names.map(name => {
      const rows = groups.get(name).map(({method, path, op}) => {
        const id = op.operationId;
        const success = Object.keys(op.responses).find(code => code.startsWith('2')) || '200';
        const response = op.responses[success];
        const type = response.content ? Object.keys(response.content)[0] : 'application/json';
        const bodySchema = op.requestBody?.content?.['application/json']?.schema;
        const params = parameterRows(op);
        const props = propertyRows(bodySchema);
        const curl = curlFor({...op, method, path}, hostInput.value);
        return `<article class="api-op" id="${escape(id)}">
          <h3><button type="button" class="api-op-summary" aria-expanded="false" aria-controls="${escape(id)}-detail">
            <span class="verb verb-${escape(method)}">${escape(method.toUpperCase())}</span>
            <code>${escape(path)}</code>
            <span>${escape(op.summary || '')}</span>
          </button></h3>
          <div class="api-detail" id="${escape(id)}-detail" hidden>
            ${op.description ? `<p>${escape(op.description)}</p>` : ''}
            <p><strong>${escape(success)}</strong> ${escape(type)}. ${escape(response.description || '')}</p>
            <p>${escape(authLabel(op))}</p>
            ${params ? `<table class="api-table"><thead><tr><th>Parameter</th><th>In</th><th>Required</th><th>Detail</th></tr></thead><tbody>${params}</tbody></table>` : ''}
            ${props ? `<table class="api-table"><thead><tr><th>JSON field</th><th>Type</th><th>Required</th><th>Detail</th></tr></thead><tbody>${props}</tbody></table>` : ''}
            ${bodySchema?.description ? `<p>${escape(bodySchema.description)}</p>` : ''}
            <pre class="api-curl">${escape(curl)}</pre>
            <button type="button" class="api-copy">Copy curl</button>
          </div>
        </article>`;
      }).join('');
      return `<section class="api-group"><h2>${escape(name)}</h2>${rows}</section>`;
    }).join('');
  }

  function openOperation(id) {
    const article = document.getElementById(id);
    if (!article) return;
    const button = article.querySelector('.api-op-summary');
    const detail = article.querySelector('.api-detail');
    detail.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    article.scrollIntoView({block: 'start'});
  }

  function refreshCurl() {
    results.querySelectorAll('.api-op').forEach(article => {
      const button = article.querySelector('.api-op-summary');
      const method = button.querySelector('.verb').textContent.toLowerCase();
      const path = button.querySelector('code').textContent;
      const op = operations.get(`${method} ${path}`);
      if (!op) return;
      article.querySelector('.api-curl').textContent = curlFor({...op, method, path}, hostInput.value);
    });
  }

  const operations = new Map();
  let spec = null;
  let activeTag = 'All';

  results.addEventListener('click', event => {
    const summary = event.target.closest('.api-op-summary');
    if (summary) {
      const detail = document.getElementById(summary.getAttribute('aria-controls'));
      const open = detail.hidden;
      detail.hidden = !open;
      summary.setAttribute('aria-expanded', String(open));
      if (open) history.replaceState(null, '', `#${summary.closest('.api-op').id}`);
      return;
    }
    const copy = event.target.closest('.api-copy');
    if (!copy) return;
    const text = copy.parentElement.querySelector('.api-curl').textContent;
    const done = () => {
      copy.textContent = 'Copied';
      setTimeout(() => { copy.textContent = 'Copy curl'; }, 1200);
    };
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(done).catch(done);
    else done();
  });

  search.addEventListener('input', () => render(spec, activeTag, search.value));
  hostInput.addEventListener('input', refreshCurl);
  tagsEl.addEventListener('click', event => {
    const button = event.target.closest('[data-tag]');
    if (!button) return;
    activeTag = button.dataset.tag;
    for (const item of tagsEl.querySelectorAll('[data-tag]')) item.setAttribute('aria-pressed', String(item === button));
    render(spec, activeTag, search.value);
  });

  fetch(specUrl)
    .then(response => {
      if (!response.ok) throw new Error(String(response.status));
      return response.json();
    })
    .then(loaded => {
      spec = loaded;
      hostInput.value = loaded.servers?.[0]?.url || 'http://127.0.0.1:8787';
      for (const [path, methods] of Object.entries(loaded.paths)) {
        for (const [method, op] of Object.entries(methods)) operations.set(`${method} ${path}`, op);
      }
      const counts = new Map();
      for (const [key] of operations) {
        const op = operations.get(key);
        const tag = op.tags?.[0] || 'Other';
        counts.set(tag, (counts.get(tag) || 0) + 1);
      }
      const names = (loaded.tags || []).map(item => item.name).filter(name => counts.has(name));
      tagsEl.innerHTML = [`All ${operations.size}`, ...names.map(name => `${name} ${counts.get(name)}`)].map((label, index) => {
        const tag = index === 0 ? 'All' : names[index - 1];
        return `<button type="button" data-tag="${escape(tag)}" aria-pressed="${index === 0 ? 'true' : 'false'}">${escape(label)}</button>`;
      }).join('');
      render(loaded, 'All', '');
      if (location.hash) openOperation(decodeURIComponent(location.hash.slice(1)));
    })
    .catch(() => {
      countEl.textContent = 'The route list could not be loaded.';
      results.innerHTML = '<p class="api-empty">Open <a href="openapi.json">openapi.json</a> beside this page.</p>';
    });
}
