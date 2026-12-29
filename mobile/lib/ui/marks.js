// Turns an API result into marks on the source text, and into plain words. No DOM in here.
import { findingLabel, ratingAfter } from './checks.js';
import { finderFor } from './words.js';

const TYPE = {
  verifiable_fact: 'Checkable fact',
  causal_claim: 'Cause and effect',
  numerical_claim: 'Number',
  quote_claim: 'Reported quote',
  identity_claim: 'Claim about who someone is',
  medical_claim: 'Medical claim',
  legal_claim: 'Legal claim',
  financial_claim: 'Money claim',
  prediction: 'Prediction',
  opinion_or_value: 'Opinion',
  call_to_action: 'Call to act',
  other: 'Other claim',
};
const AI_VERDICT = {
  likely_ai: 'Probably made with AI',
  possibly_ai: 'Possibly made with AI',
  unclear: 'Unclear',
  likely_human: 'Probably made by a person',
};
const SOURCES = {
  none: 'No sources cited',
  weak: 'Weakly sourced',
  moderate: 'Some sources named',
  strong: 'Well sourced',
  unknown: 'Sourcing unknown',
};
const CUE_NAME = {
  language_cues: 'Loaded wording',
  structure_cues: 'Framing',
  source_cues: 'Vague authority',
  media_cues: 'Picture or chart',
  engagement_cues: 'Push to act',
};
const LEVEL = { high: 'High', medium: 'Medium', low: 'Low' };

export const typeLabel = claim => TYPE[claim.claim_type] || TYPE.other;
export const levelLabel = level => LEVEL[level] || 'Unknown';
export const headline = risk => (LEVEL[risk.level] ? `${LEVEL[risk.level]} risk` : 'Not rated');
/**
 * What to know about the rating, if anything. The API's `confidence` is not shown: it says how likely another reviewer is to
 * choose the same level, and "94% confident" reads as the chance of being right.
 */
export const ratingNote = risk => (risk.raised ? 'Raised after sources disputed a claim' : LEVEL[risk.level] ? '' : 'Not enough to go on');

/** One sentence on how much work a claim is to check. */
export function checkLine(claim) {
  const effort = { high: 'Easy to check', medium: 'Takes some work to check', low: 'Hard to check' };
  const age = { high: ', and the answer may change soon', medium: ', and the answer may change', low: '' };
  return `${effort[claim.checkability]}${age[claim.time_sensitivity]}.`;
}

/** Quoted passages in a signal such as: Urgency to share: "before it gets deleted" */
function quotedParts(signal) {
  const parts = signal.matchAll(/"([^"]+)"|\u201c([^\u201d]+)\u201d|(?<=^|[\s:(])'([^']+)'(?=$|[\s,.;)])/g);
  return [...parts].map(m => (m[1] || m[2] || m[3]).trim());
}

/** The name in front of the first quote, or a general one when the signal is written some other way. */
function cueName(signal, field) {
  const name = signal.split(/["\u201c]/)[0].replace(/[\s:,(]+$/, '');
  return name && name.length <= 40 && name !== signal ? name : CUE_NAME[field];
}

/**
 * Place everything in a result on its source text.
 * marks: passages in reading order that never overlap, each { key, kind: 'claim' | 'pressure' | 'ai', type, start, end, ... }.
 * loose: claims that have no passage of their own, for example in a picture without words.
 */
export function buildDoc(text, result) {
  const find = finderFor(text);
  const placed = [];
  const loose = [];
  const claims = result.claims.map((claim, i) => {
    const at = claim.quote ? find(claim.quote) : null;
    return { ...claim, kind: 'claim', type: claim.potential_harm, key: `C${i}`, also: [], start: at?.[0], end: at?.[1] };
  });
  let taken = 0;
  for (const claim of claims.filter(c => c.end).sort((a, b) => a.start - b.start || b.end - a.end)) {
    let start = Math.max(claim.start, taken);
    while (start < claim.end && /[\s,;.]/.test(text[start])) start++;
    if (claim.end - start < 3) continue; // another claim covers this passage
    placed.push({ ...claim, start });
    taken = claim.end;
  }
  const isPlaced = new Set(placed.map(c => c.key));
  loose.push(...claims.filter(c => !isPlaced.has(c.key)));
  [...placed, ...loose].forEach((claim, i) => { claim.number = i + 1; });

  const marks = [...placed];
  const addCue = (kind, name, detail, passage) => {
    const at = passage.length > 2 && find(passage);
    if (!at) return;
    const [start, end] = at;
    const over = marks.filter(m => start < m.end && end > m.start);
    const claim = over.find(m => m.kind === 'claim');
    if (claim && kind === 'pressure' && !claim.also.includes(detail)) claim.also.push(detail);
    if (!over.length) marks.push({ key: `Q${marks.length}`, kind, type: kind, name, detail, start, end });
  };
  for (const [field, signals] of Object.entries(result.manipulation_signals)) {
    for (const signal of signals) {
      for (const passage of quotedParts(signal)) addCue('pressure', cueName(signal, field), signal, passage);
    }
  }
  const ai = result.ai_generated;
  if (ai && (ai.verdict === 'likely_ai' || ai.verdict === 'possibly_ai')) {
    for (const signal of ai.signals) {
      for (const passage of quotedParts(signal)) addCue('ai', 'Often seen in AI text', signal, passage);
    }
  }
  marks.sort((a, b) => a.start - b.start);
  return { text, result, marks, loose, claims: [...placed, ...loose], checks: new Map() };
}

/** Says how much of a long text was checked. Spaces around a text don't count as something that was left out. */
export const cutNote = (checked, whole) => (checked && whole - checked > 20
  ? `Only the start was checked: ${checked.toLocaleString('en')} of ${whole.toLocaleString('en')} characters.` : '');

/** What a reader would expect to find and doesn't. Only for content where it can be told. */
export function missingFrom(doc, kind) {
  const { result, isExcerpt } = doc;
  if (result.overall_risk.level === 'unknown' || kind === 'image') return [];
  const facts = result.transparency;
  return [
    // Part of a page doesn't have to repeat who wrote it and when. null means that nobody can tell.
    !isExcerpt && facts.byline_present === false && 'no author',
    !isExcerpt && facts.date_present === false && 'no date',
    facts.primary_sources_cited === 'none' && 'no source',
  ].filter(Boolean);
}

/** Such as "Author named, no date found". Says nothing about what nobody can tell. */
function authorAndDate({ byline_present: author, date_present: date }) {
  const known = [
    author !== null && (author ? 'author named' : 'no author found'), date !== null && (date ? 'dated' : 'no date found'),
  ].filter(Boolean).join(', ');
  return known.charAt(0).toUpperCase() + known.slice(1);
}

/** The claims that raised the rating after they were looked up. `checks` are the look-ups by the claim's key. */
function reasonsToRaise({ result, claims }, checks) {
  const risk = ratingAfter(result.overall_risk, [...checks.values()]);
  if (!risk.raised) return [];
  return claims.filter(claim => checks.get(claim.key)?.result?.minimum_risk === risk.level)
    .map(claim => `Claim ${claim.number}: ${findingLabel(checks.get(claim.key).result).toLowerCase()}. ${claim.claim_text}`);
}

/** Everything that is about the whole text and not one passage, as { title, answer, items }. */
export function factsFor(doc, checks = doc.checks) {
  const { result } = doc;
  const signals = result.manipulation_signals;
  const pressure = [signals.language_cues, signals.structure_cues, signals.engagement_cues, signals.media_cues].flat();
  const facts = result.transparency;
  const ai = result.ai_generated;
  // The API calls claims C1, C2 by importance. On screen they are numbered in reading order.
  const numbers = Object.fromEntries(doc.claims.map(c => [c.claim_id, c.number]));
  const notes = result.notes.replace(/\bC\d+\b/g, id => (numbers[id] ? `Claim ${numbers[id]}` : 'A claim'));

  return [
    { title: 'Why this rating', items: [...reasonsToRaise(doc, checks), ...result.overall_risk.rationale] },
    {
      title: 'Pressure on the reader',
      answer: pressure.length ? `${pressure.length} ${pressure.length === 1 ? 'sign' : 'signs'}` : 'None found',
      items: pressure,
    },
    {
      title: 'Who, when and sources',
      answer: doc.isExcerpt ? 'Only the selected text was checked'
        : authorAndDate(facts),
      items: [SOURCES[facts.primary_sources_cited], ...facts.evidence_quality_notes, ...signals.source_cues],
    },
    ai && { title: 'Made with AI?', answer: AI_VERDICT[ai.verdict], items: ai.signals },
    { title: 'What this could not check', items: result.uncertainty_and_limits },
    { title: 'Notes', items: notes.split('\n').filter(Boolean) },
  ].filter(section => section && (section.answer || section.items.length));
}
