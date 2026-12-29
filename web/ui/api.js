// Sends what the reader entered to the backend. `settings` is the RealiseRiskSettings object of the app.

export const analyzeWith = (settings, platform) => async ({ kind, value, signal }) => {
  const metadata = { platform };
  const headers = await settings.headers();
  if (kind === 'image') {
    const body = new FormData();
    body.append('file', value, value.name || 'image.png');
    body.append('metadata', JSON.stringify(metadata));
    return settings.call('/analyze/image', { method: 'POST', headers, body, signal });
  }
  return settings.call(`/analyze/${kind}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ [kind]: value, metadata }),
    signal,
  });
};

/** Compare one claim with other sources. `sourceUrl` is where the claim was found, which can't back itself up. */
export const checkWith = settings => async ({ claim, sourceUrl, signal }) => {
  const { claim_id, claim_text, claim_type, topic, potential_harm, search_queries = [] } = claim;
  return settings.call('/check', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(await settings.headers()) },
    body: JSON.stringify({
      claim: { claim_id, claim_text, claim_type, topic, potential_harm, search_queries }, source_url: sourceUrl,
    }),
    signal,
  });
};
