// AI provider settings. All storage and network work is in settings.js.
import { AUTO_CHECKS } from './checks.js';
import { el, link } from './dom.js';

export async function renderSettings(root, settings) {
  const message = text => root.replaceChildren(el('p', { textContent: text }));
  if (settings.HOSTED) {
    message('This online demo has no backend, so it does not take API keys. Never paste a key into a hosted copy. '
      + 'To use your own key, run RiskLens on your computer.');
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
  const field = (label, control) => el('label', { class: 'set-field' }, el('span', { class: 'set-label', textContent: label }), control);
  const providers = el('fieldset', { class: 'set-provs' }, el('legend', { class: 'sr', textContent: 'AI provider' }),
    list.providers.map(p => el('label', {}, el('input', { type: 'radio', name: 'provider', value: p.id }), p.name)));
  const key = el('input', { type: 'password', autocomplete: 'off', spellcheck: false });
  const show = link('Show', () => showKey(key.type === 'password'));
  const getKey = el('a', { class: 'link', target: '_blank', rel: 'noreferrer', textContent: 'Get a key' });
  const baseUrl = el('input', { type: 'text', spellcheck: false });
  const model = el('select');
  const remember = el('input', { type: 'checkbox' });
  const lookUp = el('input', { type: 'checkbox', checked: settings.lookUp.on });
  const test = el('button', { type: 'button', class: 'btn2', textContent: 'Test key' });
  const remove = link('Remove key');
  const status = el('p', { role: 'status' });
  const note = el('p', { class: 'quiet' });
  const lookUpNote = el('p', { class: 'quiet' });
  const urlField = field('Base URL', baseUrl);

  let id; // the provider on screen

  function say(text, tone = '') {
    status.textContent = text;
    status.className = `set-status ${tone}`;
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
    providers.querySelector(`[value="${id}"]`).checked = true;
    key.value = saved.key || '';
    remove.hidden = !saved.key;
    key.placeholder = info.server_key ? 'Not needed, the backend has a key' : info.needs_key ? 'Paste your key' : 'Optional';
    showKey(false);
    getKey.hidden = !info.key_url;
    getKey.href = info.key_url || '';
    urlField.hidden = !info.custom_base_url;
    baseUrl.value = saved.baseUrl || '';
    baseUrl.placeholder = info.default_base_url || 'https://example.com/v1';
    fillModels([], saved.model);
    remember.checked = state.remember;
    note.textContent = settings.storageNote(state.remember, receiver(info));
    lookUpNote.textContent = info.capabilities.web_search
      ? `Up to ${AUTO_CHECKS} claims per text. Each one uses two more AI requests, and ${info.name} may charge for web searches. `
        + 'Search words also go to Wikipedia and, for health and science, to Europe PMC.'
      : `Up to ${AUTO_CHECKS} claims per text, one more AI request each. ${info.name} has no web search we can use, so only `
        + 'Wikipedia, its sources and, for health and science, Europe PMC are searched.';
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

  providers.onchange = change(async () => {
    const next = providers.querySelector(':checked').value;
    await settings.select(next);
    await showProvider(next);
  });
  key.onchange = baseUrl.onchange = model.onchange = change(async () => {
    await saveFields();
    await settings.select(id);
    remove.hidden = !key.value;
    say('Saved.');
  });
  remember.onchange = change(async () => {
    await settings.setRemember(remember.checked);
    note.textContent = settings.storageNote(remember.checked, receiver(byId[id]));
  });
  lookUp.onchange = () => { settings.lookUp.on = lookUp.checked; };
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
      remove.hidden = !key.value;
      const { models } = await settings.test(id);
      fillModels(models, model.value);
      say(models.length ? `Works. ${models.length} models to choose from.` : 'Connected, but no models were found.', 'good');
    } finally {
      test.disabled = false;
    }
  });

  root.replaceChildren(el('div', { class: 'set-cols' }, providers, el('div', { class: 'set-fields' },
    urlField,
    field('API key', el('span', { class: 'set-key' }, key, show)),
    el('div', { class: 'set-row' }, test, remove, getKey),
    status,
    field('Model', model),
    el('label', { class: 'set-check' }, remember, 'Remember on this device'),
    note,
    el('label', { class: 'set-check' }, lookUp, 'Look up claims in other sources'),
    lookUpNote)));
  const { provider: chosen } = await settings.load();
  await showProvider(byId[chosen] ? chosen : list.default_provider || list.providers[0].id);
}
