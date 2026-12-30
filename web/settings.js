// AI provider settings for the web app: storage and API calls, no UI.
const RealiseRiskSettings = (() => {
  const API = 'http://127.0.0.1:8000';
  // Hosted copies (GitHub Pages) have no backend, so they must not take keys.
  const HOSTED = !['', 'localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  const STORAGE_KEY = 'realiserisk-ai';

  // Settings saved before the project was renamed from RiskLens.
  for (const area of [localStorage, sessionStorage]) {
    const old = area.getItem('risklens-ai');
    if (old !== null && area.getItem(STORAGE_KEY) === null) area.setItem(STORAGE_KEY, old);
    area.removeItem('risklens-ai');
  }

  // Kept for this tab only, unless the user asks to be remembered on this device.
  const storage = {
    async remembered() { return !HOSTED && localStorage.getItem(STORAGE_KEY) !== null; },
    async read() {
      if (HOSTED) return null;
      return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? sessionStorage.getItem(STORAGE_KEY));
    },
    async write(value) {
      if (HOSTED) throw new Error('The online demo does not accept API keys.');
      const area = (await this.remembered()) ? localStorage : sessionStorage;
      area.setItem(STORAGE_KEY, JSON.stringify(value));
    },
  };

  async function setRemember(remember) {
    if (HOSTED) return;
    const value = JSON.stringify((await storage.read()) || {});
    localStorage.removeItem(STORAGE_KEY);
    sessionStorage.removeItem(STORAGE_KEY);
    (remember ? localStorage : sessionStorage).setItem(STORAGE_KEY, value);
  }

  /** One sentence on where keys are kept and who gets them. */
  function storageNote(remember, providerName) {
    const where = remember
      ? 'Your key is saved in this browser until you remove it.'
      : 'Your key is kept in this tab and forgotten when you close it.';
    return `${where} It goes to the RealiseRisk backend on this computer, which sends it only to ${providerName}.`;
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

  /** Send a request to the backend. Throws an error with a readable message, and a code if the backend gave one. */
  async function call(path, options) {
    let res;
    try {
      res = await fetch(API + path, options);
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
    if (fresh || !providerList) providerList = await call('/providers');
    return providerList;
  }

  /** Check a provider's saved key. Returns { default_model, models: [{ id, name }] } or throws with a readable message. */
  async function test(provider) {
    const { saved } = await load();
    const { model, ...fields } = saved[provider] || {}; // an outdated model should not fail the key check
    return call('/providers/test', { method: 'POST', headers: headersFor(provider, fields) });
  }

  return { API, HOSTED, VIDEOS: true, load, select, save, removeKey, setRemember, storageNote, lookUp, agreed, look, headers, call, providers, test };
})();
