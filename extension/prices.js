// What a call to Claude costs. backend/providers/usage.py does the same, and prices.json is a copy of its prices.
import PRICES from './prices.json' with { type: 'json' };

const MILLION = 1_000_000;
const searchesIn = usage => usage.server_tool_use?.web_search_requests || 0;

function tokensCost(fullName, usage) {
  const model = fullName.replace(/-\d{8}$/, ''); // some names end in a date
  if (!Object.hasOwn(PRICES.tokens, model)) return null;
  const [fresh, cached, stored] = ['input_tokens', 'cache_read_input_tokens', 'cache_creation_input_tokens']
    .map(name => usage[name] || 0);
  const [longFrom, longPrices] = PRICES.long[model] ?? [Infinity];
  const [input, output, reading, storing] = fresh + cached + stored > longFrom ? longPrices : PRICES.tokens[model];
  return (fresh * input + (usage.output_tokens || 0) * output + cached * reading + stored * storing) / MILLION;
}

/** The price of one call in dollars, from the `usage` in Claude's answer. Null for models without a known price. */
export function costOf(model, usage) {
  const searches = searchesIn(usage) * PRICES.search;
  const attempts = Array.isArray(usage.iterations) ? usage.iterations.filter(Boolean) : [];
  if (attempts.some(attempt => attempt.type === 'fallback_message')) {
    // Another model took over after a refusal. Each attempt has its own price. A refusal is not always billed, and the
    // answer doesn't say so clearly, so this can be a little too high.
    const costs = attempts.map(attempt => tokensCost(attempt.model || model, attempt));
    return costs.includes(null) ? null : costs.reduce((sum, cost) => sum + cost, 0) + searches;
  }
  const cost = tokensCost(model, usage);
  return cost === null ? null : cost + searches;
}
