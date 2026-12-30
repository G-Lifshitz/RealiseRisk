// Says where the things you check go, before the first one does. No DOM in here.

const isLoopback = host => host === 'localhost' || host === '[::1]' || /^127\./.test(host);
const hostOf = url => {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
};

/**
 * Who gets what the reader checks, by the same rules as the backend's providers/factory.py.
 * list: the answer of GET /providers. chosen: { provider, saved } from the settings.
 * Returns { id, name, host, where: 'company' | 'computer' | 'own server' }, or null when no provider is set up.
 */
export function receiverOf({ default_provider: byDefault, providers }, { provider, saved }) {
  const info = providers.find(p => p.id === (provider || byDefault));
  if (!info) return null;
  const { key, baseUrl, model = '' } = (provider && saved[provider]) || {};
  const setOnServer = !key && !baseUrl ? info.server_address : null; // 'this_computer', 'elsewhere' or null
  const host = hostOf(baseUrl || (!setOnServer && info.default_base_url) || '');
  const isHere = setOnServer ? setOnServer === 'this_computer' : isLoopback(host);
  const named = (name, where) => ({ id: info.id, name, host, where });
  if (info.id === 'ollama' && isHere && /cloud$/.test(model)) return named('Ollama\u2019s cloud', 'company');
  if (isHere) return named(info.id === 'ollama' ? 'Ollama' : 'the AI server on this computer', info.id === 'ollama' ? 'computer' : 'own server');
  if (setOnServer) return named('the AI server that your backend is set up with', 'company');
  return named(info.custom_base_url ? `the AI server at ${host || 'the address in Settings'}` : info.name, 'company');
}

/** Tells one receiver from another, to ask again when it changes. isFree: see noticeFor. */
export const receiverKey = ({ id, host, where, isFree = false }) => [id, where, host, ...(isFree ? ['free'] : [])].join(' ');

/**
 * The words of the notice: { title, lines, yes }. `readsPages` is true where the page you are on can be checked, and
 * `isDirect` where that, a text or an image is all that can be. `videos` is false where videos can't be checked. `isFree` is
 * true for OpenRouter's free models.
 */
export function noticeFor({ name, where, isFree = false }, { lookUp, readsPages, isDirect = false, videos = true }) {
  const searches = isDirect ? 'Wikipedia and, for health and science, to Europe PMC' : 'Wikipedia and other search services';
  const words = `Search words from its claims still go to ${searches}. You can turn that off in Settings.`;
  const pages = isDirect ? 'the text of a page' : 'the text of a page or link';
  if (where === 'computer') {
    return {
      title: 'This stays on your computer',
      lines: [`${name} runs on this computer, so what you check isn\u2019t sent to an AI company.`, ...(lookUp ? [words] : [])],
      yes: 'OK, check it',
    };
  }
  return {
    title: `This goes to ${name}`,
    lines: [
      `RealiseRisk sends what you check to ${name}: ${pages}, text you paste, ${!isDirect && videos ? 'an image, or a video\u2019s sound' : 'or an image'}.`,
      ...(isFree ? ['You chose its free models. The companies that run them may keep what you check and train their AI on it, so don\u2019t '
        + 'check anything private.'] : []),
      ...(readsPages ? ['On a page where you are logged in, that includes what only you can see.'] : []),
      ...(where === 'own server' ? ['Where it goes from there depends on how that server is set up.'] : []),
      ...(lookUp ? [words.replace('still go', 'go')] : []),
    ],
    yes: 'OK, send it',
  };
}
