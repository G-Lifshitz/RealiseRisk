// Builds the message for one request: today's facts first, then outside content inside marked data blocks.
// backend/prompts/request.py does the same with the same words, and tests/shared/messages.json tests both.
//
// Everything in a block comes from strangers. The block's ID is random, so a page can't know it and can't close its block.
import prompts from './prompts.json' with { type: 'json' };
import { firstChars, lengthOf, oneLine, strip, toJson, withCommas } from './text.js';

const { wording, source_types: SOURCE_TYPES } = prompts;

/** Fills in the names in braces, once: braces in what is filled in stay as they are. */
const say = (sentence, values) => wording[sentence].replace(/\{(\w+)\}/g, (_, name) => values[name]);

const randomId = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), byte => byte.toString(16).padStart(2, '0')).join('');

/** blocks: [name, text] of everything untrusted. newId: tests set this, to know the message in advance. */
function withBlocks(blocks, facts, task, newId = randomId) {
  let id = newId();
  while (blocks.some(([, text]) => text.includes(id))) id = newId();
  return [
    [say('block_id', { id }), ...facts].join('\n'),
    ...blocks.map(([name, text]) => say('block', { name, id, text })),
    say('end', { task: say(task) }),
  ].join('\n\n');
}

/** Drop empty values and shorten long ones. */
function cleanMetadata(value) {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'object') return firstChars(String(value), 500);
  return Object.fromEntries(Object.entries(value).slice(0, 20)
    .map(([key, child]) => [firstChars(key, 50), cleanMetadata(child)])
    .filter(([, child]) => child && (typeof child === 'string' || Object.keys(child).length)));
}

/** The reader's own date, not the one in Greenwich. */
export function dateToday() {
  const now = new Date();
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(part => String(part).padStart(2, '0')).join('-');
}

const found = isPresent => say((isPresent ?? null) === null ? 'unknown' : isPresent ? 'found' : 'not_found');

/**
 * One piece of content to analyze, and what we know about it:
 * { content, sourceType, metadata, bylinePresent, datePresent, originalLength, signals, today, newId }
 * metadata: texts, or objects of texts. bylinePresent, datePresent: null means that nobody can tell.
 * originalLength: before cutting; 0 means the content is complete.
 */
function requestMessage(request, facts, extraBlocks, task) {
  const { content, sourceType, metadata, originalLength, today = dateToday(), newId } = request;
  const blocks = [[say('metadata'), toJson(cleanMetadata(metadata ?? {}), true)], [say('content'), content], ...extraBlocks];
  return withBlocks(blocks, [
    say('today', { today }),
    say('source', { type: sourceType, meaning: SOURCE_TYPES[sourceType] }),
    originalLength
      ? say('cut', { kept: withCommas(lengthOf(content)), total: withCommas(originalLength) }) : say('complete'),
    ...facts,
  ], task, newId);
}

export function analysisMessage(request) {
  const { sourceType, bylinePresent = null, datePresent = null, signals = [] } = request;
  const facts = [];
  if (['text', 'article', 'social_post'].includes(sourceType)) {
    facts.push(say('page_check', { author: found(bylinePresent), date: found(datePresent) }));
    if (bylinePresent === null || datePresent === null) facts.push(say('about_unknown'));
  }
  if (signals.length) facts.push(say('about_style'));
  // The signals may quote the content.
  return requestMessage(request, facts, signals.length ? [[say('style'), signals.join('\n')]] : [], 'analyze');
}

/** analysis: the first analysis, already with numbered claims. */
export function reviewMessage(request, analysis) {
  // The reviewer can't change the searches, so it doesn't need them.
  const claims = analysis.claims.map(({ search_queries: _, ...claim }) => claim);
  return requestMessage(request, [], [[say('first_analysis'), toJson({ ...analysis, claims })]], 'review');
}

export const retryMessage = (message, problem) => say('retry', { message, problem });

export const searchMessage = (claim, queries) =>
  [say('search_claim', { claim }), ...queries.map(query => say('search_query', { query }))].join('\n');

/** The claim and the pages found for it. sources: { S1: details and text of a page, ... } */
export const readingMessage = (claim, sources, { today = dateToday(), newId } = {}) =>
  withBlocks([[say('claim'), claim], ...Object.entries(sources)], [say('today', { today })], 'read', newId);

/** What the first step saw in an image, as text for the analysis. */
export function imageDescription(image) {
  const line = items => oneLine(items.join('; ')) || wording.image_nothing_seen;
  return say('image', {
    format: line([image.format]),
    scene: line([image.scene]),
    ai_labels: line(image.ai_labels),
    ai_artifacts: line(image.ai_artifacts),
    limits: line(image.limits),
    // Comes last, so text in the image cannot pose as one of the other parts.
    visible_text: strip(image.visible_text) || wording.image_no_text,
  });
}

/** What a reader sees: the content itself, or for images only the text read from the picture. */
export function visibleText(content, sourceType) {
  if (sourceType !== 'image') return content;
  const heading = wording.image_text_heading;
  const at = content.indexOf(heading);
  const text = at < 0 ? '' : strip(content.slice(at + heading.length));
  return text === wording.image_no_text ? '' : text;
}
