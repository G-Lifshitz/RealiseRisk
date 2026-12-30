// Runs a check without the backend: with the reader's own key, straight from the extension to the AI provider.
import { analyzeImage, analyzePage, analyzeText } from './analysis.js';
import { checkClaim } from './lookup.js';
import { ProviderError } from './providers.js';
import { readPage } from './reader.js';

// The store doesn't allow extensions that help to download videos, so ours refuses them, also with the backend.
const VIDEOS = ['tiktok.com', 'youtube.com', 'youtu.be', 'fb.watch', 'twitch.tv', 'vimeo.com'];
const MAY_HAVE_VIDEOS = ['instagram.com', 'facebook.com', 'reddit.com'];
const X = ['twitter.com', 'x.com'];

const isOn = (url, sites) => {
  const hostname = URL.canParse(url) ? new URL(url).hostname.replace(/\.$/, '') : '';
  return sites.some(site => hostname === site || hostname.endsWith(`.${site}`));
};
const cannotRead = message => new ProviderError('extraction_failed', message);

/** Fails for a link to a video. For checks with and without the backend. */
export function refuseVideos({ kind, value }) {
  if ((kind === 'page' || kind === 'url') && isOn(value, VIDEOS)) {
    throw cannotRead('RealiseRisk can\u2019t check videos in Chrome. Check this one in the RealiseRisk web app, or paste what is '
      + 'said in it as text.');
  }
}

/** The text of the page the reader is on. Costs nothing. */
function read({ kind, value: url, html }) {
  if (!html && kind === 'url') {
    throw cannotRead('RealiseRisk can\u2019t open a link by itself. Open that page, click the RealiseRisk button in '
      + 'Chrome\u2019s toolbar and check it there.');
  }
  // There, a post is surrounded by other people's posts.
  if (isOn(url, X)) throw cannotRead('Posts on X can\u2019t be told apart on the page. Select the text of the post and check that.');
  if (!html) {
    throw cannotRead('This page could not be read. Reload it, click the RealiseRisk button in Chrome\u2019s toolbar and '
      + 'try again, or paste the text.');
  }
  const page = readPage(html);
  if (!page.text) throw cannotRead('There is too little text on this page to check. Try pasting the text instead.');
  return page;
}

async function fileOf({ value, name }) {
  const blob = await (await fetch(value)).blob();
  return new File([blob], name, { type: blob.type });
}

/** Without a usable answer it should be possible to try again. One that says "unknown" would only cost the same again. */
const isUsable = result => result.overall_risk.level !== 'unknown' || Boolean(result.ai_generated);

function ready(ai) {
  if (!ai) throw new ProviderError('not_configured', 'No AI provider is set up yet. Open Settings and add an API key.');
  return [ai.provider, ai.model];
}

/**
 * once: a Once, so the same check is not paid for twice.
 * The function that comes back takes what keeper.js keeps as `input`, the `html` of a page, and ai: { provider, key, model }.
 */
export const analyzeDirectly = once => async ({ kind, value, name, sourceUrl, html, ai, signal, onText }) => {
  const to = ready(ai);
  const metadata = { platform: 'extension', ...(sourceUrl && { url: sourceUrl }) };
  const run = (question, work) => once.run([...to, ...question], stop => work({ ...ai, signal: stop }), {
    signal, isWorthKeeping: isUsable,
  });

  if (kind === 'text') return run(['text', value, metadata], own => analyzeText({ text: value, metadata, ai: own }));
  if (kind === 'image') {
    return run(['image', value, metadata], async own => analyzeImage({
      image: await fileOf({ value, name }), filename: name, metadata, ai: own,
      // Kept apart: if the analysis fails, trying again should not pay for the description again.
      remember: async describe => (await once.run([...to, 'description', value], async () => ({ text: await describe() }), own)).text,
    }));
  }
  const page = read({ kind, value, html });
  onText(page.text, page.title);
  if (isOn(value, MAY_HAVE_VIDEOS)) {
    metadata.note = 'Only the page text was read. Any video on the page was not transcribed.';
  }
  return run(['page', page, metadata], own => analyzePage({ ...page, url: value, metadata, ai: own }));
};

/** Finding nothing may be a passing problem. If every search worked and the AI read the pages, asking again only costs again. */
const isSettled = ({ evidence, pages_read: read, limits }) => evidence.length > 0
  || (read > 0 && !limits.some(limit => limit.startsWith('This search failed: ')));

/** Compare a claim with other sources, as `lookUp` of keeper.js. */
export const lookUpDirectly = once => async ({ claim, sourceUrl, ai, signal }) => {
  const { claim_id, ...about } = claim;
  const result = await once.run([...ready(ai), 'claim', about, sourceUrl ?? null],
    stop => checkClaim({ claim, sourceUrl, ai: { ...ai, signal: stop }, signal: stop }),
    { signal, isWorthKeeping: isSettled });
  return { ...result, claim_id };
};
