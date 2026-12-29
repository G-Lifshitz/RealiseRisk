import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { buildDoc, cutNote, factsFor, missingFrom, ratingNote } from '../../web/ui/marks.js';
import { hash, rng, strokesFor } from '../../web/ui/pen.js';

const samples = JSON.parse(readFileSync(new URL('../../web/samples.json', import.meta.url)));
const sample = id => structuredClone(samples.find(s => s.id === id));
const claim = (quote, extra = {}) => ({ ...sample('health-hoax').result.claims[0], quote, claim_text: quote, ...extra });
const withClaims = (text, ...claims) => {
  const { result } = sample('local-news');
  return buildDoc(text, { ...result, claims });
};
const passages = doc => doc.marks.map(m => doc.text.slice(m.start, m.end));

for (const { id, text, result } of samples) {
  test(`${id}: every claim is marked, in order, without overlaps`, () => {
    const doc = buildDoc(text, result);
    assert.equal(doc.loose.length, 0);
    assert.equal(doc.marks.filter(m => m.kind === 'claim').length, result.claims.length);
    doc.marks.slice(1).forEach((mark, i) => assert.ok(mark.start >= doc.marks[i].end));
  });
}

test('pressure wording is marked, and joins the claim it sits in', () => {
  const doc = buildDoc(sample('health-hoax').text, sample('health-hoax').result);
  const cues = doc.marks.filter(m => m.kind === 'pressure');
  assert.deepEqual(cues.map(m => [m.name, doc.text.slice(m.start, m.end)]), [
    ['Alarm word', 'BREAKING'],
    ['Urgency to share', 'before it gets deleted'],
    ['Direct sales push', 'Buy now'],
  ]);
  assert.match(doc.claims.find(c => c.claim_type === 'quote_claim').also[0], /Hidden-truth/);
});

test('AI wording is only marked when the verdict leans that way', () => {
  const { text, result } = sample('ai-marketing');
  assert.ok(buildDoc(text, result).marks.some(m => m.kind === 'ai'));
  result.ai_generated.verdict = 'unclear';
  assert.ok(!buildDoc(text, result).marks.some(m => m.kind === 'ai'));
});

test('claims are numbered in reading order, with unplaced ones last', () => {
  const doc = withClaims('First this. Then that.', claim(''), claim('Then that'), claim('First this'));
  assert.deepEqual(doc.claims.map(c => [c.number, c.quote]), [[1, 'First this'], [2, 'Then that'], [3, '']]);
  assert.equal(doc.loose.length, 1);
});

test('overlapping claims share the passage without covering each other', () => {
  const doc = withClaims('Sales rose 40% in May.', claim('Sales rose 40%'), claim('rose 40% in May'), claim('40%'));
  assert.deepEqual(passages(doc), ['Sales rose 40%', 'in May']);
  assert.equal(doc.loose.length, 1);
});

test('a quote is matched as plain text, not as a pattern', () => {
  assert.deepEqual(passages(withClaims('Is it (really) $5? Yes.', claim('(really) $5?'))), ['(really) $5?']);
});

test('marks cover whole words and numbers only', () => {
  const doc = withClaims('We walk toward 120 people.', claim('20 people'));
  assert.deepEqual([passages(doc), doc.loose.length], [[], 1]);
  const { result } = sample('health-hoax');
  const cue = text => buildDoc(text, { ...result, claims: [], manipulation_signals: { language_cues: ['Fear: "war"'] } });
  assert.deepEqual(cue('We walk toward the coast.').marks, []);
  assert.deepEqual(cue('We walk toward war.').marks.map(m => m.start), [15]);
});

test('a disputed claim that raised the rating is the first reason for it', () => {
  const { text, result, checks } = sample('health-hoax'); // its first claim is disputed
  const reasons = doc => factsFor(doc).find(f => f.title === 'Why this rating').items;
  const doc = buildDoc(text, { ...result, overall_risk: { level: 'low', confidence: 0.8, rationale: ['Names its sources'] } });
  assert.deepEqual(reasons(doc), ['Names its sources']);
  doc.checks.set('C1', { state: 'busy' });
  doc.checks.set('C0', { state: 'done', result: checks.C1 });
  assert.deepEqual(reasons(doc), [`Claim 1: disputed by 2 sources. ${result.claims[0].claim_text}`, 'Names its sources']);
  doc.result.overall_risk.level = 'high'; // nothing was raised
  assert.deepEqual(reasons(doc), ['Names its sources']);
});

test('readers see no percentages, because confidence is not the chance of being right', () => {
  for (const { text, result } of samples) {
    assert.equal(ratingNote(result.overall_risk), '');
    assert.doesNotMatch(factsFor(buildDoc(text, result)).map(fact => fact.answer).join(), /%|confident/);
  }
  assert.equal(ratingNote({ level: 'high', raised: true }), 'Raised after sources disputed a claim');
  assert.equal(ratingNote({ level: 'unknown' }), 'Not enough to go on');
});

test('notes use the numbers shown on screen', () => {
  const { text, result } = sample('health-hoax'); // C3 comes second in the text
  result.notes = 'Second check: C3 changed: too strong. C9 removed: not in the text.';
  const notes = factsFor(buildDoc(text, result)).find(f => f.title === 'Notes');
  assert.deepEqual(notes.items, ['Second check: Claim 2 changed: too strong. A claim removed: not in the text.']);
});

test('nothing is said about an author or date that nobody can tell', () => {
  const { text, result } = sample('health-hoax');
  const about = (byline_present, date_present) => {
    const doc = buildDoc(text, { ...result, transparency: { ...result.transparency, byline_present, date_present } });
    return [missingFrom(doc, 'text').join(), factsFor(doc).find(f => f.title === 'Who, when and sources').answer];
  };
  assert.deepEqual(about(null, null), ['no source', '']);
  assert.deepEqual(about(true, null), ['no source', 'Author named']);
  assert.deepEqual(about(null, false), ['no date,no source', 'No date found']);
  assert.deepEqual(about(false, true), ['no author,no source', 'No author found, dated']);
});

test('missing details are not reported for images or unrated content', () => {
  const { text, result } = sample('health-hoax');
  Object.assign(result.transparency, { byline_present: false, date_present: false });
  const doc = buildDoc(text, result);
  assert.deepEqual(missingFrom(doc, 'text'), ['no author', 'no date', 'no source']);
  assert.deepEqual(missingFrom(doc, 'image'), []);
  assert.deepEqual(missingFrom({ ...doc, isExcerpt: true }, 'text'), ['no source']);
  result.overall_risk.level = 'unknown';
  assert.deepEqual(missingFrom(doc, 'text'), []);
});

test('strokes are repeatable and differ per kind', () => {
  const draw = type => strokesFor(type, 120, 40, rng(hash('C1'))).join();
  assert.equal(draw('high'), draw('high'));
  assert.equal(new Set(['high', 'medium', 'low', 'pressure', 'ai'].map(draw)).size, 5);
  assert.ok(!draw('high').includes('NaN'));
});

test('says so when only the start of a text was checked', () => {
  assert.equal(cutNote(23_950, 195_000), 'Only the start was checked: 23,950 of 195,000 characters.');
  assert.equal(cutNote(500, 500), '');
  assert.equal(cutNote(0, 500), ''); // nothing was checked, and the page says that already
});
