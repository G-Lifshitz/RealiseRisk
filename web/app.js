// The web app: connects the shared screen in ui/ to the backend.
import { analyzeWith, checkWith } from './ui/api.js';
import { mountProof } from './ui/proof.js';

const settings = RealiseRiskSettings;
const samples = await fetch('samples.json').then(res => res.json()).catch(() => []);

mountProof(document.getElementById('app'), {
  analyze: analyzeWith(settings, 'web'), lookUp: checkWith(settings), settings, samples,
});
