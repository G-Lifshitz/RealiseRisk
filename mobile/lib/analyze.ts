// Runs a check, and describes the result that comes back.
import samples from './samples.json';
import { call, headers } from './settings';

export type Kind = 'text' | 'url' | 'image';
export interface Picture { uri: string; base64: string; name: string }

export interface Claim {
  claim_id: string;
  claim_text: string;
  claim_type: string;
  potential_harm: string;
  quote?: string;
  risk_signals: string[];
  missing_context: string[];
  recommended_verification_steps: string[];
}
export interface Result {
  summary: string;
  source_text?: string;
  overall_risk: { level: string; confidence: number; rationale: string[] };
  claims: Claim[];
}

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

export const SAMPLES = samples as unknown as { label: string; about: string; text: string; result: Result }[];

const same = (text: string) => text.replace(/\s+/g, ' ').trim();
export const findSample = (text: string) => SAMPLES.find(sample => same(sample.text) === same(text));

export async function analyze(kind: Kind, value: string | Picture, signal: AbortSignal): Promise<Result> {
  const metadata = { platform: 'mobile' };
  const [path, body] = typeof value === 'string'
    ? [`/analyze/${kind}`, { [kind]: value, metadata }]
    : ['/analyze/image/bytes', { base64: value.base64, filename: value.name, metadata }];
  return call(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(await headers()) },
    body: JSON.stringify(body),
    signal,
  });
}
