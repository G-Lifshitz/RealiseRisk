// Sends what the reader entered to the backend. `settings` is the RiskLensSettings object of the app.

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
