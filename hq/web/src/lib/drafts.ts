/**
 * What the founder is writing in each chat, kept while HQ is open. It lives outside the screen, so going to
 * another chat or screen loses nothing, also while a message is on its way. The text leaves the box
 * only once the server has the message.
 */
import { useSyncExternalStore } from 'react';
import type { ChatDetail } from '../../../shared/types.ts';
import { chat } from './actions.ts';
import { restAfter } from './text.ts';

export interface Draft {
  text: string;
  sending: boolean;
  /** Why the last message was not taken, in the server's words. "" when there is nothing to say. */
  problem: string;
}

const EMPTY: Draft = { text: '', sending: false, problem: '' };
const drafts = new Map<string, Draft>();
const listeners = new Set<() => void>();

function set(id: string, patch: Partial<Draft>): void {
  const next = { ...(drafts.get(id) ?? EMPTY), ...patch };
  if (next.text === '' && !next.sending && next.problem === '') drafts.delete(id);
  else drafts.set(id, next);
  listeners.forEach((fn) => fn());
}

export function useDraft(id: string): Draft {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    () => drafts.get(id) ?? EMPTY,
  );
}

export function setDraft(id: string, text: string): void {
  set(id, { text, problem: '' });
}

export function setProblem(id: string, problem: string): void {
  set(id, { problem });
}

/** Sends the draft. Null when it was not taken: the text is still there, with the reason. */
export async function sendDraft(id: string): Promise<ChatDetail | null> {
  const d = drafts.get(id) ?? EMPTY;
  const sent = d.text;
  if (!sent.trim() || d.sending) return null;
  set(id, { sending: true, problem: '' });
  const r = await chat.send(id, sent.trim());
  if ('problem' in r) {
    set(id, { sending: false, problem: r.problem });
    return null;
  }
  set(id, { sending: false, text: restAfter(drafts.get(id)?.text ?? '', sent) });
  return r.detail;
}
