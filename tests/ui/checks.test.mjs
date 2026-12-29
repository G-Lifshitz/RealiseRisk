import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import {
  checkedLine, checksSummary, findingAmount, findingLabel, lookUpNote, quoteLink, ratingAfter, shortDate, sortedEvidence, worthChecking,
} from '../../web/ui/checks.js';

const samples = JSON.parse(readFileSync(new URL('../../web/samples.json', import.meta.url)));
const from = (site, stance) => ({ site, stance, url: `https://${site}/`, quote: 'x' });
const done = (finding, extra = {}) => ({ state: 'done', result: { finding, evidence: [], ...extra } });

test('the finding counts sites, not quotes', () => {
  const evidence = [from('a', 'contradicts'), from('a', 'contradicts'), from('b', 'contradicts'), from('c', 'context')];
  assert.equal(findingLabel({ finding: 'disputed', evidence }), 'Disputed by 2 sources');
  assert.equal(findingLabel({ finding: 'backed', evidence: [from('a', 'supports')] }), 'Backed by 1 source');
  const both = [from('a', 'supports'), from('a', 'contradicts'), from('b', 'contradicts')];
  assert.equal(findingLabel({ finding: 'disputed', evidence: both }), 'Disputed by 1 source');
});

test('only claims that someone can settle are looked up unasked, the most harmful first', () => {
  const claim = (id, potential_harm, extra) => ({ id, potential_harm, claim_type: 'verifiable_fact', checkability: 'high', ...extra });
  const claims = [
    claim('low', 'low'), claim('guess', 'high', { claim_type: 'prediction' }), claim('view', 'high', { claim_type: 'opinion_or_value' }),
    claim('vague', 'high', { checkability: 'low' }), claim('medium', 'medium'), claim('high', 'high'), claim('low2', 'low'),
  ];
  assert.deepEqual(worthChecking(claims).map(c => c.id), ['high', 'medium', 'low']);
  // Better to look up a prediction than nothing at all.
  assert.deepEqual(worthChecking(claims.filter(c => !/^(high|medium|low)/.test(c.id))).map(c => c.id), ['guess', 'vague']);
});

test('look-ups can raise a rating but never lower it', () => {
  const risk = { level: 'medium', confidence: 0.7 };
  assert.equal(ratingAfter(risk, [done('disputed', { minimum_risk: 'high' }), done('backed')]).level, 'high');
  assert.equal(ratingAfter(risk, [done('backed'), { state: 'busy' }, { state: 'failed' }]), risk);
  assert.equal(ratingAfter({ level: 'high' }, [done('disputed', { minimum_risk: 'medium' })]).level, 'high');
  assert.equal(ratingAfter({ level: 'unknown' }, [done('disputed', { minimum_risk: 'medium' })]).level, 'medium');
});

test('the summary waits for every look-up and leaves out failed ones', () => {
  assert.equal(checksSummary([done('backed'), { state: 'busy' }]), '');
  assert.equal(checksSummary([{ state: 'failed' }]), '');
  assert.equal(checksSummary([done('backed')]), '1 claim looked up: backed');
  assert.equal(checksSummary([done('backed'), done('disputed'), done('disputed')]), '3 claims looked up: 2 disputed, 1 backed');
});

test('links open the page at the quote, and only web pages are linked', () => {
  const quote = 'one two three four-five six seven eight nine ten eleven twelve, end';
  assert.equal(quoteLink({ url: 'https://a.example/x', quote }),
    'https://a.example/x#:~:text=one%20two%20three%20four%2Dfive%20six,nine%20ten%20eleven%20twelve%2C%20end');
  assert.equal(quoteLink({ url: 'https://a.example/x#part', quote: 'short quote' }), 'https://a.example/x#part:~:text=short%20quote');
  assert.equal(quoteLink({ url: 'javascript:alert(1)', quote }), '');
});

test('dates and places read well', () => {
  assert.equal(shortDate('2026-01-05'), '5 Jan 2026');
  assert.equal(checkedLine({ pages_read: 1, searched: ['Wikipedia'], checked_on: '2026-12-25' }), 'Searched Wikipedia. Read 1 page on 25 Dec 2026.');
  assert.equal(checkedLine({ pages_read: 4, searched: ['The web', 'Wikipedia', 'Medical research (Europe PMC)'], checked_on: '2026-12-25' }),
    'Searched the web, Wikipedia and medical research (Europe PMC). Read 4 pages on 25 Dec 2026.');
});

test('evidence against a claim comes first', () => {
  const { checks } = samples.find(s => s.id === 'health-hoax');
  assert.deepEqual(sortedEvidence(checks.C1).map(e => e.stance), ['contradicts', 'contradicts', 'context']);
});

test('a finding can be listed as a word and an amount', () => {
  const evidence = [from('a', 'contradicts'), from('a', 'contradicts'), from('b', 'context')];
  assert.deepEqual(findingAmount({ finding: 'disputed', evidence }), ['Disputed', '1 source']);
  assert.deepEqual(findingAmount({ finding: 'mixed', evidence: [...evidence, from('c', 'supports')] }), ['Sources disagree', '3 sources']);
  assert.deepEqual(findingAmount({ finding: 'unsettled', evidence }), ['Not settled', '2 sources']);
  assert.deepEqual(findingAmount({ finding: 'nothing_found', evidence: [] }), ['No source found', '0 sources']);
});

test('says what look-ups cost and who gets the search words', () => {
  const openAi = { name: 'OpenAI', capabilities: { web_search: true } };
  assert.match(lookUpNote(openAi), /two more AI requests, and OpenAI may charge for web searches/);
  assert.match(lookUpNote({ name: 'Mistral', capabilities: { web_search: false } }), /one more AI request each\. Mistral has no web search/);
  assert.match(lookUpNote(openAi, { isDirect: true }), /one more AI request each\. Search words go to Wikipedia and.*Only the backend/);
});
