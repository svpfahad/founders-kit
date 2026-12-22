// The event log: one line per thing that arrived, plus one line per change of its state.
// Append-only, so the watcher, a wake and the command line can all write without clobbering each other.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { FILES, ensureHome } from './config.ts';
import { RelayError } from './errors.ts';

export type EventKind =
  | 'reply' // a prospect answered an outreach email: Claude is woken
  | 'bounce' // a delivery failure: bookkeeping only
  | 'auto_reply' // out of office and the like: bookkeeping only
  | 'calendar' // a calendar answer such as "Accepted: ...": bookkeeping only
  | 'linkedin_message' // LinkedIn's "X just messaged you" email
  | 'linkedin_accept'; // LinkedIn's "X accepted your invitation" email

export type EventState = 'new' | 'drafted' | 'handled' | 'skipped';

export interface RelayEvent {
  id: string;
  at: string;
  /** Where it arrived: Gmail (IMAP) or the KFUPM mailbox (Outlook on the web, read in Relay's own Chrome window). */
  channel: 'gmail' | 'kfupm';
  kind: EventKind;
  /** The sender's address (for LinkedIn mail: LinkedIn's own address). */
  from: string;
  /** The person's name as the mail gives it. */
  name: string;
  subject: string;
  /** Gmail's thread id, as IMAP reports it. For KFUPM: Outlook's conversation id. */
  threadId: string | null;
  uid: number;
  messageId: string | null;
  /** When the mail server received it. */
  receivedAt: string | null;
  /** KFUPM: the time Outlook showed on the row ("2027-03-14T06:50"), in the mailbox's own zone. */
  shownAt?: string | null;
  /** Why it was classified this way, for checking the watcher. */
  reason: string;
  /** For a bounce: the address that failed, when the notice names it. */
  failedRecipient?: string | null;
  /** True when Gmail put the mail in a thread with an outreach email sent from this Gmail account. Only such replies are answered unattended. */
  inThread?: boolean;
  /** True for mail read while catching up on history: never wakes Claude. */
  backfill?: boolean;
  state: EventState;
  stateAt?: string;
  note?: string;
}

interface StateLine {
  id: string;
  set: EventState;
  at: string;
  note?: string;
}

/** Kinds that need Claude. Everything else is recorded and handled by script. */
export const WAKE_KINDS: readonly EventKind[] = ['reply'];

export function eventId(channel: string, key: string): string {
  return 'e-' + crypto.createHash('sha256').update(`${channel}:${key}`).digest('hex').slice(0, 8);
}

export function readEvents(): RelayEvent[] {
  let text: string;
  try {
    text = fs.readFileSync(FILES.events, 'utf8');
  } catch {
    return [];
  }
  const byId = new Map<string, RelayEvent>();
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    let obj: Partial<RelayEvent> & Partial<StateLine>;
    try {
      obj = JSON.parse(line) as Partial<RelayEvent> & Partial<StateLine>;
    } catch {
      continue; // a torn line from a crash: skip it
    }
    if (!obj.id) continue;
    if (obj.set) {
      const ev = byId.get(obj.id);
      if (ev) {
        ev.state = obj.set;
        ev.stateAt = obj.at;
        if (obj.note) ev.note = obj.note;
      }
    } else if (obj.kind && !byId.has(obj.id)) {
      byId.set(obj.id, obj as RelayEvent);
    }
  }
  return [...byId.values()];
}

/** Appends one line. After a line that was cut off (a full disk, a power cut) it starts a new one. */
function addLine(line: string): void {
  let start = '';
  try {
    const fd = fs.openSync(FILES.events, 'r');
    try {
      const { size } = fs.fstatSync(fd);
      const last = Buffer.alloc(1);
      if (size > 0 && fs.readSync(fd, last, 0, 1, size - 1) === 1 && last[0] !== 10) start = '\n';
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    // no log yet
  }
  fs.appendFileSync(FILES.events, `${start}${line}\n`, { mode: 0o600 });
}

/** Adds an event unless one with the same id is already there. Returns false for a duplicate. */
export function addEvent(event: RelayEvent): boolean {
  ensureHome();
  if (readEvents().some((e) => e.id === event.id)) return false;
  addLine(JSON.stringify(event));
  return true;
}

export function setEventState(id: string, state: EventState, note?: string): RelayEvent {
  const ev = readEvents().find((e) => e.id === id);
  if (!ev) throw new RelayError('no_event', `No event with id ${id}.`);
  const line: StateLine = { id, set: state, at: new Date().toISOString(), ...(note ? { note: note.slice(0, 300) } : {}) };
  addLine(JSON.stringify(line));
  return { ...ev, state, stateAt: line.at, ...(note ? { note } : {}) };
}

export function findEvent(id: string): RelayEvent {
  const ev = readEvents().find((e) => e.id === id);
  if (!ev) throw new RelayError('no_event', `No event with id ${id}.`);
  return ev;
}

/** Events that still need Claude: new, of a kind that wakes, and not from a history catch-up. */
export function pendingForWake(): RelayEvent[] {
  return readEvents().filter((e) => e.state === 'new' && !e.backfill && WAKE_KINDS.includes(e.kind));
}

/**
 * When a message in the KFUPM mailbox arrived, as well as Relay can tell. `at` is when Relay first saw it: a minute
 * later as a rule, but hours later when the Mac had slept. The time Outlook shows is the right one, in the mailbox's
 * own zone. That zone is usually UTC; should it be set ahead of UTC (Riyadh), the messages Relay saw soon
 * after they came give that away, and it is taken off again.
 */
export function arrivedAt(event: RelayEvent): number {
  const seen = Date.parse(event.at);
  // Only the sortable form: Date.parse makes the year 2000 out of many other texts.
  const shown = (e: RelayEvent) => (/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(e.shownAt ?? '') ? Date.parse(`${e.shownAt}:00Z`) : NaN);
  if (!event.shownAt || !Number.isFinite(shown(event))) return seen;
  const ahead = readEvents()
    .filter((e) => e.channel === 'kfupm' && e.shownAt)
    .slice(-20)
    .map((e) => Math.round((Date.parse(e.at) - shown(e)) / 60_000 / 15) * 15)
    .filter(Number.isFinite);
  return Math.min(seen, shown(event) + Math.min(0, ...ahead) * 60_000);
}
