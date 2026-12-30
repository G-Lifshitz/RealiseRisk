// Sends what the reader entered to the backend. `settings` is the RealiseRiskSettings object of the app.
// Where its VIDEOS is false, the backend only reads the text of a page and never downloads a video.

/** Backends from before 30 December 2026 don't know `video: false`. Leaving it out could make them download a video. */
function sayIfOld(e) {
  if (!/problem with video/.test(e.message)) throw e;
  throw new Error('Your RealiseRisk backend is older than this extension. Update it, then try again.');
}

/**
 * pageHtml(url): the page as the reader's browser shows it, if this app can see it.
 * The function that comes back runs a check. It calls onText with the text and title of a link as soon as they are known.
 */
export const analyzeWith = (settings, platform, { pageHtml } = {}) => async ({ kind, value, sourceUrl, signal, onText }) => {
  const metadata = { platform, ...(sourceUrl && { url: sourceUrl }) };
  const headers = await settings.headers();
  const post = (path, body) => settings.call(path, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body), signal,
  });
  if (kind === 'image') {
    const body = new FormData();
    body.append('file', value, value.name || 'image.png');
    body.append('metadata', JSON.stringify(metadata));
    return settings.call('/analyze/image', { method: 'POST', headers, body, signal });
  }
  if (kind === 'text') return post('/analyze/text', { text: value, metadata });
  const html = await pageHtml?.(value);
  const link = { url: value, ...(html && { html }), ...(!settings.VIDEOS && { video: false }) };
  const { text, title } = await post('/page', link).catch(sayIfOld); // a page that can't be read stops here, before the AI costs anything
  if (text) onText?.(text, title);
  return post('/analyze/url', { ...link, metadata });
};

/** Compare one claim with other sources. `sourceUrl` is where the claim was found, which can't back itself up. Its `quote` shows which pages only repeat it. */
export const checkWith = settings => async ({ claim, sourceUrl, signal }) => {
  const { claim_id, quote = '', claim_text, claim_type, topic, potential_harm, search_queries = [] } = claim;
  return settings.call('/check', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(await settings.headers()) },
    body: JSON.stringify({
      claim: { claim_id, quote, claim_text, claim_type, topic, potential_harm, search_queries }, source_url: sourceUrl,
    }),
    signal,
  });
};
