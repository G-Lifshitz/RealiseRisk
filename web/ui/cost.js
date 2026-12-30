// What a check cost, in words that fit on one line of a narrow receipt. No DOM in here.

const dollars = cost => (cost < 0.01 ? '<$0.01' : `$${cost.toFixed(2)}`);

/**
 * usages: the `usage` of the analysis and of every look-up that has ended. isBusy: more look-ups are still running.
 * free: what costs nothing, when a call did.
 * Returns { label, amount }, or null if the backend didn't say what one of them used.
 */
export function costLine(usages, isBusy = false, free = 'local model') {
  if (!usages.length || !usages.every(Boolean)) return null;
  const sum = name => usages.reduce((total, usage) => total + usage[name], 0);
  if (!sum('calls')) {
    return { label: usages.some(usage => usage.from_earlier) ? 'AI cost, saved check' : 'AI cost', amount: 'none' };
  }
  // Never guess: without a price for every call, show tokens.
  if (usages.some(usage => usage.cost_usd === null)) {
    const tokens = sum('input_tokens') + sum('output_tokens');
    return { label: isBusy ? 'AI tokens so far' : 'AI tokens used', amount: tokens.toLocaleString('en-US') };
  }
  const cost = sum('cost_usd');
  if (!cost) return { label: `AI cost, ${free}`, amount: 'none' };
  return { label: isBusy ? 'Est. AI cost so far' : 'Estimated AI cost', amount: dollars(cost) };
}
