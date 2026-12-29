// Runs a check, and describes the result that comes back.
import samples from './samples.json';
import { call, headers, type Usage } from './settings';

export type Kind = 'text' | 'url' | 'image';
export interface Picture { uri: string; base64: string; name: string }

export interface Claim {
  claim_id: string;
  claim_text: string;
  claim_type: string;
  topic: string;
  potential_harm: string;
  quote?: string;
  risk_signals: string[];
  missing_context: string[];
  recommended_verification_steps: string[];
  search_queries?: string[];
}
export interface Result {
  summary: string;
  source_text?: string;
  overall_risk: { level: string; confidence: number; rationale: string[] };
  claims: Claim[];
  usage?: Usage;
}

/** A quote from another page, checked by the backend. */
export interface Evidence {
  url: string;
  title: string;
  site: string;
  kind: string;
  date: string | null;
  quote: string;
  before?: string; // the rest of the sentence that the quote is from
  after?: string;
  stance: 'supports' | 'contradicts' | 'context';
  note: string;
}
/** What other sources say about one claim. */
export interface Findings {
  finding: string;
  summary: string;
  evidence: Evidence[];
  pages_read: number;
  searched: string[];
  limits: string[];
  checked_on: string;
  minimum_risk: string | null;
  usage?: Usage;
}
export type LookUp = { state: 'busy' } | { state: 'failed'; message: string } | { state: 'done'; result: Findings };

/** A passage to mark. Made by buildDoc in lib/ui/marks.js. */
export interface Mark extends Claim {
  key: string;
  kind: 'claim' | 'pressure' | 'ai';
  type: string;
  start: number;
  end: number;
  number: number; // claims only
  also: string[]; // claims only
  name: string; // everything else
}
export interface Doc {
  text: string;
  result: Result;
  marks: Mark[];
  loose: Mark[];
  claims: Mark[];
}

export interface Sample {
  label: string;
  about: string;
  text: string;
  result: Result;
  checks: Record<string, Findings>; // by claim_id
}
export const SAMPLES = samples as unknown as Sample[];

const same = (text: string) => text.replace(/\s+/g, ' ').trim();
export const findSample = (text: string) => SAMPLES.find(sample => same(sample.text) === same(text));

/** `onText` is called with the text and title of a link as soon as they are known. */
export async function analyze(
  kind: Kind, value: string | Picture, signal: AbortSignal, onText: (text: string, title?: string) => void,
): Promise<Result> {
  const metadata = { platform: 'mobile' };
  if (kind === 'url') {
    const { text, title } = await post('/page', { url: value }, signal); // no AI: a page that can't be read costs nothing
    if (text) onText(text, title);
  }
  const [path, body]: [string, object] = typeof value === 'string'
    ? [`/analyze/${kind}`, { [kind]: value, metadata }]
    : ['/analyze/image/bytes', { base64: value.base64, filename: value.name, metadata }];
  return post(path, body, signal);
}

/** Compare one claim with other sources. `sourceUrl` is where the claim was found, which can't back itself up. Its `quote` shows which pages only repeat it. */
export async function checkClaim(claim: Claim, sourceUrl: string | undefined, signal: AbortSignal): Promise<Findings> {
  const { claim_id, quote = '', claim_text, claim_type, topic, potential_harm, search_queries = [] } = claim;
  const sent = { claim_id, quote, claim_text, claim_type, topic, potential_harm, search_queries };
  return post('/check', { claim: sent, source_url: sourceUrl }, signal);
}

async function post(path: string, body: object, signal: AbortSignal) {
  return call(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(await headers()) },
    body: JSON.stringify(body),
    signal,
  });
}
