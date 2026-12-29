// Analyzes content without the backend: analyze, check the quotes, review. The same steps, words and result as
// backend/analysis.py, which tests/shared/ keeps that way. Nothing in the interface uses this file yet.
//
// AI calls per check, which people pay for: 2 normally, 3 at most (one retry when the first answer is unusable), 1 when
// there was nothing to assess, 0 for blank content. An image needs one more, for its description.
import { readAnswer } from './answers.js';
import { bylineIn } from './bylines.js';
import { analysisMessage, imageDescription, retryMessage, reviewMessage, visibleText } from './messages.js';
import prompts from './prompts.json' with { type: 'json' };
import { ask, ProviderError } from './providers.js';
import { quoteFinder } from './quotes.js';
import { styleSignals } from './style.js';
import { lengthOf, SPACE, strip, withCommas } from './text.js';

// About 4,000 English words or 6,000 tokens, which covers most articles. The content is sent twice.
const MAX_CONTENT_CHARS = 24_000;
const SOCIAL = ['twitter.com', 'x.com', 'instagram.com', 'facebook.com', 'reddit.com', 'threads.net', 'bsky.app'];

// ── AI calls ──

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
    /** step: analysis, review or image. Returns { answer, text }, with a null answer when the text is not JSON. */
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
async function withUsage(ai, work) {
  const { used, call } = caller(ai);
  try {
    return { ...await work(call), usage: used };
  } catch (e) {
    if (e instanceof ProviderError) e.usage = used;
    throw e;
  }
}

// ── Steps ──

/** The start of `text`, at most `limit` characters, ending at a sentence or at least a word if possible. */
export function cutAtSentence(text, limit) {
  const chars = [...text];
  if (chars.length <= limit) return text;
  const from = Math.floor((limit * 4) / 5);
  const start = chars.slice(0, from).join('');
  const rest = chars.slice(from, limit).join('');
  const ends = [...rest.matchAll(new RegExp(`[.!?\\u2026]["'\\u201d\\u2019)\\]]*(?=[${SPACE}])|[\\u3002\\uff01\\uff1f\\u061f\\u0964]|\\n`, 'g'))];
  const end = ends.length ? ends.at(-1).index + ends.at(-1)[0].length : rest.lastIndexOf(' ');
  return (start + (end < 0 ? rest : rest.slice(0, end))).replace(new RegExp(`[${SPACE}]+$`), '');
}

/**
 * Replace each quote with the exact source text, and drop claims that are not in the source.
 * Image claims are kept without a quote, because a picture can make a claim without words.
 */
export function groundClaims(claims, content, sourceType) {
  const find = quoteFinder(visibleText(content, sourceType));
  return claims
    .map(claim => ({ ...claim, quote: find(claim.quote) || find(claim.claim_text) || '' }))
    .filter(claim => claim.quote || sourceType === 'image');
}

/** Returns { analysis, note }: the analysis with numbered claims, or null, and a note about dropped claims or what went wrong. */
async function firstAnalysis(call, request) {
  const message = analysisMessage(request);
  let text = message;
  let inWords = false;
  let problem;
  for (let tries = 0; tries < 2; tries++) {
    const { answer } = await call('analysis', text, { inWords });
    const { value: analysis, problem: wrong } = readAnswer('analysis', answer);
    if (analysis) {
      const claims = groundClaims(analysis.claims, request.content, request.sourceType);
      if (claims.length || !analysis.claims.length) {
        const isShorter = claims.length < analysis.claims.length;
        analysis.claims = claims.map((claim, i) => ({ ...claim, claim_id: `C${i + 1}` }));
        return { analysis, note: isShorter ? 'Some possible claims were left out because they did not match the source.' : '' };
      }
    }
    problem = wrong ?? 'None of the claim quotes occur in the content. Copy each quote exactly from the content block.';
    text = retryMessage(message, problem);
    inWords = !answer; // a model that ignored the format may keep to it when it is described
  }
  return { analysis: null, note: problem };
}

const IS_ABOUT_FIRST_READER = /\bfirst reader\b/i; // what the review instructions call the first pass

/**
 * Models sometimes explain what the first reader got wrong, which means nothing to people who read the report. Of
 * "The first reader rated this as medium, but it is satire." this keeps "It is satire."
 */
function aboutTheContent(reason) {
  return strip(reason).split(new RegExp(`(?<=[.!?])[${SPACE}]+`)).map(sentence => {
    if (!IS_ABOUT_FIRST_READER.test(sentence)) return sentence;
    const turn = /[,;]? (?:but|however),? /.exec(sentence);
    const parts = turn ? [sentence.slice(0, turn.index), sentence.slice(turn.index + turn[0].length)] : [sentence];
    return parts.find(part => !IS_ABOUT_FIRST_READER.test(part)) ?? '';
  }).filter(Boolean).map(sentence => {
    const [first] = sentence;
    return first.toUpperCase() + sentence.slice(first.length);
  }).join(' ');
}

/** The result with the reviewer's corrections. Unknown claim ids and unexplained rating changes are ignored. */
export function applyReview(result, review) {
  const rationale = review.rationale.map(aboutTheContent).filter(Boolean);
  const corrections = new Map(review.corrections.map(fix => [fix.claim_id, fix]));
  const changes = [];
  const claims = [];
  for (const claim of result.claims) {
    const fix = corrections.get(claim.claim_id);
    if (!fix) {
      claims.push(claim);
      continue;
    }
    const reason = aboutTheContent(fix.reason);
    changes.push(`${claim.claim_id} ${fix.action}d${reason ? `: ${reason}` : '.'}`);
    if (fix.action === 'remove') continue;
    const kept = name => claim[name].filter(item => !fix.remove_items.includes(item));
    const signals = kept('risk_signals');
    claims.push({
      ...claim,
      claim_text: strip(fix.claim_text) || claim.claim_text,
      risk_signals: [...signals, ...fix.add_risk_signals.filter(signal => !signals.includes(signal))],
      missing_context: kept('missing_context'),
      recommended_verification_steps: kept('recommended_verification_steps'),
    });
  }
  const reviewed = {
    ...result,
    claims,
    notes: changes.length ? [result.notes, `Second check: ${changes.join(' ')}`].filter(Boolean).join('\n') : result.notes,
    summary: strip(review.summary) || result.summary,
  };

  const risk = result.overall_risk;
  const lower = Math.min(risk.confidence, review.confidence);
  if (review.risk_level !== risk.level && !rationale.length) {
    return { ...reviewed, overall_risk: { ...risk, confidence: lower } };
  }
  if ([review.risk_level, risk.level].sort().join() === 'high,low') {
    // Opposite ratings mean the content is hard to judge, or that it misled one of the two passes.
    return {
      ...reviewed,
      overall_risk: {
        level: 'medium', confidence: Math.min(lower, 0.5), rationale: [...risk.rationale.slice(0, 2), ...rationale.slice(0, 2)],
      },
      uncertainty_and_limits: [
        'Two checks of this content disagreed strongly. Treat the rating as tentative.', ...result.uncertainty_and_limits,
      ],
    };
  }
  return {
    ...reviewed,
    overall_risk: {
      level: review.risk_level, confidence: review.confidence, rationale: rationale.length ? rationale : risk.rationale,
    },
  };
}

/** Returns the review, or null if it failed: the first answer is already paid for, so it is kept. */
async function secondCheck(call, request, analysis) {
  try {
    const { answer } = await call('review', reviewMessage(request, analysis));
    return readAnswer('review', answer).value ?? null;
  } catch (e) {
    if (e instanceof ProviderError) return null;
    throw e; // the reader cancelled
  }
}

function unknownResult({ bylinePresent, datePresent }, reason, notes = '') {
  return {
    summary: 'This content could not be analyzed.',
    overall_risk: { level: 'unknown', confidence: 0, rationale: [reason] },
    claims: [],
    manipulation_signals: { language_cues: [], structure_cues: [], source_cues: [], media_cues: [], engagement_cues: [] },
    transparency: {
      primary_sources_cited: 'unknown', evidence_quality_notes: [], byline_present: bylinePresent, date_present: datePresent,
    },
    uncertainty_and_limits: ['No assessment was made. This says nothing about whether the content is reliable.'],
    notes,
    ai_generated: null,
    source_text: null,
  };
}

/** content: { content, sourceType, metadata, bylinePresent, datePresent, signals } */
async function analyze(call, { content: original, signals = [], bylinePresent = null, datePresent = null, ...about }) {
  const found = { bylinePresent, datePresent };
  const fullText = strip(original);
  if (!fullText) return unknownResult(found, 'There was no text to analyze.');
  const content = cutAtSentence(fullText, MAX_CONTENT_CHARS);
  const isCut = content.length < fullText.length;
  const request = { ...about, ...found, content, signals, originalLength: isCut ? lengthOf(fullText) : 0 };

  const { analysis, note } = await firstAnalysis(call, request);
  if (!analysis) {
    return unknownResult(found, 'The AI model did not return a usable answer. Try again or pick another model.', note);
  }
  let result = {
    ...analysis,
    transparency: { ...analysis.transparency, byline_present: bylinePresent, date_present: datePresent },
    source_text: visibleText(content, request.sourceType),
  };

  const limits = note ? [note] : [];
  if (isCut) {
    const [kept, total] = [lengthOf(content), request.originalLength].map(withCommas);
    limits.unshift(`Only the first ${kept} of ${total} characters were analyzed.`);
  }
  if (result.claims.length || result.overall_risk.level !== 'unknown') {
    const review = await secondCheck(call, request, analysis);
    if (review) result = applyReview(result, review);
    else limits.push('The second check failed, so this result was checked only once.');
  }

  const { ai_generated: ai } = result;
  return {
    ...result,
    uncertainty_and_limits: [...limits, ...result.uncertainty_and_limits],
    ai_generated: { ...ai, signals: [...signals, ...ai.signals.filter(signal => !signals.includes(signal))] },
  };
}

// ── What the interface calls ──
//
// All three return what the backend's /analyze answers with, `usage` included. They throw a ProviderError with a `usage` when
// the AI provider fails, and an AbortError when `ai.signal` stops them. ai: { provider, key, model, signal }, see providers.js.

/** Text that someone pasted. metadata: more to tell the model, as texts. */
export const analyzeText = ({ text, metadata, ai }) => withUsage(ai, call => analyze(call, {
  content: text, sourceType: 'text', metadata, ...bylineIn(text), signals: styleSignals(text),
}));

function isSocial(url) {
  const host = URL.canParse(url) ? new URL(url).hostname.replace(/\.$/, '') : '';
  return SOCIAL.some(site => host === site || host.endsWith(`.${site}`));
}

/** The text of a page. bylinePresent, datePresent: true, false, or null when nobody can tell. */
export function analyzePage({ text, url, title = null, bylinePresent = null, datePresent = null, metadata, ai }) {
  const isPost = isSocial(url);
  return withUsage(ai, call => analyze(call, {
    content: text,
    sourceType: isPost ? 'social_post' : 'article',
    metadata: { ...metadata, url, extraction: { title } },
    // Every post has an author and a date, so not finding them only means that we can't read them.
    bylinePresent: isPost ? bylinePresent || null : bylinePresent,
    datePresent: isPost ? datePresent || null : datePresent,
    signals: styleSignals(text),
  }));
}

async function describeImage(call, image) {
  const { answer, text } = await call('image', prompts.wording.image_question, { image });
  const { value } = readAnswer('image', answer);
  // A plain-text description is still useful, and asking again would cost another call.
  const isEmpty = value && !strip(value.scene) && !strip(value.visible_text);
  const description = isEmpty ? '' : value ? imageDescription(value) : strip(text);
  if (description) return description;
  throw new ProviderError('vision_failed', 'The AI model could not make out anything in this image. '
    + 'Try a sharper one, or pick another model in Settings.');
}

/** image: a Blob or File. */
export const analyzeImage = ({ image, filename = image.name, metadata, ai }) => withUsage(ai, async call => analyze(call, {
  content: await describeImage(call, image),
  sourceType: 'image',
  metadata: { ...metadata, source: 'image', filename },
}));
