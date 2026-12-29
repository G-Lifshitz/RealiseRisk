// Asks the AI model for one step of a check, and adds up what the whole check used.
import prompts from './prompts.json' with { type: 'json' };
import { ask, ProviderError } from './providers.js';

/** Asks the model, and adds up what that used. ai: { provider, key, model, signal, timeoutMs } for ask() in providers.js. */
function caller(ai) {
  const used = {
    calls: 0, input_tokens: 0, reused_tokens: 0, output_tokens: 0, searches: 0, cost_usd: 0, from_earlier: false,
  };
  const count = usage => {
    if (!usage) return;
    for (const name of ['calls', 'input_tokens', 'reused_tokens', 'output_tokens']) used[name] += usage[name];
    used.cost_usd = used.cost_usd === null || usage.cost_usd === null ? null : used.cost_usd + usage.cost_usd;
  };
  return {
    used,
    /** step: analysis, review, image or sources. Returns { answer, text }, with a null answer when the text is not JSON. */
    async call(step, text, options) {
      try {
        const reply = await ask({
          ...ai, instructions: prompts.instructions[step], schema: prompts.formats[step].ask, text, keepText: true, ...options,
        });
        count(reply.usage);
        return reply;
      } catch (e) {
        count(e.usage);
        throw e;
      }
    },
  };
}

/** Runs a check. If it fails, the error says what the whole check used, because the calls before it were paid for. */
export async function withUsage(ai, work) {
  const { used, call } = caller(ai);
  try {
    return { ...await work(call), usage: used };
  } catch (e) {
    if (e instanceof ProviderError) e.usage = used;
    throw e;
  }
}
