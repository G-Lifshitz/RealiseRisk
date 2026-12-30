// A hidden page that reads pages and runs the checks, so they go on when the panel is closed. It is not the worker, because
// that has no DOM to read a page with, and Chrome ends it when an answer takes over 30 seconds. Chrome sets no time limit
// for this page. background.js opens it when there is something to do, and it closes itself when nothing runs any more.
//
// Of Chrome's functions it only has messages, so the worker keeps things in chrome.storage.session for it, and sends the key
// along with each check.
import { analyzeDirectly, lookUpDirectly, refuseVideos } from './direct.js';
import { Keeper } from './keeper.js';
import { Once } from './once.js';
import { analyzeWith, checkWith } from './ui/api.js';

const REST_MS = 30_000;

/** Ask the worker for something in its storage. */
const stored = what => async (key, value) => {
  const { value: found, error } = await chrome.runtime.sendMessage({ store: what, key, value });
  if (error) throw new Error(error);
  return found;
};
const store = { get: stored('get'), set: stored('set'), remove: stored('remove') };

let running = 0;
let isClosed = false;
let closing;

/** Keeps this page open until `promise` has ended. */
async function awake(promise) {
  running += 1;
  clearTimeout(closing);
  try {
    return await promise;
  } finally {
    running -= 1;
    if (!running) {
      closing = setTimeout(() => {
        isClosed = true;
        window.close();
      }, REST_MS);
    }
  }
}

const once = new Once(store);
const [analyzeHere, lookUpHere] = [analyzeDirectly(once), lookUpDirectly(once)];
const backendWith = headers => ({ ...RealiseRiskSettings, headers: async () => headers });

/** route: { ai } to go straight to the provider, or { headers } to go by way of the backend. See settings.js. */
const keeper = new Keeper({
  awake,
  store,
  async analyze({ route, html, ...input }) {
    refuseVideos(input);
    if (!route.headers) return analyzeHere({ ...input, html, ai: route.ai });
    if (input.kind === 'image') {
      const blob = await (await fetch(input.value)).blob();
      input.value = new File([blob], input.name, { type: blob.type });
    }
    return analyzeWith(backendWith(route.headers), 'extension', { pageHtml: () => html })(input);
  },
  lookUp: ({ route, ...rest }) => (route.headers ? checkWith(backendWith(route.headers))(rest) : lookUpHere({ ...rest, ai: route.ai })),
});

/** What the panel asks for, passed on by the worker: { do: 'open' | 'start' | 'check' | 'stop', windowId, ... } */
chrome.runtime.onMessage.addListener((message, sender, answer) => {
  if (sender.id !== chrome.runtime.id || message.to !== 'offscreen' || isClosed) return false;
  const { do: what, windowId, ...rest } = message;
  awake(keeper[what](windowId, rest)).then(value => answer({ value }), e => answer({ error: e.message }));
  return true; // the answer comes later
});
