/**
 * Where "Needs you" and "Updates" come from: the autopilot's own feed when it is there, else the
 * entries of its notes file ("Waiting on the founder") sorted into the two lists.
 */
import type { FeedStatus, UpdateKind } from '../../../shared/types.ts';
import { findLink } from '../lib/text.ts';
import { isoOrNull } from '../lib/time.ts';
import { canonical, cleanLine, type Feed, type FeedNeedRow, type FeedRead, type FeedUpdateRow } from './feed.ts';
import type { StateFile, WaitingEntry, WaitingKind } from './state.ts';

/** How far back an entry of the notes still counts as news or as a need. */
export const NOTES_RECENT_MS = 3 * 86_400_000;

export interface News {
  needs: FeedNeedRow[];
  updates: FeedUpdateRow[];
  status: FeedStatus;
}

/** A parenthesis that holds an address ("(a@b.org)") is left out of what the screen shows. */
function withoutAddresses(text: string): string {
  return text.replace(/\s*\([^()]*@[^()]*\)/g, '');
}

/**
 * Whether each entry is recent. An entry without a date is taken to be as old as what stands
 * above it: the autopilot adds new entries at the top, so old leftovers at the bottom do not count.
 */
export function recency(waiting: WaitingEntry[], now: Date): Map<string, boolean> {
  let oldAbove = false;
  const out = new Map<string, boolean>();
  for (const entry of waiting) {
    if (entry.at !== null && now.getTime() - entry.at.getTime() >= NOTES_RECENT_MS) oldAbove = true;
    out.set(entry.id, entry.at !== null ? now.getTime() - entry.at.getTime() < NOTES_RECENT_MS : !oldAbove);
  }
  return out;
}

/** The headline cut to `max`, with what was cut off put in front of the detail. */
function headline(entry: WaitingEntry, max: number): { title: string; detail: string } {
  const head = cleanLine(withoutAddresses(entry.title), 2000);
  const title = cleanLine(head, max);
  const cut = title.endsWith('…') && title.length < head.length ? head.slice(title.length - 1).trim() : '';
  const detail = cleanLine(withoutAddresses([cut, entry.detail].filter(Boolean).join(' ')), 220);
  return { title, detail };
}

const UPDATE_KIND: Record<WaitingKind, UpdateKind> = {
  answered: 'reply',
  booked: 'booked',
  changed: 'changed',
  brief: 'brief',
  lead: 'reply',
  call: 'info',
  note: 'info',
  ask: 'info',
};

function httpsLink(entry: WaitingEntry): string {
  const link = findLink(entry.full);
  return link && link.url.startsWith('https:') ? link.url : '';
}

/** Sorts the recent entries of the notes file into needs and updates. Done and old entries are neither. */
export function fromNotes(state: StateFile, now: Date): { needs: FeedNeedRow[]; updates: FeedUpdateRow[] } {
  const recent = recency(state.waiting, now);
  const needs: FeedNeedRow[] = [];
  const updates: FeedUpdateRow[] = [];
  const seenNeeds = new Set<string>();
  const seenUpdates = new Set<string>();
  for (const entry of state.waiting) {
    if (entry.done || recent.get(entry.id) !== true) continue;
    if (entry.kind === 'ask') {
      const { title, detail } = headline(entry, 80);
      if (title === '' || seenNeeds.has(entry.id)) continue;
      seenNeeds.add(entry.id);
      // Never 'decide' here: an answer is looked up by the id the autopilot gave the question in its
      // feed, and these entries have none. The founder answers them with a note, or ticks them off.
      const link = httpsLink(entry);
      const whole = canonical({ id: entry.id, type: 'do', title, detail, since: entry.at ? entry.at.toISOString() : '', link });
      needs.push({ id: entry.id, type: 'do', title, detail, since: entry.at, link, answerable: false, unseen: false, whole });
      continue;
    }
    const { title, detail } = headline(entry, 90);
    if (title === '' || seenUpdates.has(entry.id)) continue;
    seenUpdates.add(entry.id);
    updates.push({
      id: entry.id,
      type: UPDATE_KIND[entry.kind],
      title,
      detail,
      person: '',
      at: entry.at,
      link: httpsLink(entry),
      brief: entry.briefId ?? '',
    });
  }
  return { needs, updates };
}

/** The feed when it was read, else the notes. */
export function newsFrom(read: FeedRead, state: StateFile, now: Date): News {
  if (read.feed) {
    const feed: Feed = read.feed;
    return {
      needs: feed.needs,
      updates: feed.updates,
      status: { source: 'feed', updatedAt: isoOrNull(feed.updated), problem: '' },
    };
  }
  return { ...fromNotes(state, now), status: { source: 'notes', updatedAt: null, problem: read.problem } };
}
