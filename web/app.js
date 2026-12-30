// The web app: connects the shared screen in ui/ to the backend.
import { analyzeWith, checkWith } from './ui/api.js';
import { mountProof } from './ui/proof.js';

const settings = RealiseRiskSettings;
const samples = await fetch('samples.json').then(res => res.json()).catch(() => []);

const screen = mountProof(document.getElementById('app'), {
  analyze: analyzeWith(settings, 'web'), lookUp: checkWith(settings), settings, samples,
});

// The landing page shows this one in a frame. Its links open outside it.
if (self !== top) document.head.append(Object.assign(document.createElement('base'), { target: '_blank' }));

// The landing page links to a sample by its name, such as app.html#great-wall.
const wanted = samples.find(sample => `#${sample.id}` === location.hash);
if (wanted) screen.trySample(wanted);
