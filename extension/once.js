// Work that is paid for once: the same question gets the answer from before, or the one that is on its way.
// backend/shared.py does this for the backend.
import { untilAborted } from './providers.js';

const KEPT = 'answers';
const MAX_KEPT = 20;
const NOTHING = {
  calls: 0, input_tokens: 0, reused_tokens: 0, output_tokens: 0, searches: 0, cost_usd: 0, from_earlier: true,
};

/** What makes two questions the same, as a short text that says nothing about them. The API key must not be a part of it. */
async function nameOf(question) {
  const bytes = new TextEncoder().encode(JSON.stringify(question));
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), byte => byte.toString(16).padStart(2, '0')).join('');
}

export class Once {
  #running = new Map(); // name -> { outcome, stop, waiting, isTold }
  #kept; // name -> answer, the newest last

  /** store: { get, set }, where the answers are kept. */
  constructor(store) {
    this.store = store;
  }

  /**
   * work(signal) gives an answer: an object, with the `usage` it cost. It stops only when nobody waits for it any more.
   * isWorthKeeping(answer): false for one that should be asked for again.
   * What it cost is told once. Whoever gets the answer after that hears that it cost nothing.
   */
  async run(question, work, { signal, isWorthKeeping = () => true }) {
    const name = await nameOf(question);
    this.#kept ??= this.store.get(KEPT).catch(() => []).then(kept => new Map(kept));
    const kept = await this.#kept;
    for (;;) {
      signal.throwIfAborted();
      if (kept.has(name)) return kept.get(name);
      const current = this.#running.get(name) ?? this.#start(name, work, isWorthKeeping, kept);
      current.waiting += 1;
      try {
        const { answer, error } = await untilAborted(current.outcome, signal);
        if (current.isTold) continue; // it is kept now. If not, ask again: it may have failed because of the other one's key
        current.isTold = true;
        if (error) throw error;
        return answer;
      } finally {
        current.waiting -= 1;
        if (!current.waiting) {
          current.stop.abort();
          this.#end(name, current);
        }
      }
    }
  }

  #start(name, work, isWorthKeeping, kept) {
    const stop = new AbortController();
    const current = { stop, waiting: 0, isTold: false };
    this.#running.set(name, current);
    current.outcome = work(stop.signal).then(answer => {
      if (isWorthKeeping(answer)) this.#keep(name, { ...answer, usage: NOTHING }, kept);
      return { answer };
    }, error => ({ error })).finally(() => this.#end(name, current));
    return current;
  }

  #end(name, current) {
    if (this.#running.get(name) === current) this.#running.delete(name);
  }

  #keep(name, answer, kept) {
    kept.set(name, answer);
    if (kept.size > MAX_KEPT) kept.delete(kept.keys().next().value);
    this.store.set(KEPT, [...kept]).catch(() => {}); // no room is no reason to lose the answer itself
  }
}
