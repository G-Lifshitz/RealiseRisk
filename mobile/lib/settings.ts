// AI provider settings for the mobile app: storage and API calls, no UI.
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

import { LOOKS, LookId } from './looks';

export const API = Platform.OS === 'android' ? 'http://10.0.2.2:8000' : 'http://localhost:8000';

/** On phones keys always go to the system's secure storage. In a browser the user chooses. */
export const CAN_FORGET = Platform.OS === 'web';

export interface Provider {
  id: string;
  name: string;
  needs_key: boolean;
  key_url: string | null;
  default_model: string | null;
  custom_base_url: boolean;
  default_base_url: string | null;
  capabilities: { images: boolean; video: boolean; web_search: boolean };
  server_key: boolean;
  server_address: 'this_computer' | 'elsewhere' | null;
  server_model: string | null;
}
export interface Saved { key?: string; model?: string; baseUrl?: string }
export interface Model { id: string; name: string }

// ── Storage ──
// One entry per provider, because secure storage is meant for small values.
const PROVIDER_ENTRY = 'realiserisk-ai-provider';
const entryFor = (provider: string) => `realiserisk-ai-${provider}-settings`;
const SECURE = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
const REMEMBER = 'realiserisk-ai-remember';

export async function remembered(): Promise<boolean> {
  return !CAN_FORGET || localStorage.getItem(REMEMBER) !== null;
}

async function read(name: string): Promise<string | null> {
  if (!CAN_FORGET) return SecureStore.getItemAsync(name, SECURE);
  return ((await remembered()) ? localStorage : sessionStorage).getItem(name);
}

async function write(name: string, value: string): Promise<void> {
  if (!CAN_FORGET) return SecureStore.setItemAsync(name, value, SECURE);
  ((await remembered()) ? localStorage : sessionStorage).setItem(name, value);
}

/** Browser only: keep settings on this device, or forget them when the tab closes. */
export async function setRemember(remember: boolean): Promise<void> {
  if (!CAN_FORGET) return;
  const [from, to] = remember ? [sessionStorage, localStorage] : [localStorage, sessionStorage];
  for (const name of Object.keys(from).filter(n => n.startsWith('realiserisk-ai-') && n !== REMEMBER)) {
    to.setItem(name, from.getItem(name)!);
    from.removeItem(name);
  }
  if (remember) localStorage.setItem(REMEMBER, '1');
  else localStorage.removeItem(REMEMBER);
}

/** One sentence on where keys are kept and who gets them. */
export function storageNote(remember: boolean, receiver: string): string {
  const where = !CAN_FORGET
    ? "Your key is saved in this device's secure storage until you remove it."
    : remember
      ? 'Your key is saved in this browser until you remove it.'
      : 'Your key is kept in this tab and forgotten when you close it.';
  return `${where} It goes to your RealiseRisk backend, which sends it only to ${receiver}.`;
}

// ── Settings ──

/** The chosen provider's id. '' means whatever the backend is set up with. */
export async function selected(): Promise<string> {
  return (await read(PROVIDER_ENTRY)) ?? '';
}

export async function select(provider: string): Promise<void> {
  await write(PROVIDER_ENTRY, provider);
}

export async function load(provider: string): Promise<Saved> {
  return JSON.parse((await read(entryFor(provider))) ?? '{}');
}

/** The chosen provider with its settings, as lib/ui/notice.js wants them. */
export async function chosen(): Promise<{ provider: string; saved: Record<string, Saved> }> {
  const provider = await selected();
  return { provider, saved: provider ? { [provider]: await load(provider) } : {} };
}

/** Save settings for one provider. Fields you leave out stay as they are. */
export async function save(provider: string, fields: Saved): Promise<void> {
  const next = { ...(await load(provider)), ...fields };
  if (next.key) {
    next.key = next.key.trim();
    if (!/^[!-~]*$/.test(next.key)) {
      throw new Error('This key has a space or an unusual character in it. Copy it again.');
    }
  }
  await write(entryFor(provider), JSON.stringify(next));
}

export async function removeKey(provider: string): Promise<void> {
  const { model, baseUrl } = await load(provider);
  await write(entryFor(provider), JSON.stringify({ model, baseUrl }));
}

// Whether claims are looked up without being asked. Not a secret, so a browser always remembers it.
const LOOK_UP_ENTRY = 'realiserisk-look-up';

export async function looksUp(): Promise<boolean> {
  return (CAN_FORGET ? localStorage.getItem(LOOK_UP_ENTRY) : await SecureStore.getItemAsync(LOOK_UP_ENTRY)) !== 'off';
}

export async function setLooksUp(on: boolean): Promise<void> {
  if (CAN_FORGET) localStorage.setItem(LOOK_UP_ENTRY, on ? 'on' : 'off');
  else await SecureStore.setItemAsync(LOOK_UP_ENTRY, on ? 'on' : 'off');
}

// Who the reader agreed to send things to, as lib/ui/notice.js calls them. Another receiver means asking again.
const AGREED_ENTRY = 'realiserisk-agreed';

export async function agreedTo(): Promise<string | null> {
  return CAN_FORGET ? localStorage.getItem(AGREED_ENTRY) : SecureStore.getItemAsync(AGREED_ENTRY);
}

export async function agreeTo(receiver: string): Promise<void> {
  if (CAN_FORGET) localStorage.setItem(AGREED_ENTRY, receiver);
  else await SecureStore.setItemAsync(AGREED_ENTRY, receiver);
}

const LOOK_ENTRY = 'realiserisk-look';

export async function savedLook(): Promise<LookId> {
  const saved = CAN_FORGET ? localStorage.getItem(LOOK_ENTRY) : await SecureStore.getItemAsync(LOOK_ENTRY);
  return LOOKS.find(id => id === saved) ?? LOOKS[0];
}

export async function saveLook(id: LookId): Promise<void> {
  if (CAN_FORGET) localStorage.setItem(LOOK_ENTRY, id);
  else await SecureStore.setItemAsync(LOOK_ENTRY, id);
}

// ── Backend ──

/** Keys only ever travel in these headers, never in a URL or a body. */
function headersFor(provider: string, { key, model, baseUrl }: Saved): Record<string, string> {
  if (!provider) return {};
  return {
    'X-AI-Provider': provider,
    ...(key && { 'X-AI-Key': key }),
    ...(model && { 'X-AI-Model': model }),
    ...(baseUrl && { 'X-AI-Base-Url': baseUrl }),
  };
}

/** Headers to add to every analysis request. */
export async function headers(): Promise<Record<string, string>> {
  const provider = await selected();
  return headersFor(provider, provider ? await load(provider) : {});
}

/** What the AI calls behind one answer used. lib/ui/cost.js puts it into words. */
export interface Usage {
  calls: number;
  input_tokens: number;
  output_tokens: number;
  cost_usd: number | null; // null when the price is not known
  from_earlier: boolean;
}

export class ApiError extends Error {
  constructor(message: string, readonly code?: string, readonly usage?: Usage) {
    super(message);
  }
}

/** Call the backend. Throws an ApiError with a readable message, or the original error if the request was cancelled. */
export async function call(path: string, options?: RequestInit) {
  let res: Response;
  try {
    res = await fetch(API + path, options);
  } catch (e) {
    if (options?.signal?.aborted) throw e;
    throw new ApiError('Could not reach the RealiseRisk backend. Start it, then try again.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const { details, message, code } = data.error ?? {};
    throw new ApiError(details?.error || message || `The backend answered with an error (${res.status}).`, code, details?.usage);
  }
  return data;
}

export async function providers(): Promise<{ default_provider: string | null; providers: Provider[] }> {
  return call('/providers');
}

/** Check a provider's saved key by listing its models. Throws with a readable message. */
export async function test(provider: string): Promise<Model[]> {
  const { key, baseUrl } = await load(provider); // an outdated model should not fail the key check
  return (await call('/providers/test', { method: 'POST', headers: headersFor(provider, { key, baseUrl }) })).models;
}
