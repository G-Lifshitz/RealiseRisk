// The web app: connects the shared screen in ui/ to the backend.
import { mountProof } from './ui/proof.js';

const settings = RiskLensSettings;
const samples = await fetch('samples.json').then(res => res.json()).catch(() => []);

async function analyze({ kind, value, signal }) {
  const metadata = { platform: 'web' };
  const headers = await settings.headers();
  if (kind === 'image') {
    const body = new FormData();
    body.append('file', value, value.name);
    body.append('metadata', JSON.stringify(metadata));
    return settings.call('/analyze/image', { method: 'POST', headers, body, signal });
  }
  return settings.call(`/analyze/${kind}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ [kind]: value, metadata }),
    signal,
  });
}

mountProof(document.getElementById('app'), { analyze, settings, samples });
