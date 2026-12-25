// Settings screen, shared by the web app and the extension (keep both copies the same).
// Builds its fields inside `root`. All storage and network work is in settings.js.
async function renderSettingsPanel(root, settings = RiskLensSettings) {
  const el = (tag, props = {}, ...children) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  };
  const field = (label, ...controls) =>
    el('label', { className: 'set-field' }, el('span', { className: 'set-label', textContent: label }), ...controls);
  const message = text => root.replaceChildren(el('p', { className: 'set-note', textContent: text }));

  if (settings.HOSTED) {
    message('This online demo has no backend, so it does not take API keys. Never paste a key into a hosted copy. ' +
      'To use your own key, run RiskLens on your computer.');
    return;
  }

  let list;
  try {
    list = await settings.providers();
  } catch (e) {
    message(e.message);
    return;
  }

  const byId = Object.fromEntries(list.providers.map(p => [p.id, p]));
  const provider = el('select');
  provider.append(...list.providers.map(p => el('option', { value: p.id, textContent: p.name })));
  const key = el('input', { type: 'password', autocomplete: 'off', spellcheck: false });
  const show = el('button', { type: 'button', className: 'set-btn' });
  const keyLink = el('a', { target: '_blank', rel: 'noreferrer', textContent: 'Get a key' });
  const baseUrl = el('input', { type: 'text', spellcheck: false });
  const model = el('select');
  const remember = el('input', { type: 'checkbox' });
  const test = el('button', { type: 'button', className: 'set-btn', textContent: 'Test key' });
  const remove = el('button', { type: 'button', className: 'set-btn', textContent: 'Remove key' });
  const status = el('p', { className: 'set-status', role: 'status' });
  const note = el('p', { className: 'set-note' });
  const keyField = field('API KEY', el('span', { className: 'set-row' }, key, show));
  const urlField = field('BASE URL', baseUrl);

  let id; // the provider on screen

  function say(text, kind = '') {
    status.textContent = text;
    status.className = `set-status ${kind}`;
  }

  const receiver = info => (info.custom_base_url ? 'the base URL above' : info.name);

  function showKey(visible) {
    key.type = visible ? 'text' : 'password';
    show.textContent = visible ? 'Hide' : 'Show';
  }

  function fillModels(models, chosen) {
    const fallback = byId[id].default_model;
    const options = models.map(m => el('option', { value: m.id, textContent: m.name }));
    if (chosen && !models.some(m => m.id === chosen)) options.unshift(el('option', { value: chosen, textContent: chosen }));
    options.unshift(el('option', { value: '', textContent: fallback ? `Default (${fallback})` : 'Test first, then pick a model' }));
    model.replaceChildren(...options);
    model.value = chosen || '';
  }

  async function showProvider(nextId) {
    id = nextId;
    const info = byId[id];
    const state = await settings.load();
    const saved = state.saved[id] || {};
    provider.value = id;
    key.value = saved.key || '';
    key.placeholder = info.server_key ? 'Not needed, the backend has a key' : info.needs_key ? 'Paste your key' : 'Optional';
    showKey(false);
    keyLink.hidden = !info.key_url;
    keyLink.href = info.key_url || '';
    urlField.hidden = !info.custom_base_url;
    baseUrl.value = saved.baseUrl || '';
    baseUrl.placeholder = info.default_base_url || 'https://example.com/v1';
    fillModels([], saved.model);
    remember.checked = state.remember;
    note.textContent = settings.storageNote(state.remember, receiver(info));
    say(info.capabilities.video ? '' : `${info.name} can't transcribe videos. Everything else works.`);
  }

  /** Run a change, and show the reason if it fails. */
  const change = action => async () => {
    try {
      await action();
    } catch (e) {
      say(e.message, 'bad');
    }
  };
  const saveFields = () => settings.save(id, { key: key.value, model: model.value, baseUrl: baseUrl.value.trim() });

  provider.onchange = change(async () => {
    await settings.select(provider.value);
    await showProvider(provider.value);
  });
  key.onchange = baseUrl.onchange = model.onchange = change(async () => {
    await saveFields();
    await settings.select(id);
    say('Saved.');
  });
  show.onclick = () => showKey(key.type === 'password');
  remember.onchange = change(async () => {
    await settings.setRemember(remember.checked);
    note.textContent = settings.storageNote(remember.checked, receiver(byId[id]));
  });
  remove.onclick = change(async () => {
    await settings.removeKey(id);
    await showProvider(id);
    say('Key removed.');
  });
  test.onclick = change(async () => {
    test.disabled = true;
    say('Testing\u2026');
    try {
      await saveFields();
      await settings.select(id);
      const { models } = await settings.test(id);
      fillModels(models, model.value);
      say(models.length ? `Works. ${models.length} models to choose from.` : 'Connected, but no models were found.', 'good');
    } finally {
      test.disabled = false;
    }
  });

  root.replaceChildren(
    field('AI PROVIDER', provider), urlField, keyField, keyLink,
    el('div', { className: 'set-row' }, test, remove), status,
    field('MODEL', model),
    el('label', { className: 'set-check' }, remember, 'Remember on this device'), note,
  );
  const { provider: chosen } = await settings.load();
  await showProvider(byId[chosen] ? chosen : list.default_provider || list.providers[0].id);
}
