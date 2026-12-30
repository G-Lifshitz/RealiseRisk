// Whether the reader agreed to where the things they check go. The words are in lib/ui/notice.js, for every app.
import { agreedTo, agreeTo, chosen, looksUp, providers } from './settings';
import { noticeFor, receiverKey, receiverOf } from './ui/notice';

export interface Notice { title: string; lines: string[]; yes: string; again: string; receiver: string }

/** What to say before something is sent, or null when the reader agreed to it. Without a provider, the check says what to do. */
export async function noticeToShow(): Promise<Notice | null> {
  const to = receiverOf(await providers(), await chosen());
  if (!to || (await agreedTo()) === receiverKey(to)) return null;
  return { ...noticeFor(to, { lookUp: await looksUp(), readsPages: false }), receiver: receiverKey(to) };
}

export const agree = ({ receiver }: Notice) => agreeTo(receiver);
