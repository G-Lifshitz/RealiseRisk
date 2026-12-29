// Runs checks and keeps the last one of each window, so closing the panel loses nothing. offscreen.js uses it.
// Kept in chrome.storage.session: in memory, only for our own pages, and gone when Chrome closes.

export const keyOf = windowId => `check:${windowId}`;
const INTERRUPTED = 'Chrome stopped this check before it was done. Start it again.';

/**
 * What is kept is { id, since, input, page, result, error, checks, used }.
 * input: { kind, value, name, sourceUrl }, where the value of an image is a data URL. page: { text, title } of a link.
 * checks: claim_id -> { turn, state: 'busy' | 'done' | 'failed', result, message, usage }, what other sources say.
 * used: the `usage` of everything that has ended, so the cost stays the same when the panel is opened again.
 */
export class Keeper {
  #running = new Map(); // window -> { kept, stop }

  /**
   * store: { get, set, remove }. analyze and lookUp do the work. awake(promise) keeps the page open that this runs in.
   * `route`, below, is for them: how to reach the AI provider. It has the key in it, so it is only passed on, never kept.
   */
  constructor({ store, analyze, lookUp, awake = promise => promise }) {
    Object.assign(this, { store, analyze, lookUp, awake });
  }

  /** Check something. The page's HTML is only passed on, never kept. */
  async start(windowId, { id, input, html, route }) {
    await this.stop(windowId);
    const run = { kept: { id, since: Date.now(), input, page: null, result: null, error: null, checks: {}, used: [] }, stop: new AbortController() };
    this.#running.set(windowId, run);
    await this.#save(windowId, run);
    this.awake(this.#analyze(windowId, run, { html, route }));
  }

  async #analyze(windowId, run, passedOn) {
    const { kept, stop } = run;
    try {
      kept.result = await this.analyze({
        ...kept.input,
        ...passedOn,
        signal: stop.signal,
        onText: (text, title) => {
          kept.page = { text, title };
          this.#save(windowId, run);
        },
      });
      kept.used.push(kept.result.usage);
    } catch (e) {
      kept.error = { message: e.message, code: e.code };
    }
    await this.#save(windowId, run);
  }

  /** Compare a claim of the kept result with other sources. Returns which turn it is, because a failed one can be tried again. */
  async check(windowId, { id, claim, route }) {
    const run = await this.#find(windowId);
    if (run?.kept.id !== id) return null;
    const { kept, stop } = run;
    const before = kept.checks[claim.claim_id];
    if (before && before.state !== 'failed') return before.turn;
    const check = { turn: (before?.turn ?? 0) + 1, state: 'busy' };
    kept.checks[claim.claim_id] = check;
    await this.#save(windowId, run);
    this.awake(this.#lookUp(windowId, run, { claim, route }, check));
    return check.turn;
  }

  async #lookUp(windowId, run, what, check) {
    const { kept, stop } = run;
    try {
      const result = await this.lookUp({ ...what, sourceUrl: kept.input.sourceUrl, signal: stop.signal });
      Object.assign(check, { state: 'done', result });
      kept.used.push(result.usage);
    } catch (e) {
      Object.assign(check, { state: 'failed', message: e.message, usage: e.usage });
      if (e.usage) kept.used.push(e.usage); // it can fail after a part was paid for
    }
    await this.#save(windowId, run);
  }

  /** Stop what is running and forget it. */
  async stop(windowId) {
    this.#running.get(windowId)?.stop.abort();
    this.#running.delete(windowId);
    await this.store.remove(keyOf(windowId));
  }

  /** The check of a window. If the page it ran in is gone, nobody waits for its answers any more, so it says that. */
  async #find(windowId) {
    const run = this.#running.get(windowId);
    if (run) return run;
    const kept = await this.store.get(keyOf(windowId));
    if (!kept) return null;
    const found = { kept, stop: new AbortController() };
    this.#running.set(windowId, found);
    if (!kept.result) kept.error ??= { message: INTERRUPTED };
    for (const check of Object.values(kept.checks)) {
      if (check.state === 'busy') Object.assign(check, { state: 'failed', message: INTERRUPTED });
    }
    await this.#save(windowId, found);
    return found;
  }

  /** What to show when the panel opens, or null. */
  open = async windowId => (await this.#find(windowId))?.kept ?? null;

  async #save(windowId, run) {
    if (this.#running.get(windowId) !== run) return; // stopped, or another check took its place
    await this.store.set(keyOf(windowId), run.kept);
  }
}
