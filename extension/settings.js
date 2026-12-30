// AI provider settings for the extension: storage and API calls, no UI.
// Loaded by the panel, the background worker, and the hidden page that runs the checks, which has no storage.
globalThis.RealiseRiskSettings = (() => {
  const API = 'http://127.0.0.1:8000';
  const STORAGE_KEY = 'realiserisk-ai';

  // Web pages' content scripts can read extension storage unless it is limited to our own pages.
  const locked = chrome.storage && Promise.all([chrome.storage.local, chrome.storage.session].map(async area => {
    await area.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
    // Settings saved before the project was renamed from RiskLens.
    const { 'risklens-ai': old, [STORAGE_KEY]: current } = await area.get(['risklens-ai', STORAGE_KEY]);
    if (old && !current) await area.set({ [STORAGE_KEY]: old });
    await area.remove('risklens-ai');
  }));

  // Chrome asks the reader for this when they turn the backend on. Turning it off gives it back.
  const BACKEND_ACCESS = { origins: [`${API}/*`] };

  let isDirect = true; // whether checks go straight to the provider, as of the last look at the settings

  // Saved in this Chrome profile, unless the user wants it forgotten when Chrome closes.
  const storage = {
    async remembered() {
      await locked;
      return !(STORAGE_KEY in (await chrome.storage.session.get(STORAGE_KEY)));
    },
    async area() { return (await this.remembered()) ? chrome.storage.local : chrome.storage.session; },
    async read() {
      const { [STORAGE_KEY]: value } = await (await this.area()).get(STORAGE_KEY);
      // Before version 0.3 every check went through the backend, so whoever has settings from then goes on with it.
      const settings = { backend: Boolean(value), ...value };
      isDirect = !settings.backend;
      return settings;
    },
    async write(value) { await (await this.area()).set({ [STORAGE_KEY]: { ...await this.read(), ...value } }); },
  };

  async function setRemember(remember) {
    const value = (await storage.read()) || {};
    const { local, session } = chrome.storage;
    const [to, from] = remember ? [local, session] : [session, local];
    await to.set({ [STORAGE_KEY]: value });
    await from.remove(STORAGE_KEY);
  }

  /** One sentence on where keys are kept and who gets them. */
  function storageNote(remember, providerName) {
    const where = remember
      ? 'Your key is saved in this Chrome profile until you remove it.'
      : 'Your key is forgotten when you close Chrome.';
    return isDirect ? `${where} It goes only to ${providerName}.`
      : `${where} It goes to the RealiseRisk backend on this computer, which sends it only to ${providerName}.`;
  }

  // ── Without the backend ──

  /** The providers that the extension can call itself, in the form of the backend's GET /providers. */
  async function directProviders() {
    const providers = await (await fetch(chrome.runtime.getURL('providers.json'))).json();
    const { saved } = await load();
    return { default_provider: providers.find(({ id }) => saved[id]?.key)?.id ?? null, providers };
  }

  /** Fails when the backend is turned on but Chrome doesn't let us reach it, for example after an update. */
  async function needAccess() {
    if (await chrome.permissions.contains(BACKEND_ACCESS)) return;
    const message = 'Chrome needs your OK before RealiseRisk can use the backend on this computer. Click Allow in Settings.';
    throw Object.assign(new Error(message), { code: 'no_access' });
  }

  /**
   * Whether to go by way of the backend. Without it, only some providers work. Chrome only asks right after a click, so that
   * comes first. Returns false, and changes nothing, if the reader doesn't allow it.
   */
  async function useBackend(backend) {
    if (backend && !await chrome.permissions.request(BACKEND_ACCESS)) return false;
    const { providers } = await directProviders();
    const { provider } = await load();
    const isKept = backend || providers.some(({ id }) => id === provider);
    await storage.write({ backend, provider: isKept ? provider : '' });
    providerList = null;
    agreed.to = ''; // with a backend, things go to more places, so ask again
    await storage.read();
    if (!backend) await chrome.permissions.remove(BACKEND_ACCESS);
    return true;
  }

  /** How a check reaches the provider: { ai } for providers.js, null without a provider, or { headers } for the backend. */
  async function route() {
    const { backend } = await storage.read();
    if (backend) {
      await needAccess();
      return { headers: await headers() };
    }
    const { default_provider: byDefault, providers } = await directProviders();
    const { provider, saved } = await load();
    const info = providers.find(({ id }) => id === (provider || byDefault));
    const { key, model } = saved[info?.id] ?? {};
    return { ai: info ? { provider: info.id, key, model: model || info.default_model } : null };
  }

  // ── OpenRouter ──

  let connecting = null;

  /** Get a key from OpenRouter after the reader approved it there. Until that worked, the settings stay as they are. */
  function connect() {
    connecting ??= (async () => {
      const { connectOpenRouter } = await import('./connect.js');
      const key = cleanKey(await connectOpenRouter());
      const { saved } = await load(); // now, because they may have changed in the meantime
      await storage.write({ provider: 'openrouter', saved: { ...saved, openrouter: { ...saved.openrouter, key } } });
    })().finally(() => { connecting = null; });
    return connecting;
  }

  /** Picks one of OpenRouter's free models for each call, and only one that can do what the call needs. */
  const FREE_MODEL = 'openrouter/free';
  const isFree = model => model === FREE_MODEL || /:free$/.test(model);

  /** Whether checks go to a free model. The companies behind those may keep what they get. */
  async function usesFreeModel() {
    const { ai, headers: sent = {} } = await route();
    const { provider, model } = ai ?? { provider: sent['X-AI-Provider'], model: sent['X-AI-Model'] };
    return provider === 'openrouter' && isFree(model ?? '');
  }

  // ── Same in web/settings.js and extension/settings.js ──

  // Not a secret, so it is always remembered.
  const LOOK_UP_KEY = 'realiserisk-look-up';
  const lookUp = {
    // The second name is from before the project was renamed from RiskLens.
    get on() { return (localStorage.getItem(LOOK_UP_KEY) ?? localStorage.getItem('risklens-look-up')) !== 'off'; },
    set on(value) { localStorage.setItem(LOOK_UP_KEY, value ? 'on' : 'off'); },
  };

  // Who the reader agreed to send things to, as ui/notice.js calls them. Another receiver means asking again.
  const AGREED_KEY = 'realiserisk-agreed';
  const agreed = {
    get to() { return localStorage.getItem(AGREED_KEY); },
    set to(receiver) { localStorage.setItem(AGREED_KEY, receiver); },
  };

  // How the app looks. Set on the page at once, so it never shows the wrong one first.
  const LOOK_KEY = 'realiserisk-look';
  const LOOKS = ['tabloid', 'receipts'];
  const look = {
    get now() {
      const saved = localStorage.getItem(LOOK_KEY);
      return LOOKS.includes(saved) ? saved : LOOKS[0];
    },
    set now(value) {
      localStorage.setItem(LOOK_KEY, value);
      look.show();
    },
    show() { document.documentElement.dataset.look = look.now; },
  };
  if (typeof document !== 'undefined') look.show(); // the extension's background worker has no page

  const KEY_CHARS = /^[!-~]*$/;
  let providerList = null;

  async function load() {
    const { provider = '', saved = {} } = (await storage.read()) || {};
    return { provider, saved, remember: await storage.remembered() };
  }

  /** Choose a provider. '' means whatever the backend is set up with. */
  async function select(provider) {
    const { saved } = await load();
    await storage.write({ provider, saved });
  }

  /** Save settings for one provider: { key, model, baseUrl }. Fields you leave out stay as they are. */
  async function save(provider, fields) {
    if (fields.key !== undefined) fields = { ...fields, key: cleanKey(fields.key) };
    const { provider: current, saved } = await load();
    await storage.write({ provider: current, saved: { ...saved, [provider]: { ...saved[provider], ...fields } } });
  }

  async function removeKey(provider) {
    const { provider: current, saved } = await load();
    const { key, ...rest } = saved[provider] || {};
    await storage.write({ provider: current, saved: { ...saved, [provider]: rest } });
  }

  function cleanKey(key) {
    key = key.trim();
    if (!KEY_CHARS.test(key)) throw new Error('This key has a space or an unusual character in it. Copy it again.');
    return key;
  }

  /** Headers for a request to the backend. Keys only ever travel here, never in a URL or a body. */
  function headersFor(provider, { key, model, baseUrl } = {}) {
    if (!provider) return {};
    const headers = { 'X-AI-Provider': provider };
    if (key) headers['X-AI-Key'] = key;
    if (model) headers['X-AI-Model'] = model;
    if (baseUrl) headers['X-AI-Base-Url'] = baseUrl;
    return headers;
  }

  async function headers() {
    const { provider, saved } = await load();
    return headersFor(provider, saved[provider]);
  }

  /** Tell the backend when a request is cancelled. Chrome 161 doesn't: it keeps the connection until the answer is there. */
  function stoppable(options) {
    if (!options?.signal) return options;
    const id = crypto.randomUUID();
    options.signal.addEventListener('abort', () => {
      fetch(`${API}/stop`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) }).catch(() => {});
    }, { once: true });
    return { ...options, headers: { ...options.headers, 'X-Request-Id': id } };
  }

  /** Send a request to the backend. Throws an error with a readable message, and a code if the backend gave one. */
  async function call(path, options) {
    let res;
    try {
      res = await fetch(API + path, stoppable(options));
    } catch (e) {
      if (e.name === 'AbortError') throw e;
      throw new Error(location.protocol === 'file:'
        ? 'Open this page through http://localhost:5500 instead of as a file (see the README).'
        : 'Could not reach the RealiseRisk backend. Start it, then try again.');
    }
    const data = await res.json().catch(() => null);
    // The backend answers in JSON, unless it crashed.
    if (!data && res.status !== 500) {
      throw new Error('Another program is running where the RealiseRisk backend should be. Stop it, start the backend, then try again.');
    }
    if (!res.ok) {
      const message = data?.error?.details?.error || data?.error?.message || `The backend answered with an error (${res.status}).`;
      throw Object.assign(new Error(message), { code: data?.error?.code, usage: data?.error?.details?.usage });
    }
    return data;
  }

  /** { default_provider, providers: [{ id, name, needs_key, key_url, default_model, server_key, ... }] } */
  async function providers({ fresh = false } = {}) {
    const { backend } = await storage.read();
    const direct = await directProviders();
    if (!backend) return direct;
    await needAccess();
    if (fresh || !providerList) {
      const list = await call('/providers');
      const isDirectOne = ({ id }) => direct.providers.some(one => one.id === id);
      providerList = { ...list, providers: [...list.providers].sort((a, b) => isDirectOne(b) - isDirectOne(a)) };
    }
    return providerList;
  }

  /** Check a provider's saved key. Returns { default_model, models: [{ id, name }] } or throws with a readable message. */
  async function test(provider) {
    const { saved } = await load();
    const { model, ...fields } = saved[provider] || {}; // an outdated model should not fail the key check
    if (isDirect) {
      const { listModels } = await import('./providers.js');
      return { models: await listModels({ provider, key: fields.key }) };
    }
    return call('/providers/test', { method: 'POST', headers: headersFor(provider, fields) });
  }

  return {
    API, HOSTED: false, VIDEOS: false, load, select, save, removeKey, setRemember, storageNote, lookUp, agreed, look, headers, call, providers, test,
    route, useBackend, needAccess, connect, FREE_MODEL, isFree, usesFreeModel,
    get isDirect() { return isDirect; },
  };
})();
