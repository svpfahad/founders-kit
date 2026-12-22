// The Gmail watcher: holds one connection open, is told by Gmail when mail arrives (IMAP IDLE),
// classifies each new email with fixed rules, and records the ones that matter as events.
import fs from 'node:fs';
import type { FetchMessageObject, ImapFlow } from 'imapflow';
import { classify, parseHeaders, WANTED_HEADERS, type MailFacts, type Verdict } from '../classify.ts';
import { FILES, ensureHome, isProtected } from '../config.ts';
import { describe } from '../errors.ts';
import { addEvent, eventId, WAKE_KINDS, type RelayEvent } from '../events.ts';
import { hasSubjectMarker, isFounder, loadProspects, normalise } from '../prospects.ts';
import { pauses, untilOnline } from '../network.ts';
import { IMAP_HOST, isoDate, loadSentIndex, loginError, newClient, refreshSentIndex, withImap, type SentIndex } from './imap.ts';
import { ownPartOf } from './thread.ts';

interface WatchState {
  uidValidity: string;
  lastUid: number;
}

function loadState(): WatchState | null {
  try {
    const raw = JSON.parse(fs.readFileSync(FILES.state, 'utf8')) as { gmail?: WatchState };
    return raw.gmail ?? null;
  } catch {
    return null;
  }
}

function saveState(state: WatchState): void {
  ensureHome();
  const tmp = `${FILES.state}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ gmail: state }));
  fs.renameSync(tmp, FILES.state);
}

export interface Health {
  connected: boolean;
  connectedAt: string | null;
  lastCheckAt: string | null;
  lastMailAt: string | null;
  lastEventAt: string | null;
  lastError: string | null;
  lastErrorAt: string | null;
  pid: number;
}

const health: Health = { connected: false, connectedAt: null, lastCheckAt: null, lastMailAt: null, lastEventAt: null, lastError: null, lastErrorAt: null, pid: process.pid };

function saveHealth(): void {
  try {
    ensureHome();
    fs.writeFileSync(FILES.health, JSON.stringify({ gmail: health, writtenAt: new Date().toISOString() }));
  } catch {
    // Health is for display only.
  }
}

export function readHealth(): { gmail: Health; writtenAt: string } | null {
  try {
    return JSON.parse(fs.readFileSync(FILES.health, 'utf8')) as { gmail: Health; writtenAt: string };
  } catch {
    return null;
  }
}

const FETCH = { uid: true, envelope: true, threadId: true, internalDate: true, headers: WANTED_HEADERS } as const;

/** Turns one fetched message into the facts the classifier needs. */
export function factsOf(m: FetchMessageObject, index: SentIndex, prospects: Map<string, unknown>): MailFacts {
  const from = m.envelope?.from?.[0];
  const fromAddress = normalise(from?.address ?? '');
  const headers = parseHeaders(m.headers ? m.headers.toString('utf8') : '');
  const subject = m.envelope?.subject ?? '';
  const failed = (headers['x-failed-recipients'] ?? '').split(',')[0]?.trim().toLowerCase() ?? '';
  return {
    fromAddress,
    fromName: from?.name ?? '',
    subject,
    headers,
    inOutreachThread: Boolean(m.threadId && index.threads[m.threadId]),
    // Known: in the outreach files, or an address an outreach email from this Gmail account went to.
    knownAddress: prospects.has(fromAddress) || Boolean(index.sentTo[fromAddress]),
    subjectMarker: hasSubjectMarker(subject),
    own: isFounder(fromAddress, from?.name ?? ''),
    protected: isProtected(fromAddress),
    failedRecipientKnown: failed !== '' && (prospects.has(failed) || Boolean(index.sentTo[failed])),
  };
}

export function toEvent(m: FetchMessageObject, f: MailFacts, v: Verdict, backfill: boolean): RelayEvent | null {
  if (v.kind === 'ignore') return null;
  const messageId = m.envelope?.messageId ?? null;
  return {
    id: eventId('gmail', messageId ?? `uid-${m.uid}`),
    at: new Date().toISOString(),
    channel: 'gmail',
    kind: v.kind,
    from: f.fromAddress,
    name: (v.name ?? f.fromName).slice(0, 120),
    subject: f.subject.slice(0, 200),
    threadId: m.threadId ?? null,
    uid: m.uid,
    messageId,
    receivedAt: isoDate(m.internalDate),
    reason: v.reason,
    ...(v.kind === 'reply' ? { inThread: f.inOutreachThread } : {}),
    ...(v.kind === 'bounce' ? { failedRecipient: v.failedRecipient ?? null } : {}),
    ...(backfill ? { backfill: true } : {}),
    state: backfill ? 'skipped' : 'new',
  };
}

export interface WatchOptions {
  /** Called when an event that needs Claude was recorded. */
  onWakeEvent?: (event: RelayEvent) => void;
  log?: (line: string) => void;
}

/** Tests replace this one; without that they reach no network. */
export const seams = { ownPartOf: process.env.RELAY_FAKE_SMTP ? async (): ReturnType<typeof ownPartOf> => null : ownPartOf };

/**
 * Gmail can keep mails to several people in one thread (conversation.ts). To be in there says nothing about a sender: an
 * email from this account has to stand in their own conversation. When Gmail does not say, one to their address counts.
 */
async function inOwnThread(event: RelayEvent, index: SentIndex): Promise<boolean> {
  try {
    return (await seams.ownPartOf(event.threadId as string, event))?.some((m) => m.sent) ?? true;
  } catch {
    return Boolean(index.sentTo[event.from]);
  }
}

let lastIndexRefresh = 0;

/**
 * A thread the index does not know may hold an email the autopilot or the founder sent a minute ago
 * through the Gmail website. So before calling such mail "not ours", the Sent folder is read again
 * (at most once a minute, on a second connection so the watcher keeps its place).
 */
async function indexFor(m: FetchMessageObject, index: SentIndex): Promise<SentIndex> {
  if (!m.threadId || index.threads[m.threadId]) return index;
  const from = normalise(m.envelope?.from?.[0]?.address ?? '');
  if (isFounder(from, m.envelope?.from?.[0]?.name ?? '') || isProtected(from) || from.endsWith('linkedin.com')) return index;
  if (process.env.RELAY_FAKE_SMTP) return index; // tests: no network
  if (Date.now() - lastIndexRefresh < 60_000) return index;
  lastIndexRefresh = Date.now();
  try {
    return await withImap((c) => refreshSentIndex(c));
  } catch {
    return index;
  }
}

/** Reads everything after the last seen message, records events, and moves the bookmark. */
export async function processNew(client: ImapFlow, opts: WatchOptions): Promise<void> {
  const mailbox = client.mailbox;
  if (!mailbox) return;
  const validity = String(mailbox.uidValidity);
  let state = loadState();
  if (!state || state.uidValidity !== validity) {
    // First run (or Gmail renumbered the folder): start from now. History is read with `relay backfill`.
    state = { uidValidity: validity, lastUid: Math.max(0, mailbox.uidNext - 1) };
    saveState(state);
    opts.log?.(`bookmark set at message ${state.lastUid}`);
    return;
  }
  health.lastCheckAt = new Date().toISOString();
  // Always ask the server: imapflow does not move uidNext when new mail is announced, so it cannot be trusted here.
  const messages = await client.fetchAll(`${state.lastUid + 1}:*`, FETCH, { uid: true });
  let index = loadSentIndex();
  const prospects = loadProspects();
  for (const m of messages.sort((a, b) => a.uid - b.uid)) {
    if (m.uid <= state.lastUid) continue; // "N:*" always returns the newest message, even when it is older than N
    health.lastMailAt = new Date().toISOString();
    index = await indexFor(m, index);
    const facts = factsOf(m, index, prospects);
    const verdict = classify(facts);
    const event = toEvent(m, facts, verdict, false);
    if (event?.kind === 'reply' && event.inThread) event.inThread = await inOwnThread(event, index);
    if (event && addEvent(event)) {
      health.lastEventAt = event.at;
      opts.log?.(`event ${event.id} ${event.kind}`); // never who: the log is a plain file that stays
      if (WAKE_KINDS.includes(event.kind)) opts.onWakeEvent?.(event);
    }
    state.lastUid = m.uid;
    saveState(state);
  }
  saveHealth();
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** One connection's life: connect, catch up, then wait for Gmail's pushes until the connection ends. */
async function session(opts: WatchOptions): Promise<void> {
  const client = newClient();
  let busy = false;
  let again = false;
  let closed = false;
  let finish: () => void = () => undefined;
  const ended = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const fail = (e: unknown) => {
    health.lastError = describe(e).message;
    health.lastErrorAt = new Date().toISOString();
    opts.log?.(`error: ${health.lastError}`);
  };
  const pump = async () => {
    if (closed) return;
    if (busy) {
      again = true;
      return;
    }
    busy = true;
    try {
      do {
        again = false;
        await processNew(client, opts);
      } while (again && !closed);
    } catch (e) {
      fail(e);
      // A failed read may mean a broken connection: end the session and reconnect.
      client.close();
    } finally {
      busy = false;
    }
  };

  client.on('error', fail);
  client.on('close', () => {
    closed = true;
    finish();
  });
  client.on('exists', () => void pump());

  try {
    await client.connect();
  } catch (e) {
    throw loginError(e);
  }
  try {
    await client.mailboxOpen('INBOX', { readOnly: true }); // read-only: Relay never changes read/unread marks
  } catch (e) {
    client.close();
    throw loginError(e);
  }
  health.connected = true;
  health.connectedAt = new Date().toISOString();
  health.lastError = null;
  saveHealth();
  opts.log?.('connected to Gmail, waiting for mail');
  // Bring the sent index up to date once per connection, on its own connection.
  await withImap((c) => refreshSentIndex(c)).catch(fail);
  await pump();

  // A safety net under the push: every 5 minutes ask the server directly. Costs nothing but one small command.
  const timer = setInterval(() => {
    client
      .noop()
      .then(() => pump())
      .catch(fail);
  }, 5 * 60_000);
  // After the Mac sleeps the connection is dead but may not know it yet: a jump in the clock means "reconnect now".
  let lastTick = Date.now();
  const tick = setInterval(() => {
    const now = Date.now();
    if (now - lastTick > 90_000) {
      opts.log?.('the Mac was asleep: reconnecting');
      client.close();
    }
    lastTick = now;
  }, 30_000);
  try {
    await ended;
  } finally {
    clearInterval(timer);
    clearInterval(tick);
    health.connected = false;
    saveHealth();
  }
}

/** Tests replace these. */
export const loop = { session, sleep };

/** Runs the watcher until the process is stopped, reconnecting whenever the connection drops. */
export async function watchForever(opts: WatchOptions = {}): Promise<never> {
  const pause = pauses('gmail_unreachable', 5 * 60_000);
  let wait = 5_000;
  for (;;) {
    const started = Date.now();
    let code = '';
    try {
      await loop.session(opts);
    } catch (e) {
      const d = describe(e);
      code = d.code;
      health.lastError = d.message;
      health.lastErrorAt = new Date().toISOString();
      saveHealth();
      opts.log?.(`cannot watch: ${d.message}`);
      // A refused password will not fix itself: check back slowly instead of hammering Gmail.
      if (d.code === 'gmail_login_failed' || d.code === 'no_secret') wait = 10 * 60_000;
    }
    if (Date.now() - started > 60_000 && code !== 'gmail_login_failed' && code !== 'no_secret') wait = 5_000;
    const offline = () => {
      health.lastError = 'This Mac is offline. Relay reconnects as soon as the internet is back.';
      health.lastErrorAt = new Date().toISOString();
      saveHealth();
    };
    if (await untilOnline(IMAP_HOST, { log: opts.log, beat: offline })) {
      wait = 5_000;
      continue;
    }
    wait = pause.now(code, wait);
    opts.log?.(`reconnecting in ${Math.round(wait / 1000)} s`);
    await loop.sleep(wait);
    wait = pause.next(code, wait);
  }
}

/**
 * Classifies the inbox mail of the last days without waking anything. For checking the rules against
 * real mail, and for catching up after Relay was off. The events are marked as history.
 */
export interface IgnoredMail {
  at: string | null;
  from: string;
  name: string;
  subject: string;
  reason: string;
}

export async function backfill(days: number): Promise<{ read: number; counts: Record<string, number>; events: RelayEvent[]; ignored: IgnoredMail[] }> {
  return withImap(async (client) => {
    const index = await refreshSentIndex(client);
    const prospects = loadProspects();
    const lock = await client.getMailboxLock('INBOX', { readOnly: true });
    try {
      const found = await client.search({ since: new Date(Date.now() - days * 86400_000) }, { uid: true });
      const uids = Array.isArray(found) ? found : [];
      const counts: Record<string, number> = {};
      const events: RelayEvent[] = [];
      const ignored: IgnoredMail[] = [];
      if (uids.length === 0) return { read: 0, counts, events, ignored };
      const messages = await client.fetchAll(uids.join(','), FETCH, { uid: true });
      for (const m of messages.sort((a, b) => a.uid - b.uid)) {
        const facts = factsOf(m, index, prospects);
        const verdict = classify(facts);
        counts[verdict.kind] = (counts[verdict.kind] ?? 0) + 1;
        const event = toEvent(m, facts, verdict, true);
        if (event) {
          addEvent(event);
          events.push(event);
        } else {
          ignored.push({ at: isoDate(m.internalDate), from: facts.fromAddress, name: facts.fromName, subject: facts.subject.slice(0, 200), reason: verdict.reason });
        }
      }
      return { read: messages.length, counts, events, ignored };
    } finally {
      lock.release();
    }
  });
}
