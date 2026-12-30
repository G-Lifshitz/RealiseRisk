// Gets an API key from OpenRouter after the reader approved it there, so nobody has to copy one. Keeps nothing itself.
//
// OpenRouter's flow is OAuth with PKCE. The address it sends the reader back to holds a code, which is worth nothing without
// the verifier. That never leaves this function until it is exchanged, over HTTPS and in the body of a request.
//   https://openrouter.ai/docs/guides/overview/auth/oauth
// Chrome opens the window and hands us that address. It belongs to this extension, and nothing is loaded from it.
//   https://developer.chrome.com/docs/extensions/reference/api/identity#method-launchWebAuthFlow
const SITE = 'https://openrouter.ai/auth';
const EXCHANGE = 'https://openrouter.ai/api/v1/auth/keys';
const TIMEOUT_MS = 30_000;
const LIMIT_USD = 5; // filled in on OpenRouter's page, where the reader can change it
const KEY = /^[!-~]{1,1000}$/;

const base64url = bytes => btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
const random = () => base64url(crypto.getRandomValues(new Uint8Array(32)));
const sha256 = async text => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));

/** What it says is for the reader. It never repeats what Chrome or OpenRouter said, because that can have the code in it. */
const failed = message => new Error(`${message} Nothing was changed.`);
const TRY_AGAIN = 'OpenRouter did not connect. Try again, or paste a key instead.';

/** The code from the address that OpenRouter sent the reader back to. */
function codeIn(address, home, state) {
  const back = URL.canParse(address ?? '') ? new URL(address) : null;
  if (!back || back.origin + back.pathname !== home) throw failed(TRY_AGAIN);
  const code = back.searchParams.get('code');
  // After a no, OpenRouter sends neither a code nor the state.
  if (!code) throw failed('OpenRouter was not allowed to connect.');
  if (back.searchParams.get('state') !== state) throw failed(TRY_AGAIN);
  return code;
}

async function exchange(code, verifier) {
  try {
    const res = await fetch(EXCHANGE, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, code_verifier: verifier, code_challenge_method: 'S256' }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      redirect: 'error',
      credentials: 'omit',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
    });
    const { key } = await res.json();
    if (res.ok && typeof key === 'string' && KEY.test(key)) return key;
  } catch {
    // said below
  }
  throw failed(TRY_AGAIN);
}

/**
 * Asks the reader on OpenRouter's own site and returns the new API key. Every call starts from scratch.
 * Run this from the panel: closing it ends the attempt, and what belongs to it is gone.
 */
export async function connectOpenRouter() {
  const [verifier, state, home] = [random(), random(), chrome.identity.getRedirectURL('openrouter')];
  const url = `${SITE}?${new URLSearchParams({
    callback_url: home, code_challenge: base64url(await sha256(verifier)), code_challenge_method: 'S256', state,
    key_label: 'RealiseRisk', limit: LIMIT_USD,
  })}`;
  const address = await chrome.identity.launchWebAuthFlow({ url, interactive: true })
    .catch(() => { throw failed('The OpenRouter window was closed or could not be opened.'); });
  return exchange(codeIn(address, home, state), verifier);
}
