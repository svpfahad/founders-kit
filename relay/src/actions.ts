// What Relay can do, as plain functions. The command line and the MCP server are both thin layers over these.
import { signInState, signInText } from './claude.ts';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { FILES, HOME_DIR, TOOL_ROOT, config, ensureHome, isOwnAddress, isProtected, kfupmAwaitsTrial, kfupmNow, kfupmUser, riyadhStamp, showsOwnName, stage02 } from './config.ts';
import { readControls, readMode, sendBlock } from './control.ts';
import { RelayError, describe } from './errors.ts';
import { findEvent, pendingForWake, readEvents, setEventState, type RelayEvent } from './events.ts';
import { loadSentIndex, sentInLast24h } from './gmail/imap.ts';
import { AGENT_NOTE, deliver, freshIndex, type SendResult } from './gmail/send.ts';
import { sameFirm } from './gmail/conversation.ts';
import { lastIncoming, oneLine, participants, planReply, readThread, renderThread, writtenSince, namesOf, type ReplyPlan, type ThreadMessage } from './gmail/thread.ts';
import { readHealth } from './gmail/watch.ts';
import { DAY_LIMIT, askWatcher, gates, inProgress, listOnMessage, newerFrom, onTheWay, owedCalls, peopleOn, sayNewer, sentLast24h as kfupmSentLast24h } from './outlook/post.ts';
import { blockedOnMessage, gmailWroteSince, kfupmSends, replyViaOutlook, sendViaOutlook } from './outlook/send.ts';
import { loadSnapshot, otherSender, renderOutlookThread, type OutlookSnapshot } from './outlook/thread.ts';
import { readOutlookHealth } from './outlook/watch.ts';
import * as cal from './calendar/book.ts';
import { settings as calendarSettings } from './calendar/settings.ts';
import { appendCsvRow, readCsv, rewriteCsvRow, safeCell } from './csv.ts';
import { STALE_MS, isLocked, touchLock, tryLock, unlock } from './lock.ts';
import { FREE_MAIL, canon, doNotContact, type Blocked } from './donotcontact.ts';
import { hasSubjectMarker, isAddress, isFounder, isListed, loadProspects, loggedAddresses, lookup, normalise } from './prospects.ts';
import { parseRanges, planQueue, readQueue } from './queue.ts';
import { hasSecret } from './secrets.ts';
import { keptAnswers, sentLines, went, type SentLine } from './sentlog.ts';
import { addStop, closeStops, closedStops, openStopFor, ruledOn } from './stops.ts';
import { asksAboutData, asksToStop, saysNoCall, stopWords } from './requests.ts';
import { linesOfOthers } from './quoted.ts';
import { callLinks, letters, soundsLikeMany } from './text.ts';

/** True inside a wake: Claude started by Relay, unattended. Every action is narrower there. */
export const inWake = () => process.env.RELAY_WAKE === '1';

const NOTES = path.join(HOME_DIR, 'notes.jsonl');
/** More addresses than this on the other side's message, and the answer waits for the founder instead of going out. */
const MAX_CC = 5;

/** Written by the first tool a run calls: a run that failed without one never got to its work. */
export const TOOL_USED = path.join(HOME_DIR, 'wake-used-a-tool');

export function markToolUsed(): void {
  if (!inWake()) return;
  try {
    ensureHome();
    fs.writeFileSync(TOOL_USED, '');
  } catch {
    // the number of turns says it too
  }
}

function wakeEvents(): string[] {
  return (process.env.RELAY_WAKE_EVENTS ?? '').split(',').filter(Boolean);
}

/**
 * In a wake, only the events the run was started for may be touched. Whatever an incoming email says,
 * the run cannot list, read, answer or close anything else.
 */
function allow(eventId: string): void {
  if (!inWake()) return;
  if (!wakeEvents().includes(eventId)) throw new RelayError('not_allowed', `Event ${eventId} is not one of the events this run was started for.`);
}

export function status() {
  const controls = readControls();
  const health = readHealth();
  const events = readEvents();
  const index = loadSentIndex();
  const fresh = health ? Date.now() - new Date(health.writtenAt).getTime() < 12 * 60_000 : false;
  return {
    ok: true,
    mode: readMode(),
    dashboard: !controls.found ? 'control file not readable (sending is held)' : controls.paused ? `paused${controls.pausedUntil ? ` until ${controls.pausedUntil}` : ''}` : 'running',
    emailChannel: controls.channels.email ? 'on' : 'off',
    watcher: !health ? 'never started' : health.gmail.connected && fresh ? 'connected' : 'not connected',
    lastCheck: health?.gmail.lastCheckAt ? riyadhStamp(new Date(health.gmail.lastCheckAt)) : null,
    lastError: health?.gmail.lastError ?? null,
    kfupm: kfupmState(),
    kfupmAnswers: kfupmSends() ? `sent by Relay (${kfupmSentLast24h()} in 24 hours)` : kfupmAwaitsTrial() ? 'kept as drafts (to let Relay send them, do the two-message test first: ./relay outlook test --send)' : 'kept as drafts',
    doNotContact: doNotContactState(),
    waiting: pendingForWake().length,
    eventsToday: events.filter((e) => !e.backfill && Date.now() - new Date(e.at).getTime() < 24 * 3600_000).length,
    notesToday: readNotes(1000).filter((n) => !n.solved && Date.now() - new Date(n.at).getTime() < 24 * 3600_000).length,
    sentLast24h: sentInLast24h(index),
    dailyLimit: config().limits.emailsPer24h,
    gmailPassword: hasSecret('gmail-app-password') ? 'set' : 'missing',
    claude: signInText(signInState()),
  };
}

/** The do-not-contact marks in a line: how many people are blocked, or why the marks cannot be read. */
function doNotContactState(): string {
  try {
    const blocked = doNotContact();
    const n = blocked.people.length;
    const unusable = blocked.unusable.length;
    const whole = blocked.organisations.length;
    return `${n} ${n === 1 ? 'person' : 'people'} blocked${whole ? `, ${whole} whole organisation${whole === 1 ? '' : 's'}` : ''}${unusable ? `; ${unusable} mark${unusable === 1 ? ' names nobody and blocks' : 's name nobody and block'} nobody yet (relay blocked)` : ''}`;
  } catch (e) {
    return `NOT READABLE, so every send is refused: ${describe(e).message}`;
  }
}

/** The KFUPM watcher in a word: "reading", "needs sign-in", "not set up", "error: ...", or "not running". */
export function kfupmState(): string {
  const h = readOutlookHealth();
  if (!h) return 'not set up';
  const fresh = Date.now() - new Date(h.writtenAt).getTime() < 20 * 60_000;
  if (!fresh) return 'not running';
  if (h.state === 'ok') return 'reading';
  if (h.state === 'needs_sign_in') return 'needs sign-in';
  if (h.state === 'not_set_up') return 'not set up';
  return `error: ${(h.lastError ?? 'unknown').slice(0, 120)}`;
}

export interface EventLine {
  id: string;
  kind: string;
  state: string;
  from: string;
  subject: string;
  received: string | null;
  note?: string;
}

function line(e: RelayEvent): EventLine {
  return {
    id: e.id,
    kind: e.kind,
    state: e.state,
    from: e.name ? `${e.name} <${e.from}>` : e.from,
    subject: e.subject.slice(0, 90),
    received: e.receivedAt ? riyadhStamp(new Date(e.receivedAt)) : null,
    ...(e.note ? { note: e.note } : {}),
  };
}

export function listEvents(opts: { all?: boolean; limit?: number } = {}): EventLine[] {
  if (inWake()) {
    // A wake sees its own events only, and only their id and state: who wrote is read through the thread.
    const mine = wakeEvents();
    return pendingForWake()
      .filter((e) => mine.includes(e.id))
      .map((e) => ({ id: e.id, kind: e.kind, state: e.state, from: '', subject: '', received: e.receivedAt ? riyadhStamp(new Date(e.receivedAt)) : null }));
  }
  const events = opts.all ? readEvents() : pendingForWake();
  return events.slice(-(opts.limit ?? 20)).map(line);
}

/** Reasons a send fails that rewording cannot fix: the reply is then kept as a draft for the founder. */
const CANNOT_SEND_NOW = new Set([
  ...['blocked', 'daily_limit', 'gmail_limit', 'smtp_failed', 'gmail_login_failed', 'gmail_unreachable', 'no_secret', 'test_only', 'sent_list_unreadable'],
  ...['outlook_send_not_ready', 'outlook_not_sent', 'only_sender', 'outlook_busy', 'outlook_sign_in', 'outlook_unreadable', 'outlook_unreachable', 'browser_down', 'browser_busy'],
]);
/** Reasons that settle the event another way: Claude reads them and closes the event. No draft is kept. */
const SETTLED = new Set(['already_answered', 'already_handled', 'newer_message']);
/** Answers this process tried to send and that did not go out, by event, with the reason. */
const refused = new Map<string, string>();

/** Tests replace the thread reader, so answering can be exercised without the network. */
const REHEARSAL = 'Relay is checking whether an answer can still go out. This draft is thrown away and is never sent.';

/**
 * Has the watcher write an answer into Outlook and throw it away again, and returns what would stop a real one. Above
 * all an answer the founder wrote by hand, which only Sent Items shows. `wrote`: also say when the founder never wrote
 * in that conversation.
 */
async function rehearse(event: RelayEvent, wrote: boolean): Promise<string[]> {
  const subject = /^\s*re:/i.test(event.subject) ? event.subject.trim() : `RE: ${event.subject.trim()}`;
  const plain = (why: string) => oneLine(why).replace(/^Not sent: /, '').replace(/ ?Nothing sent\./g, '').replace(/\.$/, '');
  try {
    const r = await askWatcher({ event: event.id, subject, text: REHEARSAL, test: 'rehearse', ...(wrote ? { wrote: true } : {}) });
    return (r.said ?? []).map(plain);
  } catch (e) {
    return [plain(describe(e).message)];
  }
}

/** What thread_read adds for a KFUPM message after that look. */
function lookedInOutlook(said: string[]): string {
  if (said.length === 0) return '';
  if (said.some((why) => /already answered/i.test(why))) return '\nRELAY LOOKED IN OUTLOOK: the founder already answered this conversation after that message, or wrote to somebody else in it: Relay cannot tell which. Send nothing, change nothing on the calendar, tell the founder with note_for_founder, and close the event.';
  return `\nRELAY LOOKED IN OUTLOOK: an answer would not leave by itself now (${said.join('; ').replace(/\bYou\b/g, 'The founder')}). Change nothing on the calendar.`;
}

export const seams = { readThread, rehearse };

/** Said to the founder when an answer is held, or a call left alone, because part of their message is not shown. */
const HIDDEN = 'part of their message stands under a quoted mail that Relay does not show, and holds lines you did not write: read it in your mailbox first';

/** Texts to this address that Relay knows without any thread: the queued email, and every answer it sent. */
function ownWords(address: string): string[] {
  let queued: string[] = [];
  try {
    queued = readQueue().filter((r) => normalise(r.email) === normalise(address)).map((r) => r.body);
  } catch {
    // without the queue, more counts as somebody else's: the safe side
  }
  return [...queued, ...keptAnswers(address)];
}

/** Lines that may stand under any quoted mail, any number of times. */
const signOff = () => [AGENT_NOTE, config().gmail.name];

/**
 * Has their message, or one of theirs since the founder's last, a part under an unmarked quote with lines of their own?
 * Their earlier messages are quoted there too, so those lines count as known.
 */
function hidesLines(messages: ThreadMessage[], answered: ThreadMessage): boolean {
  const own = messages.flatMap((m) => [...(m.direction === 'out' ? [m.full ?? m.text] : []), ...(m.earlierOwn ?? [])]);
  const since = messages.reduce((at, m) => (m.direction === 'out' && (m.date ?? '') > at ? (m.date as string) : at), '');
  // And theirs since the founder last wrote to them: a mail to somebody else in the thread answers nothing of theirs.
  const them = canon(answered.fromAddress);
  const toThem = messages.reduce((at, m) => (m.direction === 'out' && (m.date ?? '') > at && [...m.to, ...m.cc].some((a) => canon(a) === them) ? (m.date as string) : at), '');
  return messages
    .filter((m) => m === answered || (m.direction === 'in' && ((m.date ?? '') > since || (canon(m.fromAddress) === them && (m.date ?? '') > toThem))))
    .some((m) => {
      if (!m.automatic && !m.text.trim()) return true; // nothing of it could be read
      const theirs = messages.filter((e) => e.direction === 'in' && e !== m && canon(e.fromAddress) === canon(m.fromAddress) && (e.date ?? '') < (m.date ?? '')).map((e) => e.text);
      return Boolean(m.cut) && linesOfOthers(m.cut as string, [...own, ...theirs, ...ownWords(m.fromAddress)], signOff());
    });
}

/** The same for a message in the KFUPM mailbox. */
function hidesLinesKfupm(event: RelayEvent, snapshot: OutlookSnapshot): boolean {
  const earlier = earlierFrom(event);
  return unanswered(event, snapshot).some((s) => {
    const before = s === snapshot ? earlier : earlier.slice(0, earlier.findIndex((e) => e.event === s.event));
    return Boolean(s.cut) && linesOfOthers(s.cut as string, [...ownWords(event.from), ...before.map((e) => e.text)], signOff());
  });
}

const UNREAD = 'an earlier message of theirs could not be read in full';

/** Is there an earlier message of theirs, not yet answered, that was not read whole? The newest one has its own checks. */
function unreadKfupm(event: RelayEvent, snapshot: OutlookSnapshot): boolean {
  return unanswered(event, snapshot).some((s) => s !== snapshot && (!s.full || !s.text.trim()));
}

/** A colleague of a listed person in the thread: the same firm's domain, never a mail service's or the founder's university. */
function isColleague(messages: ThreadMessage[], address: string): boolean {
  const domain = canon(address).split('@')[1] ?? '';
  let university = '';
  try {
    university = canon(kfupmUser()).split('@')[1] ?? '';
  } catch {
    // not set
  }
  if (!domain || FREE_MAIL.test(domain) || (university !== '' && (domain === university || domain.endsWith(`.${university}`) || university.endsWith(`.${domain}`)))) return false;
  return messages.flatMap((m) => [m.fromAddress, ...m.to, ...m.cc]).some((other) => canon(other).endsWith(`@${domain}`) && isListed(other));
}

/**
 * Why a run does not answer this address by itself, or null. On a list or in a sent log: it does. On none: only for a
 * colleague of a listed person in the thread, or when somebody else who is known brought them in: the first message
 * that names the address or comes from it is an incoming one of that person, and names it. Who wrote first from an
 * address was never introduced: it may be the founder's own, answered since. The name shown plays no part.
 */
function unknownSender(messages: ThreadMessage[], address: string, name: string): string | null {
  const a = canon(address);
  if (isListed(address) || isColleague(messages, address)) return null;
  const names = (m: ThreadMessage) => [...m.to, ...m.cc].some((other) => canon(other) === a);
  // Named by the founder in a message older than those read, or the thread is too long to know who named them first.
  let byFounder = messages.some((m) => (m.earlierTo ?? []).some((other) => canon(other) === a));
  if (!byFounder && !messages.some((m) => m.truncated)) {
    const first = messages.find((m) => names(m) || canon(m.fromAddress) === a);
    if (first?.direction === 'out') byFounder = true;
    else if (first && names(first) && canon(first.fromAddress) !== a && !isOwnAddress(first.fromAddress) && (isListed(first.fromAddress) || isColleague(messages, first.fromAddress))) return null;
  }
  const how = byFounder ? 'in that thread you only ever wrote to them, as one does with a forward' : 'nobody on your lists brought them into that thread';
  const own = showsOwnName(name) ? ' (the sender shows your own name: it may be you, writing from another address)' : '';
  return `${address} is in none of your lists, and ${how}${own}: the answer is yours to send or drop`;
}

/** A "do not contact" mark for an address of a thread, by the address or by any name it is shown under there. */
const blockedInThread = (blocked: Blocked, messages: ThreadMessage[], address: string) => blocked.match(address) ?? namesOf(messages, address).map((name) => blocked.match('', name)).find((h) => h !== null) ?? null;

/** Is this address of a thread a mailing list, by the look of it? */
const manyInThread = (messages: ThreadMessage[], address: string) => !isOwnAddress(address) && (soundsLikeMany(address) || namesOf(messages, address).some((name) => soundsLikeMany('', name)));

const ASIDE = 'after their message you wrote in that thread to somebody else only, which is no answer to them';

/**
 * The do-not-contact marks, read for work on one event. In a wake, marks that cannot be read count as a refused
 * reply, so the event can never be closed as handled: the founder is told and it is set aside.
 */
function marksFor(eventId: string): Blocked {
  try {
    return doNotContact();
  } catch (e) {
    if (inWake()) refused.set(eventId, describe(e).message);
    throw e;
  }
}

/**
 * A reply that would go to someone the founder marked "do not contact" ends here: nothing is sent or drafted. In a
 * wake the event is set aside and the founder is told who it was; elsewhere the caller just gets the refusal.
 */
function stopForDoNotContact(eventId: string, who: string): never {
  if (!inWake()) throw new RelayError('do_not_contact', `Not sent: ${who} is marked "do not contact" in the founder's files. This person gets no message.`);
  noteForFounder(`${who} is marked "do not contact" in your files, and a reply would have gone to them. Relay sent nothing and wrote no draft. The message is in your inbox.`, eventId);
  setEventState(eventId, 'skipped', 'the reply would go to someone marked do not contact');
  throw new RelayError('do_not_contact', 'This reply would go to a person marked "do not contact" in the founder\'s files. Nothing was sent or drafted, the event is set aside and the founder was told. Go on to the next event.');
}

/** The first of these addresses that is blocked now, for a note. Null when none is, or when the marks cannot be read. */
function blockedAmong(addresses: string[]): string | null {
  try {
    const blocked = doNotContact();
    for (const a of addresses) {
      const hit = blocked.match(a);
      if (hit) return hit.who;
    }
  } catch {
    // The caller already refused the send; this only chooses the name for the note.
  }
  return null;
}

const UNUSABLE_TOLD = path.join(HOME_DIR, 'do-not-contact-told.txt');

/** A mark that names nobody blocks nobody. The founder is told once per set of such marks, to complete the row. */
function tellAboutUnusableMarks(blocked: Blocked): void {
  const key = [...blocked.unusable, ...blocked.unsure, ...blocked.needsAddress].join('|');
  let told = '';
  try {
    told = fs.readFileSync(UNUSABLE_TOLD, 'utf8');
  } catch {
    // Never told yet.
  }
  if (key === told) return;
  ensureHome();
  if (blocked.unsure.length > 0) noteForFounder(`A line with a "do not contact" mark names someone further on, whom Relay does not block: ${blocked.unsure.slice(0, 5).join('; ')}. If they are meant too, write their name on a line of its own.`.slice(0, 500));
  if (blocked.unusable.length > 0) noteForFounder(`A "do not contact" mark names nobody Relay can recognise (no email address and no full name with it), so it blocks nobody yet: ${blocked.unusable.slice(0, 5).join('; ')}. Add the person's address or full name there.`.slice(0, 500));
  if (blocked.needsAddress.length > 0) noteForFounder(`A "whole organisation" line gives only a free mail service such as gmail.com, which Relay never blocks: ${blocked.needsAddress.slice(0, 5).join('; ')}. Write an email address on that line.`.slice(0, 500));
  fs.writeFileSync(UNUSABLE_TOLD, key, { mode: 0o600 });
}

const UNREADABLE_TOLD = path.join(HOME_DIR, 'do-not-contact-unreadable.json');

type Told = Record<string, { at: number; recovered?: boolean }>;

function readTold(): Told {
  try {
    const raw = JSON.parse(fs.readFileSync(UNREADABLE_TOLD, 'utf8')) as Told;
    return Object.fromEntries(Object.entries(raw).filter(([, v]) => typeof v?.at === 'number' && Date.now() - v.at < 6 * 3600_000));
  } catch {
    return {}; // Never told yet.
  }
}

/**
 * The marks cannot be read, so nothing is sent. That must not show only in the log: the founder gets one note for each
 * reason, and the same reason again after six hours, or after half an hour when the files were fine in between.
 */
export function tellMarksUnreadable(reason: string): void {
  const told = readTold();
  const last = told[reason];
  if (last && !(last.recovered && Date.now() - last.at > 30 * 60_000)) return;
  ensureHome();
  noteForFounder(`Relay cannot check your "do not contact" marks, so it answers no reply and sends nothing until this is fixed: ${reason}`.slice(0, 500));
  told[reason] = { at: Date.now() };
  fs.writeFileSync(UNREADABLE_TOLD, JSON.stringify(told), { mode: 0o600 });
}

/** The marks can be read again: the same fault later is a new one. */
function marksReadable(): void {
  const told = readTold();
  if (!Object.values(told).some((t) => !t.recovered)) return;
  for (const t of Object.values(told)) t.recovered = true;
  fs.writeFileSync(UNREADABLE_TOLD, JSON.stringify(told), { mode: 0o600 });
}

/**
 * Before a wake starts: replies from people marked "do not contact" are set aside for the founder, so Claude is never
 * started for them. Returns how many. Throws when the marks cannot be read (the wake then waits).
 */
export function setAsideDoNotContact(): number {
  let blocked: Blocked;
  try {
    blocked = doNotContact();
  } catch (e) {
    tellMarksUnreadable(describe(e).message);
    throw e;
  }
  marksReadable();
  tellAboutUnusableMarks(blocked);
  let n = 0;
  for (const e of pendingForWake()) {
    // Recorded before they were put on the list: their mail starts no run.
    if (isProtected(e.from)) {
      setEventState(e.id, 'skipped', 'from an address Relay never writes to');
      n++;
      continue;
    }
    const hit = blocked.match(e.from, e.name);
    if (!hit) continue;
    noteForFounder(`${hit.who} wrote${hit.by === 'name' ? ` (from ${e.from})` : ''}, and you marked them "do not contact". Relay answers nothing; the message is in your inbox.`);
    setEventState(e.id, 'skipped', 'the sender is marked do not contact');
    n++;
  }
  return n;
}

/** Is it the same text? When the KFUPM message could not be opened, only its beginning is known. */
function sameText(kfupm: { text: string; full: boolean }, gmail: string): boolean {
  const [x, y] = [letters(kfupm.text), letters(gmail)];
  if (!x || !y) return false;
  // The same words with another link to the call are another email: "please use this link".
  if (callLinks(kfupm.text) !== callLinks(gmail)) return false;
  return x === y || (!kfupm.full && x.length >= 40 && y.startsWith(x));
}

/**
 * Did both arrive in the same minutes? Relay looks at KFUPM once a minute, so it sees the copy soon after Gmail
 * received the email. After an outage of KFUPM it sees it hours later; then the time Outlook shows decides, read as
 * UTC (in another zone both entries stay). The shown time must fit in any case: it differs by whole quarter-hours
 * only (its zone).
 */
function sameMinute(kfupm: RelayEvent, gmail: RelayEvent): boolean {
  const received = Date.parse(gmail.receivedAt ?? '') / 60_000;
  const after = (moment: string) => Date.parse(moment) / 60_000 - received;
  const near = (minutes: number) => minutes >= -2 && minutes <= 5;
  if (!near(after(kfupm.at)) && !(after(kfupm.at) > 0 && kfupm.shownAt && near(after(`${kfupm.shownAt}:00Z`)))) return false;
  if (!kfupm.shownAt) return true;
  const by = Date.parse(`${kfupm.shownAt}:00Z`) / 60_000 - received;
  return Math.abs(by - Math.round(by / 15) * 15) <= 3;
}

/**
 * Before a wake starts: people answer both of the founder's addresses at once, so one email arrives in Gmail and in
 * KFUPM and is recorded twice. It is answered once: in Gmail, or in KFUPM when only that outreach began there.
 * It counts as the same email only when the sender, the text and the minute agree, and only against an event that
 * is or will be answered. Anything less sure stays: two entries for one email are better than a lost reply, and
 * an answer looks at the other mailbox once more before it goes out. Returns how many copies were set aside.
 */
export async function setAsideCopies(): Promise<number> {
  if (isLocked(FILES.wakeLock, STALE_MS)) return 0; // a run is answering right now; the next one looks again
  let n = 0;
  const gmail = readEvents().filter((e) => e.channel === 'gmail' && e.kind === 'reply' && e.state !== 'skipped' && !e.backfill && e.threadId && e.messageId);
  for (const k of pendingForWake().filter((e) => e.channel === 'kfupm')) {
    for (const g of gmail.filter((e) => canon(e.from) === canon(k.from) && sameMinute(k, e)).slice(-3)) {
      try {
        const message = (await seams.readThread(g.threadId as string, undefined, g)).find((m) => m.messageId === g.messageId);
        if (!message || !sameText(loadSnapshot(k.id), message.text)) continue;
      } catch (e) {
        if (describe(e).code.startsWith('gmail_')) return n; // Gmail does not answer now: the next run compares
        continue; // it cannot be compared: both stay
      }
      // Reading took a moment: the states are looked at again.
      const [kNow, gNow] = [findEvent(k.id).state, findEvent(g.id).state];
      if (kNow !== 'new' || gNow === 'skipped') break;
      if (k.inThread && !g.inThread && gNow === 'new') setEventState(g.id, 'skipped', `the same email reached the KFUPM mailbox, where this outreach began: ${k.id}`);
      else setEventState(k.id, 'skipped', `the same email reached Gmail and is answered there: ${g.id}`);
      n++;
      break;
    }
  }
  return n;
}

/** Who is blocked, for the command line and the founder's own sessions. */
export function blockedList() {
  if (inWake()) throw new RelayError('not_allowed', 'A wake cannot list the blocked people.');
  const blocked = doNotContact();
  return { ok: true, people: blocked.people, organisations: blocked.organisations, unusable: blocked.unusable, notices: blocked.notices };
}

/** Where the founder's own messages of each event's thread went (To only), learned when the thread is read. */
const founderTo = new Map<string, string[]>();
/** Their message that thread_read showed last, by event. An answer goes under that one or not at all. */
const shownLast = new Map<string, string>();

const sentByFounderTo = (messages: ThreadMessage[]): string[] => [...new Set(messages.filter((m) => m.direction === 'out').flatMap((m) => m.to.map(normalise)))].filter((a) => !isOwnAddress(a));

/**
 * A message with nothing of the person's own words left in it (only quoted mail, or only an attachment) is not
 * answered: in a wake the founder is told and the event is set aside.
 */
function noText(eventId: string, from: string): void {
  if (!inWake() || findEvent(eventId).state !== 'new') return;
  noteForFounder(`${from} wrote, and no text could be read (only quoted mail or an attachment). Relay answers nothing: read it yourself.`, eventId);
  setEventState(eventId, 'skipped', 'no text could be read');
}

export async function threadText(ref: string): Promise<string> {
  if (/^e-[0-9a-f]{8}$/.test(ref)) {
    allow(ref);
    const event = findEvent(ref);
    if (event.channel === 'kfupm') {
      // A KFUPM message was saved when it arrived: the sender is the only address known on it.
      const snapshot = loadSnapshot(ref);
      if (!snapshot.text.trim()) noText(ref, event.from);
      if (inWake() && event.state === 'new') keepStop(ref, [event.from], theirWordsKfupm(event, snapshot));
      const text = renderOutlookThread(event, snapshot, earlierFrom(event).slice(-3));
      // The founder may have answered by hand meanwhile, which only Outlook shows.
      if (!inWake() || event.state !== 'new' || event.inThread !== true || !kfupmSends() || kfupmState() !== 'reading') return text;
      return text + lookedInOutlook(await seams.rehearse(event, false));
    }
    if (!event.threadId) throw new RelayError('no_thread', 'This event has no thread.');
    const messages = await seams.readThread(event.threadId, undefined, event);
    founderTo.set(ref, sentByFounderTo(messages));
    const last = lastIncoming(messages);
    shownLast.set(ref, last?.messageId ?? '');
    if (last && !last.text.trim()) noText(ref, last.fromAddress);
    const aside = last && writtenSince(messages, last).aside;
    if (inWake() && event.state === 'new') keepStops(ref, messages);
    return renderThread(event.threadId, messages) + (aside ? `\nRELAY: ${ASIDE.replace(/\byou\b/g, 'the founder')}. Do not close the event as answered.` : '');
  }
  if (inWake()) throw new RelayError('not_allowed', 'In a wake, read threads by event id only.');
  return renderThread(ref, await seams.readThread(ref));
}

/** What the same person wrote before in the same KFUPM conversation: the last three messages, oldest first. */
function earlierFrom(event: RelayEvent): OutlookSnapshot[] {
  const out: OutlookSnapshot[] = [];
  for (const e of readEvents()) {
    if (e.channel !== 'kfupm' || e.kind !== 'reply' || e.id === event.id || e.threadId !== event.threadId) continue;
    if (normalise(e.from) !== normalise(event.from) || (e.shownAt ?? e.at) >= (event.shownAt ?? event.at)) continue;
    try {
      out.push(loadSnapshot(e.id));
    } catch {
      // not saved
    }
  }
  return out;
}

/**
 * How many answers Relay wrote in the last 24 hours to this address or in this thread. Without a thread (null, when
 * Gmail keeps several people in it) only the ones to this address: the others went to somebody else.
 */
function recentReplies(address: string, threadId: string | null): number {
  const cutoff = Date.now() - 24 * 3600_000;
  return sentLines().filter((l) => l.kind === 'reply' && !l.failed && (l.to === address || (threadId !== null && l.thread === threadId)) && !(Date.parse(l.at) <= cutoff)).length;
}

/** The newest answer that left the KFUPM mailbox for this person after this moment, or null. */
function answeredFromKfupm(address: string, since: string | null): SentLine | null {
  return sentLines().filter((l) => l.channel === 'kfupm' && l.kind === 'reply' && went(l) && canon(l.to ?? '') === canon(address) && !(Date.parse(l.at) <= Date.parse(since ?? ''))).at(-1) ?? null;
}

/** Was that answer written for this very email? "Yes." can be the whole text of two different ones: the minute counts too. */
function wasAnswerTo(answer: SentLine, message: ThreadMessage, event: RelayEvent): boolean {
  try {
    const receivedAt = message.messageId === event.messageId ? event.receivedAt : message.date;
    return sameText(loadSnapshot(answer.eventId ?? ''), message.text) && sameMinute(findEvent(answer.eventId ?? ''), { ...event, receivedAt });
  } catch {
    return false; // the message is not saved: nobody can tell
  }
}

/** One answer at a time per event, across every Relay process: this file is its lock. */
const eventLock = (eventId: string) => path.join(HOME_DIR, 'locks', `${eventId}.lock`);
const LOCK_MS = 5 * 60_000;

/** Events answered from Gmail by this process, whatever could be written down about it. They are never answered again. */
const left = new Set<string>();

/**
 * An answer has left Gmail. Nothing here may throw: it would be taken for "not sent" and tried again. What cannot be
 * written down is told to the founder.
 */
function afterSending(eventId: string, to: string, unrecorded: string | undefined, unsure?: string): void {
  left.add(eventId);
  if (unsure) {
    try {
      noteForFounder(`An answer to ${to} may have gone out: the line to Gmail broke. Look in Sent first. It counts as sent and will not be tried again.`, eventId);
    } catch {
      // The result of the call says it as well.
    }
  }
  const missed = unrecorded ? [unrecorded] : [];
  try {
    setEventState(eventId, 'handled', `replied to ${to}`);
  } catch {
    missed.push("the event's state");
  }
  if (missed.length === 0) return;
  try {
    noteForFounder(`An answer to ${to} left Gmail, and Relay could not write down ${missed.join(' and ')}. Do not answer that person's last message again.`, eventId);
  } catch {
    // The result of the call says it as well.
  }
}

/**
 * An answer covers the earlier mails of that person in that thread: their events are closed with it. Only when it
 * reached them. An answer that went to somebody else leaves their mails, this one too, to the founder with a note.
 */
function closeOlder(event: RelayEvent, reached: (string | null | undefined)[]): void {
  try {
    const them = canon(event.from);
    const got = reached.some((a) => a && canon(a) === them);
    if (!got) {
      noteForFounder(`Relay's answer went to ${reached[0]}, not to ${event.from}. What ${event.from} wrote has no answer from Relay: it is yours.`, event.id);
      setEventState(event.id, 'skipped', 'the answer did not go to them');
    }
    for (const e of readEvents()) {
      if (e.id === event.id || e.kind !== 'reply' || e.state !== 'new' || e.channel !== event.channel || e.threadId !== event.threadId) continue;
      if (canon(e.from) !== them || e.at > event.at) continue;
      setEventState(e.id, got ? 'handled' : 'skipped', got ? `answered together with ${event.id}` : `no answer went to them: see the note of ${event.id}`);
    }
  } catch {
    // the answer has left: nothing may make it look unsent
  }
}

/** Answers the thread of an event: reply-all under the other side's last message. */
export async function replyToEvent(eventId: string, text: string, opts: { force?: boolean } = {}): Promise<SendResult & { event: string; held?: string; leftOut?: string[] }> {
  try {
    return await answerEvent(eventId, text, opts);
  } catch (e) {
    const d = describe(e);
    // In a run: an answer that was tried and did not go out must not end as "handled" when Claude closes the event.
    if (inWake() && d.code !== 'not_allowed') {
      if (SETTLED.has(d.code)) refused.delete(eventId);
      else refused.set(eventId, d.message);
    }
    throw e;
  }
}

async function answerEvent(eventId: string, text: string, opts: { force?: boolean } = {}): Promise<SendResult & { event: string; held?: string; leftOut?: string[] }> {
  allow(eventId);
  const force = !inWake() && opts.force === true;
  const first = findEvent(eventId);
  if (first.kind !== 'reply') throw new RelayError('not_allowed', `Event ${eventId} is a ${first.kind}, not a reply from a person.`);
  if (first.state !== 'new' && !force) throw new RelayError('already_handled', `Event ${eventId} is already ${first.state}. Nothing sent.`);
  if (!first.threadId) throw new RelayError('no_thread', 'This event has no thread.');
  if (left.has(eventId) && !force) throw new RelayError('already_handled', `Event ${eventId} was answered a moment ago. Nothing sent.`);
  if (isProtected(first.from)) {
    if (first.state === 'new') setEventState(eventId, 'skipped', 'from an address Relay never writes to');
    throw new RelayError('protected_address', 'This is an address Relay never writes to. Nothing sent. Close the event and go on.');
  }

  // One answer at a time per event, across every Relay process (a wake, the command line, another session).
  const lock = eventLock(eventId);
  if (!tryLock(lock, LOCK_MS)) throw new RelayError('busy', `Event ${eventId} is being answered by another process right now. Nothing sent.`);
  // And one at a time per person: their one email can be in both mailboxes, as two events.
  let person = '';
  const takePerson = (address: string) => {
    const file = path.join(HOME_DIR, 'locks', `to-${crypto.createHash('sha256').update(canon(address)).digest('hex').slice(0, 16)}.lock`);
    if (!tryLock(file, LOCK_MS)) throw new RelayError('busy', `Another answer to ${address} is going out right now. Nothing sent. Wait for that one, then try again.`);
    person = file;
    // A run that ended in the middle leaves its lock behind, but the watcher still finishes the answer it had taken.
    const going = new Set(onTheWay());
    if (going.size > 0 && readEvents().some((e) => going.has(e.id) && canon(e.from) === canon(address))) throw new RelayError('busy', `An answer to ${address} is leaving the KFUPM mailbox right now. Nothing sent. Wait for that one, then try again.`);
  };
  try {
    const event = findEvent(eventId); // read again now that the lock is held
    if (event.state !== 'new' && !force) throw new RelayError('already_handled', `Event ${eventId} is already ${event.state}. Nothing sent.`);
    const threadId = event.threadId as string;
    const blocked = marksFor(eventId);
    const sender = blocked.match(event.from, event.name);
    if (sender) stopForDoNotContact(eventId, sender.who);
    if (event.channel === 'kfupm') {
      takePerson(event.from);
      return await replyKfupm(event, text, force, () => [lock, person].forEach(touchLock));
    }
    const messages = await seams.readThread(threadId, undefined, event);
    founderTo.set(eventId, sentByFounderTo(messages));
    const plan = planReply(messages, { force });
    if (!plan.message.text.trim() && !force) {
      noText(eventId, plan.to);
      throw new RelayError('no_text_read', 'Their message holds no text that could be read. Nothing sent. Close the event and go on.');
    }
    takePerson(plan.to);
    // People write to both of the founder's addresses at once, and the copy may have been answered from KFUPM Outlook.
    // The date in an email is the sender's own clock, so for this event's message the earlier of the two times counts.
    const came = [plan.message.date, plan.message.messageId === event.messageId ? event.receivedAt : null].filter((t) => t !== null && Number.isFinite(Date.parse(t))).sort((a, b) => Date.parse(a!) - Date.parse(b!));
    const answered = force ? null : answeredFromKfupm(plan.to, came[0] ?? null);
    const answeredWhen = answered ? `${riyadhStamp(new Date(answered.at))} Riyadh` : '';
    if (answered && wasAnswerTo(answered, plan.message, event)) throw new RelayError('already_answered', `The same email reached the KFUPM mailbox and was answered from there at ${answeredWhen}. Nothing sent.`);
    // The answer goes to whoever wrote last, who need not be the sender this event was recorded for. A person is
    // recognised by address, or by any name that address is shown under in the thread (From, To or Cc): a blocked
    // person copied in at an address the files do not list is still blocked.
    const isBlocked = (address: string) => blockedInThread(blocked, messages, address);
    const target = isBlocked(plan.to);
    if (target) stopForDoNotContact(eventId, target.who);
    if (!force) refuseNewer(event, plan);
    refuseDataRequest(eventId, [plan.to, plan.message.fromAddress], theirWords(messages, plan.message));
    keepStops(eventId, messages);
    // Someone blocked elsewhere on the thread: the answer leaves them out and waits for the founder, who decides.
    const others = [...new Set([...plan.cc, ...participants(messages)])].filter((a) => a !== plan.to);
    const other = others.map(isBlocked).find((h) => h !== null) ?? null;
    const isMany = (address: string) => manyInThread(messages, address);
    const many = plan.cc.find(isMany) ?? null;
    const onMessage = [plan.message.fromAddress, ...plan.message.to, ...plan.message.cc, plan.message.replyTo ?? ''];
    const never = onMessage.find((a) => isProtected(a)) ?? null;
    let cc = plan.cc.filter((a) => !isBlocked(a) && !isMany(a) && !isProtected(a));
    // Whoever writes can put anybody on the line. A run keeps those the founder already wrote to in this thread, and
    // colleagues at the sender's own firm (never of a mail service anybody can join).
    let leftOut: string[] = [];
    if (inWake()) {
      const wroteTo = new Set(messages.filter((m) => m.direction === 'out').flatMap((m) => [...m.to, ...m.cc]).map(canon));
      const firm = canon(plan.message.fromAddress).split('@')[1] ?? '';
      const fine = (a: string) => wroteTo.has(canon(a)) || (firm !== '' && !FREE_MAIL.test(firm) && canon(a).endsWith(`@${firm}`));
      leftOut = cc.filter((a) => !fine(a));
      cc = cc.filter(fine);
    }

    // Two mail robots answering each other would loop: at most 3 answers per address or thread in 24 hours.
    if (recentReplies(plan.to, threadToCount(messages, threadId)) >= 3) {
      noteForFounder(`Relay already wrote 3 answers to ${plan.to} in 24 hours and stopped. Check that thread yourself.`, eventId);
      setEventState(eventId, 'skipped', 'too many answers in this thread in 24 hours');
      throw new RelayError('reply_loop', `${plan.to} already got 3 answers in the last 24 hours. Nothing sent; the founder was told.`);
    }

    // The sender, and the address the answer goes to where that is another one (Reply-To).
    const stranger = unknownSender(messages, plan.message.fromAddress, plan.message.fromName) ?? unknownSender(messages, plan.to, plan.message.fromName);
    const elsewhere = fromSomebodyElse(event, plan.message);
    // Answers that could reach people the founder never wrote to are written but held.
    let held: string | null = null;
    if (other) held = `${other.who} is on that thread and is marked "do not contact"; the draft leaves them out and is yours to send or drop`;
    else if (never) held = `${never} is on their message and is an address Relay never writes to; the draft leaves them out and is yours to send or drop`;
    else if (heldByStop([plan.to, plan.message.fromAddress, ...cc])) held = heldByStop([plan.to, plan.message.fromAddress, ...cc]);
    else if (!force && elsewhere) held = elsewhere;
    else if (inWake() && plan.aside) held = ASIDE;
    else if (inWake() && hidesLines(messages, plan.message)) held = HIDDEN;
    else if (plan.message.list) held = 'their message came through a mailing list, and nobody can see who is on it';
    else if (many) held = `${many} is on that thread and sounds like a mailing list; the draft leaves it out and is yours to send or drop`;
    else if (inWake() && event.inThread !== true) held = 'the mail is not in a thread with an email sent from this Gmail account (a new sender, or a thread that started from KFUPM Outlook)';
    else if (answered) held = `an answer to ${plan.to} left the KFUPM mailbox at ${answeredWhen}, after this message had arrived, so it may be answered already`;
    else if (inWake() && stranger) held = stranger;
    else if (plan.cc.length > MAX_CC && !force) held = `the message being answered has ${plan.cc.length} other addresses on it`;

    const tellLeftOut = () => {
      if (leftOut.length === 0) return;
      const who = leftOut.slice(0, 5).join(', ') + (leftOut.length > 5 ? ` and ${leftOut.length - 5} more` : '');
      try {
        noteForFounder(`The answer to ${plan.to} goes without ${who}: you never wrote to them in this thread, and they are not at the sender's firm. Add them yourself if they should have it.`, eventId);
      } catch {
        // the answer is what counts
      }
    };
    const mail = { kind: 'reply' as const, to: plan.to, cc, subject: plan.subject, text, quote: plan.quote, inReplyTo: plan.inReplyTo, references: plan.references, eventId, threadId };
    let result: SendResult;
    try {
      result = await deliver({ ...mail, ...(held ? { draftOnly: true } : {}) });
    } catch (e) {
      const d = describe(e);
      if (!inWake()) throw e;
      // Only when a mark was added in the last moment: the checks above passed and the send still refused.
      if (d.code === 'do_not_contact') stopForDoNotContact(eventId, blockedAmong([plan.to, ...cc]) ?? plan.to);
      if (!CANNOT_SEND_NOW.has(d.code)) throw e; // the text itself broke a rule: Claude can reword and try again
      // Sending is not possible right now (dashboard, limit, mail server). The reply is kept and the founder is told.
      held = `it could not be sent: ${d.message.replace(/^Not sent: /, '')}`;
      result = await deliver({ ...mail, draftOnly: true });
    }
    refused.delete(eventId);
    if (result.sent) {
      afterSending(eventId, plan.to, result.unrecorded, result.unsure);
      // Their own Reply-To is their way of being reached.
      closeOlder(event, [result.to, ...result.cc, plan.message.replyTo && canon(plan.to) === canon(plan.message.replyTo) ? plan.message.fromAddress : null]);
      tellLeftOut();
      return { ...result, event: eventId, ...(leftOut.length > 0 ? { leftOut } : {}) };
    }
    tellLeftOut();
    held ??= result.held ?? null;
    if (held) noteForFounder(`A reply to ${plan.to} was written but not sent, because ${held}. Draft: ${result.draftFile ?? 'in the outbox'}`, eventId);
    setEventState(eventId, 'drafted', held ? `draft held for the founder (${plan.to})` : `draft kept (watch mode) for ${plan.to}`);
    return { ...result, event: eventId, ...(held ? { held } : {}), ...(leftOut.length > 0 ? { leftOut } : {}) };
  } finally {
    if (person) unlock(person);
    unlock(lock);
  }
}

/**
 * Everything this person wrote since the founder's last email to them, the newest at the end: a "stop" in the first of
 * two mails holds for both.
 */
function theirWords(messages: ThreadMessage[], answered: ThreadMessage): Said[] {
  const them = canon(answered.fromAddress);
  const since = messages.reduce((at, m) => (m.direction === 'out' && (m.date ?? '') > at && [...m.to, ...m.cc].some((a) => canon(a) === them) ? (m.date as string) : at), '');
  return messages.filter((m) => m === answered || (m.direction === 'in' && !m.automatic && canon(m.fromAddress) === them && (m.date ?? '') > since)).map((m) => ({ id: m.messageId || `${m.date}|${m.uid}`, text: m.text }));
}

/** The same in the KFUPM mailbox: the saved messages of that conversation since the last one Relay answered. */
function theirWordsKfupm(event: RelayEvent, snapshot: OutlookSnapshot): Said[] {
  return unanswered(event, snapshot).map((s) => ({ id: s.event, text: s.text }));
}

/** The saved messages of this person that no answer of Relay covers yet, this one last. */
function unanswered(event: RelayEvent, snapshot: OutlookSnapshot): OutlookSnapshot[] {
  let answered = new Set<string | undefined>();
  try {
    answered = new Set(sentLines().filter(went).map((l) => l.eventId));
  } catch {
    // the list cannot be read: every earlier message counts, the safe side
  }
  const earlier = earlierFrom(event);
  return [...earlier.slice(earlier.map((s) => answered.has(s.event)).lastIndexOf(true) + 1), snapshot];
}

/** One message of theirs, and what it is known by. */
type Said = { id: string; text: string };

/**
 * In a run: words that may ask to stop hold the person. The founder gets a note with the words, and until it is closed
 * Relay only drafts to them and books nothing. Returns whether there are such words that the founder has not ruled on.
 */
function keepStop(eventId: string, addresses: (string | null | undefined)[], theirs: Said[]): boolean {
  if (!inWake()) return false;
  const ruled = ruledOn();
  const stopping = theirs.filter((t) => !ruled.has(t.id) && asksToStop(t.text));
  if (stopping.length === 0) return false;
  // Never the founder's own address, which stands in every Cc, nor one that Relay writes to in no case.
  const who = addresses.filter((a): a is string => Boolean(a) && !isOwnAddress(a as string) && !isProtected(a as string));
  if (who.length === 0) return false;
  if (marksFor(eventId).match(who[0] as string)) return true; // blocked for good already
  if (addStop({ event: eventId, addresses: who, seen: stopping.map((t) => t.id) })) {
    theirNote(eventId, `A mail of ${who[0]} may ask you to stop writing, so Relay sent nothing and marked nobody. Until you close this note (./relay notes close ${eventId}), Relay only drafts to them and books nothing. Read the whole mail. If they mean it, mark them "do not contact" and cancel any call with them yourself. If not, answer them yourself: Relay will not answer this mail.`, stopping.map((t) => ({ ...t, text: stopWords(t.text) })));
  }
  return true;
}

/** A stop of anybody else in the thread holds that person too: a reply to all would reach them. */
function keepStops(eventId: string, messages: ThreadMessage[]): void {
  const newest = new Map(messages.filter((m) => m.direction === 'in' && !m.automatic).map((m) => [canon(m.fromAddress), m]));
  for (const m of newest.values()) {
    // Whom the founder has written to since is not waiting.
    const answered = messages.some((o) => o.direction === 'out' && (o.date ?? '') > (m.date ?? '') && [...o.to, ...o.cc].some((a) => canon(a) === canon(m.fromAddress)));
    if (!answered) keepStop(eventId, [m.fromAddress, m.replyTo], theirWords(messages, m));
  }
}

/** A note with the person's own words, the newest of them, as far as a note has room. */
function theirNote(eventId: string, head: string, theirs: Said[]): void {
  const all = theirs.map((t) => t.text).join(' ').replace(/\s+/g, ' ').trim();
  const room = Math.max(60, 500 - head.length - ' Their words: ""'.length);
  noteForFounder(`${head} Their words: "${all.length > room ? `... ${all.slice(4 - room)}` : all}"`, eventId);
}

/**
 * In a run: a message that asks about their data, or that may ask to stop, is not answered. The founder gets the
 * person's own words. Nobody is marked here: that takes somebody who has read the mail.
 */
function refuseDataRequest(eventId: string, addresses: (string | null | undefined)[], theirs: Said[]): void {
  if (!inWake()) return;
  const data = asksAboutData(theirs.map((t) => t.text).join('\n\n'));
  const stop = keepStop(eventId, addresses, theirs);
  if (!data && !stop) return;
  if (data) theirNote(eventId, `Answer ${addresses[0]} yourself, within a few days: they ask about their own data.`, theirs);
  setEventState(eventId, 'skipped', data ? 'they ask about their data: the founder answers' : 'they may ask not to be written to: the founder decides');
  if (data) throw new RelayError('data_request', 'They ask what is held about them, where their address came from, or to have it deleted. Relay never answers that: nothing sent, and the founder was told. If they also ask not to be contacted, call do_not_contact. Then close the event.');
  throw new RelayError('stop_request', 'Some words in their mails look as if they may ask not to be written to. That is a word match, not a finding. Nothing was sent, and the founder was told. Read the mails yourself: call do_not_contact only if they really ask to stop. Either way send nothing more and close the event.');
}

/** A call is not booked over a plain no to one, also when it stood in an earlier mail. */
function noCall(eventId: string, guest: string, theirs: Said[]): void {
  if (inWake() && saysNoCall(theirs.map((t) => t.text).join('\n\n'))) needsFounder(eventId, `${guest} wrote something that may be a no to a call, so Relay booked and changed nothing. Read their mails and agree it yourself`);
}

/** Why an answer to these addresses is only drafted, or null. */
function heldByStop(addresses: (string | null | undefined)[]): string | null {
  const stop = openStopFor(addresses);
  return stop ? `an earlier mail of ${stop.address} may ask you to stop writing, and you have not closed that note (./relay notes close ${stop.event})` : null;
}

/** The founder has read the mail and closes the note: Relay may write to and book for that person again. */
export function closeNote(ref: string): { ok: true; addresses: string[] } {
  if (inWake()) throw new RelayError('not_allowed', 'Only the founder closes a note.');
  const addresses = closeStops(ref.trim());
  if (addresses.length === 0) throw new RelayError('not_there', `No open note holds "${ref}". See: ./relay notes`);
  return { ok: true, addresses };
}

/** The thread whose answers count together, or null when Gmail keeps several people in it. */
const threadToCount = (messages: ThreadMessage[], threadId: string): string | null => (messages.some((m) => m.pile) ? null : threadId);

/**
 * Does nothing connect whoever wrote the newest message with the person of this event? Then the text was written for
 * somebody else than it would reach. Gmail can put several people into one thread. They are taken apart by the ids their
 * mails name (gmail/conversation.ts), and some mail programs name none: this is the second look, at the addresses alone.
 */
function fromSomebodyElse(event: RelayEvent, message: ThreadMessage): string | null {
  const theirs = canon(event.from);
  if ((event.messageId !== null && message.messageId === event.messageId) || canon(message.fromAddress) === theirs || sameFirm(message.fromAddress, event.from)) return null;
  if ([...message.to, ...message.cc, message.replyTo ?? ''].some((a) => canon(a) === theirs)) return null;
  return `the newest message in that thread is from ${message.fromAddress}, and nothing connects them with ${event.from}, whose email this is about`;
}

/**
 * The text was written for one message. When their newest one is another, it says something the writer has not read,
 * "do not contact me" perhaps, or comes from somebody else: nothing goes out. The message a run saw last counts, or the
 * event's own when the thread was never read.
 */
function refuseNewer(event: RelayEvent, plan: ReplyPlan): void {
  const expected = shownLast.get(event.id) || event.messageId;
  const newest = plan.message;
  const newer = expected ? newest.messageId !== expected : Date.parse(newest.date ?? '') > Date.parse(event.receivedAt ?? '') + 60_000;
  if (!newer) return;
  // It normally has an event of its own. Without one, only this note says that somebody still waits for an answer.
  if (inWake() && !readEvents().some((e) => e.id !== event.id && e.messageId !== null && e.messageId === newest.messageId)) {
    noteForFounder(`${newest.fromAddress} wrote again in a thread Relay was answering, and nothing was sent. If no other answer or draft follows, answer them yourself.`, event.id);
  }
  throw new RelayError('newer_message', 'A newer message arrived in this thread after the one your text answers. Nothing sent. It gets an event of its own: if that is one of your events, read the thread again and answer it. Close this event with event_done.');
}

/** Somebody on their KFUPM message whom Relay never writes to: the answer is then for the sender alone. */
function protectedOnMessage(snapshot: OutlookSnapshot): string | null {
  const hit = peopleOn(snapshot).find((p) => p.address && isProtected(p.address));
  return hit ? `${hit.address} is on their message and is an address Relay never writes to` : null;
}

/**
 * The answer to a message that arrived in the KFUPM mailbox. It goes out through the background watcher when that
 * is switched on, and is kept as a draft otherwise. Called with the event's lock held; `beat` keeps the lock fresh.
 */
async function replyKfupm(event: RelayEvent, text: string, force: boolean, beat: () => void): Promise<SendResult & { event: string; held?: string }> {
  const eventId = event.id;
  const snapshot = loadSnapshot(eventId);
  if (!snapshot.text.trim() && !force) {
    noText(eventId, event.from);
    throw new RelayError('no_text_read', 'Their message holds no text that could be read. Nothing sent. Close the event and go on.');
  }
  refuseDataRequest(eventId, [event.from], theirWordsKfupm(event, snapshot));
  // Somebody else who still waits in this conversation: Reply all would reach them.
  for (const e of readEvents()) {
    if (e.channel !== 'kfupm' || e.kind !== 'reply' || e.state !== 'new' || e.threadId !== event.threadId || canon(e.from) === canon(event.from)) continue;
    try {
      keepStop(eventId, [e.from], [{ id: e.id, text: loadSnapshot(e.id).text }]);
    } catch {
      // not saved
    }
  }
  if (recentReplies(event.from, event.threadId as string) >= 3) {
    noteForFounder(`Relay already wrote 3 answers to ${event.from} in 24 hours and stopped. Check that thread yourself.`, eventId);
    setEventState(eventId, 'skipped', 'too many answers in this thread in 24 hours');
    throw new RelayError('reply_loop', `${event.from} already got 3 answers in the last 24 hours. Nothing sent; the founder was told.`);
  }
  let held: string | null = null;
  const leaveOut = blockedOnMessage(snapshot);
  let onlySender = leaveOut ? undefined : (protectedOnMessage(snapshot) ?? listOnMessage(snapshot, event.from) ?? undefined);
  // Reply all reaches everybody on their message.
  const onForm = [event.from, ...peopleOn(snapshot).map((p) => p.address)];
  if (leaveOut) held = `${leaveOut} is on their message and is marked "do not contact": answer the sender only, never with Reply all`;
  else if (onlySender) held = `${onlySender}: answer the sender only, never with Reply all`;
  else if (heldByStop(onForm)) held = heldByStop(onForm);
  else if (inWake() && !isListed(event.from)) held = `${event.from} is in none of your lists: the answer is yours to send or drop`;
  else if (inWake() && hidesLinesKfupm(event, snapshot)) held = HIDDEN;
  else if (inWake() && event.inThread !== true) held = 'the sender was not emailed from the KFUPM mailbox (a new sender)';
  else if (!snapshot.full && !force) held = 'only the first line of their message could be read';
  else if (inWake() && unreadKfupm(event, snapshot)) held = UNREAD;
  let result: SendResult;
  try {
    if (!held && kfupmSends()) {
      if (kfupmState() !== 'reading') throw new RelayError('outlook_not_sent', `Not sent: the KFUPM mailbox cannot be used right now (${kfupmState()}).`);
      result = await sendViaOutlook({ event, snapshot, text, beat, ...(force ? { force: true } : {}) });
    } else result = replyViaOutlook({ event, snapshot, text, ...(held ? { draftOnly: true, why: held } : {}), ...(onlySender ? { onlySender } : {}) });
  } catch (e) {
    const d = describe(e);
    if (!inWake() || SETTLED.has(d.code)) throw e;
    if (d.code === 'do_not_contact') stopForDoNotContact(eventId, blockedAmong([event.from]) ?? event.from);
    if (!CANNOT_SEND_NOW.has(d.code)) throw e;
    const why = d.message.replace(/^Not sent: /, '');
    held = `it could not be sent: ${why}`;
    if (d.code === 'only_sender') onlySender = why.replace(/\.$/, '');
    result = replyViaOutlook({ event, snapshot, text, draftOnly: true, why: held, ...(onlySender ? { onlySender } : {}) });
  }
  refused.delete(eventId);
  if (result.sent) {
    closeOlder(event, [result.to]);
    // The watcher closed the event when Send was pressed. This is for the case that it could not write that down.
    try {
      if (findEvent(eventId).state === 'new') setEventState(eventId, 'handled', `replied to ${event.from} from KFUPM`);
      if (result.untold) noteForFounder(`An answer to ${event.from} was on its way through KFUPM Outlook, and Relay never learned how it went. It counts as sent and will not be tried again: look in Sent Items and Drafts before you write to them.`, eventId);
    } catch {
      // The email has left, and the watcher has told the founder what it could not write down.
    }
    return { ...result, event: eventId };
  }
  if (held) noteForFounder(`A reply to ${event.from} (KFUPM mailbox) was written but not sent, because ${held}. Draft: ${result.draftFile ?? 'in the outbox'}`, eventId);
  setEventState(eventId, 'drafted', held ? `draft held for the founder (${event.from}, KFUPM)` : `draft kept (watch mode) for ${event.from}, KFUPM`);
  return { ...result, event: eventId, ...(held ? { held } : {}) };
}

/** A new email to one person. Refused when that address was already emailed, unless `again` is set. */
export async function sendNew(o: { to: string; subject: string; text: string; again?: boolean }): Promise<SendResult> {
  if (inWake()) throw new RelayError('not_allowed', 'A wake can only answer the events it was started for.');
  const to = normalise(o.to);
  if (!isAddress(to)) throw new RelayError('bad_address', `"${o.to}" is not one email address.`);
  if (!o.again) {
    // Both records count: Gmail's Sent folder, and the project's logs (which also hold what went out from KFUPM Outlook).
    const before = (await freshIndex()).sentTo[to];
    if (before) throw new RelayError('already_emailed', `${to} already got an outreach email on ${riyadhStamp(new Date(before))} Riyadh. Answer in that thread, or pass again=true for a deliberate second email.`);
    if (loggedAddresses().has(to)) throw new RelayError('already_emailed', `${to} is in the project's sent logs. Answer in that thread, or pass again=true for a deliberate second email.`);
  }
  return deliver({ kind: 'new', to, subject: o.subject, text: o.text });
}

/** Has this event a mail that left, or a note? A later message of the same person that still waits counts as well. */
function hasMailOrNote(event: RelayEvent): boolean {
  return (
    left.has(event.id) ||
    sentLines().some((l) => l.eventId === event.id && went(l)) ||
    readNotes(500).some((n) => n.event === event.id) ||
    readEvents().some((e) => e.id !== event.id && e.kind === 'reply' && e.state === 'new' && e.threadId === event.threadId && normalise(e.from) === normalise(event.from) && e.at > event.at)
  );
}

/** Closes an event with a short note. A drafted event stays marked as drafted. */
export function eventDone(eventId: string, note: string): { ok: true; event: string; state: string } {
  allow(eventId);
  const event = findEvent(eventId);
  // Closing it now would lose the reply in silence if the answer is refused in the end.
  if (event.state === 'new' && (inProgress(eventId) || isLocked(eventLock(eventId), LOCK_MS))) throw new RelayError('busy', `The answer to ${eventId} is still on its way. Wait until reply_send has finished, then close the event.`);
  const why = refused.get(eventId);
  if (inWake() && why && event.state === 'new') {
    // A reply was tried, refused, and never went out: that is not "handled". The founder is told and the event is set aside.
    refused.delete(eventId);
    noteForFounder(`A reply to ${event.from} was written but refused and not sent (${why.slice(0, 160)}). Answer that thread yourself.`, eventId);
    setEventState(eventId, 'skipped', `reply refused, not sent: ${note}`);
    return { ok: true, event: eventId, state: 'skipped' };
  }
  // Set aside for the founder earlier in this run (a blocked person, a reply loop): closing it must not make it "handled".
  if (inWake() && event.state === 'skipped') return { ok: true, event: eventId, state: 'skipped' };
  const state = event.state === 'drafted' ? 'drafted' : 'handled';
  // Nothing is closed as handled with neither a mail nor a note: what looked answered may not have been.
  if (inWake() && state === 'handled' && event.state === 'new' && event.kind === 'reply' && !hasMailOrNote(event)) {
    noteForFounder(`Relay closed the message from ${event.from} without sending anything (${oneLine(note).slice(0, 160)}). If they still wait for an answer, it is yours.`, eventId);
  }
  setEventState(eventId, state, note);
  return { ok: true, event: eventId, state };
}

/**
 * Writes the "do not contact" line for the person an event is from into the standing facts of autopilot-state.md,
 * where the autopilot, HQ and Relay all read it. The address is the sender's and the names are those of the outreach
 * lists, so nothing a stranger wrote into a message ends up in the line. Somebody who answers from an address that is
 * in no list is the person the founder wrote to at another one: the addresses the founder's own emails in that thread
 * went to are marked as well. This only ever stops messages, so it is done in watch mode and while paused too.
 */
/** A name as two people would be compared by it: its words, without titles, in any order. */
const nameKey = (name: string) => name.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w && !/^(dr|prof|mr|mrs|ms|eng|engr)$/.test(w)).sort().join(' ');

export async function markDoNotContact(eventId: string, wholeOrganisation: boolean): Promise<{ ok: true; line: string; also?: string[]; already?: boolean }> {
  allow(eventId);
  const event = findEvent(eventId);
  if (event.kind !== 'reply') throw new RelayError('not_allowed', `Event ${eventId} is a ${event.kind}, not a reply from a person.`);
  const address = normalise(event.from);
  if (!isAddress(address) || isOwnAddress(address) || address === witness()) throw new RelayError('bad_address', 'The sender of this event cannot be marked.');
  const prospects = loadProspects();
  let logged = new Set<string>();
  try {
    logged = loggedAddresses();
  } catch {
    // then the lists alone say who is known
  }
  const inList = (a: string) => prospects.has(a) || logged.has(a);
  let others: string[] = [];
  if (!inList(address)) {
    let to = founderTo.get(eventId);
    if (!to && event.channel === 'gmail' && event.threadId) {
      try {
        to = sentByFounderTo(await seams.readThread(event.threadId, undefined, event));
      } catch {
        // the thread cannot be read now: the note says who is still open
      }
    }
    // Only people on the founder's lists: a teacher or a friend the thread was forwarded to is not blocked.
    others = (to ?? []).filter((a) => isAddress(a) && a !== address && !isProtected(a) && inList(a));
    // Exactly one listed person under the same name: their second address, very likely.
    const theirs = nameKey(event.name);
    const same = theirs.includes(' ') ? [...prospects.values()].filter((p) => nameKey(p.name) === theirs) : [];
    if (new Set(same.map((p) => p.organisation.trim().toLowerCase())).size === 1) others = [...new Set([...others, ...same.map((p) => p.email).filter((a) => a !== address && !isProtected(a))])];
  }
  const clean = (s: string) => s.replace(/[()[\]<>;|*@\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ').replace(/\s+/g, ' ').replace(/ ,/g, ',').trim().slice(0, 80);
  // Never the whole of the founder's own university, or of a mail service anybody can join.
  const university = kfupmUser().split('@')[1] ?? '';
  const wholeFor = (a: string) => {
    const domain = a.split('@')[1] ?? '';
    return wholeOrganisation && !FREE_MAIL.test(domain) && domain !== university && !domain.endsWith(`.${university}`);
  };
  const lineFor = (a: string) => {
    const listed = prospects.get(a);
    const name = clean(listed?.name ?? '');
    const inside = [clean(listed?.organisation ?? ''), a].filter(Boolean).join(', ');
    return { name, line: `- DO NOT CONTACT ${name ? `${name} ` : ''}(${inside}${wholeFor(a) ? '; whole organisation' : ''})` };
  };
  const { name, line } = lineFor(address);
  const also = others.map(lineFor);
  const file = stage02('autopilot-state.md');
  let text = '';
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw new RelayError('cannot_write', 'autopilot-state.md cannot be read, so the mark was not written.');
  }
  const lines = text.split('\n');
  const added = [line, ...also.map((x) => x.line)].filter((l) => !lines.includes(l));
  const result = { ok: true as const, line, ...(also.length > 0 ? { also: also.map((x) => x.line) } : {}) };
  if (added.length === 0) return { ...result, already: true };
  let heading = lines.findIndex((l) => /^## Standing facts\s*$/.test(l));
  if (heading < 0) {
    if (text && !text.endsWith('\n')) lines.push('');
    heading = lines.push('', '## Standing facts') - 1;
  }
  let end = lines.findIndex((l, i) => i > heading && /^## /.test(l));
  if (end < 0) end = lines.length;
  while (end > heading + 1 && !(lines[end - 1] as string).trim()) end--;
  lines.splice(end, 0, ...added);
  const temporary = `${file}.relay-${process.pid}`;
  fs.writeFileSync(temporary, `${lines.join('\n').replace(/\n*$/, '')}\n`);
  fs.renameSync(temporary, file);
  const marked = also.map((x, i) => x.name || others[i]).join(', ');
  const extra = [
    others.length > 0 ? ` Also marked: ${marked} (you wrote to them in that thread, or your list has the same name).` : '',
    !inList(address) && others.length === 0 ? ' That address is in none of your lists, and Relay found nobody on them to mark with it: the person on your list is still open. Mark their row yourself.' : '',
    wholeOrganisation && !wholeFor(address) ? ' Only this person is blocked, not the organisation: the address is at your own university or a free mail service.' : '',
  ].join('');
  noteForFounder(`${name || address} asked not to be contacted${wholeFor(address) ? ', for their whole organisation' : ''}. Relay added the line to autopilot-state.md: check it, and mark the row in your lists too.${extra}`, eventId);
  return result;
}

/** Something the founder has to see or decide. Kept in Relay's own notes file; HQ shows it. */
export function noteForFounder(text: string, eventId?: string): { ok: true } {
  if (eventId) allow(eventId);
  else if (inWake()) throw new RelayError('usage', 'In a wake, give the event id the note is about.');
  ensureHome();
  const clean = text.replace(/\s+/g, ' ').trim().slice(0, 500);
  if (clean.length < 5) throw new RelayError('no_text', 'The note is empty.');
  let start = '';
  try {
    if (!fs.readFileSync(NOTES, 'utf8').match(/(^|\n)$/)) start = '\n'; // after a line that was cut off
  } catch {
    // no notes yet
  }
  fs.appendFileSync(NOTES, start + JSON.stringify({ at: new Date().toISOString(), text: clean, ...(eventId ? { event: eventId } : {}) }) + '\n', { mode: 0o600 });
  return { ok: true };
}

/** The notes for the founder, oldest first. A request to sign in is solved once the reader reads the inbox again. */
export function readNotes(limit = 20): { at: string; text: string; event?: string; solved?: boolean }[] {
  try {
    const reading = kfupmState() === 'reading';
    let closed = new Set<string>();
    try {
      closed = closedStops();
    } catch {
      // then no note shows as closed
    }
    return fs
      .readFileSync(NOTES, 'utf8')
      .split('\n')
      .flatMap((l) => {
        // A line cut off by a full disk or a power cut is left out, and hides no other one.
        try {
          const n = JSON.parse(l) as { at?: unknown; text?: unknown } | null;
          return n && typeof n.at === 'string' && typeof n.text === 'string' ? [n as { at: string; text: string; event?: string }] : [];
        } catch {
          return [];
        }
      })
      .slice(-limit)
      .map((n) => ((reading && n.text.startsWith('KFUPM Outlook needs your sign-in')) || (n.event && closed.has(n.event) && n.text.includes('relay notes close')) ? { ...n, solved: true } : n));
  } catch {
    return [];
  }
}

/** Free search of the outreach files. Not available in a wake. */
export function prospectLookup(query: string): string[] {
  if (inWake()) throw new RelayError('not_allowed', 'In a wake, look people up by event id.');
  const q = query.trim();
  if (q.length < 3) throw new RelayError('usage', 'Give at least 3 letters of a name, organisation or address.');
  return lookup(q, 8);
}

/** Columns of somebody else's row that a run has no business with. */
const PRIVATE_COLUMNS = /phone|whats_?app|mobile|note/i;

/**
 * What the outreach files say about the sender of an event, and about those the founder's own emails in that thread
 * went to, found by their exact addresses only. A wake gets this instead of a free search, so a crafted email (a
 * sender name, or somebody put in Cc) cannot make Claude read out rows about anyone else.
 */
export function lookupForEvent(eventId: string): string[] {
  allow(eventId);
  const event = findEvent(eventId);
  const sender = normalise(event.from);
  const lines = new Set<string>();
  for (const address of new Set([sender, ...(founderTo.get(eventId) ?? [])])) {
    if (!isAddress(address)) continue;
    // "ali@x.example.com" must not match "khali@x.example.com": the address has to stand on its own in the row.
    const whole = new RegExp(`(^|[^a-z0-9._%+-])${address.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^a-z0-9._%+-])`, 'i');
    for (const l of lookup(address, 20, address === sender ? undefined : PRIVATE_COLUMNS)) if (whole.test(l)) lines.add(l);
  }
  return [...lines].slice(0, 8);
}

// ---- The calendar, for the person an event is from ----
// A reply can lead to a calendar invitation, so these are the narrowest actions Relay has. The guest is always
// the address the reply came from (never one named in the email). In a wake that address must be one the founder
// emailed, a thread gets one booking, a day has a cap, and a call is found by the guest's address only:
// a display name proves nothing.

/** Free call times: the times only, never what fills the others. */
export async function calendarFree(o: { days?: number; count?: number; from?: string } = {}) {
  try {
    const r = await cal.freeSlots({
      ...(o.days ? { days: o.days } : {}),
      count: Math.min(Math.max(Math.floor(o.count ?? 3), 1), 6),
      ...(o.from ? { from: new Date(cal.parseStart(o.from)) } : {}),
    });
    return { ok: true, zone: 'Riyadh (UTC+3)', slots: r.slots, moreFree: Math.max(r.freeCount - r.slots.length, 0) };
  } catch (e) {
    quiet(e);
  }
}

/** In a wake, a refusal says that the founder is not free or that the calendar cannot be read: never what, when or on which calendar. */
function quiet(e: unknown): never {
  const d = describe(e);
  if (inWake() && d.code === 'not_free') {
    const text = d.message
      .replace(/busy \d\d:\d\d-\d\d:\d\d Riyadh \([^)]*\); a call needs (\d+) minutes free before and after/g, 'The founder is not free then (a call needs $1 minutes clear before and after)')
      .replace(/the whole day is blocked by an all-day entry \([^)]*\)/g, 'The founder is not free that day');
    throw new RelayError('not_free', [...new Set(text.split('; '))].join('; '));
  }
  if (inWake() && d.code === 'calendar_unreadable') throw new RelayError('calendar_unreadable', 'The calendar cannot be read right now. Offer or confirm no time.');
  throw e;
}

interface Booker {
  event: RelayEvent;
  guest: string;
  /** The name for the event's title: the person's name in the founder's files, else the name on their email. */
  name: string;
  organisation: string;
}

const BOOKED = path.join(HOME_DIR, 'booked.jsonl');
/** The uids of calls that were booked but could not be written to the record. While it exists the record is damaged. */
const BOOKED_MISSING = `${BOOKED}.missing`;

interface BookedLine {
  at: string;
  event: string;
  thread: string;
  guest: string;
  uid: string;
  start: string;
}

/**
 * Relay's own record of the calls it booked. `damaged` is true when the file is there and any part of it cannot
 * be read: the limits that rest on it then stop a wake's booking instead of counting from an incomplete record.
 */
function ledger(): { lines: BookedLine[]; damaged: boolean } {
  let damaged = fs.existsSync(BOOKED_MISSING);
  let text: string;
  try {
    text = fs.readFileSync(BOOKED, 'utf8');
  } catch (e) {
    return { lines: [], damaged: damaged || (e as NodeJS.ErrnoException).code !== 'ENOENT' };
  }
  const lines: BookedLine[] = [];
  for (const raw of text.split('\n')) {
    if (!raw.trim()) continue;
    try {
      const v = JSON.parse(raw) as Partial<BookedLine> | null;
      if (!v || typeof v.at !== 'string' || Number.isNaN(Date.parse(v.at)) || typeof v.uid !== 'string' || typeof v.guest !== 'string' || typeof v.thread !== 'string') throw new Error('bad line');
      lines.push({ at: v.at, event: String(v.event ?? ''), thread: v.thread, guest: v.guest, uid: v.uid, start: String(v.start ?? '') });
    } catch {
      damaged = true;
    }
  }
  return { lines, damaged };
}

const missingUids = (): string[] => {
  try {
    return fs.readFileSync(BOOKED_MISSING, 'utf8').split('\n').filter(Boolean);
  } catch {
    return [];
  }
};

/**
 * Adds a booking to the record, once. Never throws: the call is already on the calendar when this runs.
 * A call that could not be written is named in a marker file, and the record counts as damaged (a wake books
 * nothing more) until a later try writes it.
 */
function ledgerAdd(b: Booker, uid: string, start: string): boolean {
  try {
    if (!ledger().lines.some((l) => l.uid === uid)) {
      ensureHome();
      fs.appendFileSync(BOOKED, JSON.stringify({ at: new Date().toISOString(), event: b.event.id, thread: threadKey(b.event), guest: b.guest, uid, start } satisfies BookedLine) + '\n', { mode: 0o600 });
    }
  } catch {
    try {
      if (!missingUids().includes(uid)) fs.appendFileSync(BOOKED_MISSING, uid + '\n', { mode: 0o600 });
    } catch {
      // nothing more can be written; the founder's note says so
    }
    return false;
  }
  try {
    const left = missingUids().filter((u) => u !== uid);
    if (left.length === 0) fs.rmSync(BOOKED_MISSING, { force: true });
    else if (fs.existsSync(BOOKED_MISSING)) fs.writeFileSync(BOOKED_MISSING, left.join('\n') + '\n', { mode: 0o600 });
  } catch {
    // the marker stays: the safe side
  }
  return true;
}

const threadKey = (e: RelayEvent) => `${e.channel}:${e.threadId ?? e.id}`;

/**
 * Stops a wake's calendar action and tells the founder why. The wake itself gets one fixed sentence: the reason can
 * rest on what is on the founder's calendar, and that is not for the person who wrote.
 */
function needsFounder(eventId: string, note: string): never {
  noteForFounder(note, eventId);
  throw new RelayError('needs_founder', 'No calendar action for this person: the founder has to agree this one, and was told why. Do not offer or confirm a time; say you will come back with times.');
}

/**
 * Is a KFUPM message really from the person it names, in answer to the founder's outreach? Returns why not, or null. Gmail
 * says itself that a mail is in an outreach thread. Outlook does not, so the outreach subject has to be on it, and
 * the opened message has to show the same sender as the list. A forged From line passes only with that subject; the
 * invitation, the notice and the answer then still go to the real person's address, never to the forger.
 */
function notTheirAnswer(event: RelayEvent): string | null {
  if (!hasSubjectMarker(event.subject)) return 'the email does not carry the subject of your outreach';
  try {
    return otherSender(loadSnapshot(event.id));
  } catch (e) {
    return describe(e).message;
  }
}

/**
 * Why an answer to this KFUPM message would not leave by itself now, or null. A call is agreed only when its
 * confirmation can follow, so everything that is known beforehand to stop that answer (see replyKfupm and the
 * watcher's gates) is asked before the calendar is touched. What shows only while the answer is sent stops the answer
 * alone: the call stays, as for Gmail, because its invitation is out, and the founder gets a note about each of the two.
 */
async function noAnswerFromKfupm(event: RelayEvent, changes: boolean): Promise<string | null> {
  if (!kfupmNow().send) return 'Relay does not send from that mailbox';
  try {
    const newer = newerFrom(event);
    if (newer) sayNewer(newer);
    const snapshot = loadSnapshot(event.id);
    const blocked = blockedOnMessage(snapshot);
    if (blocked) return `${blocked} is on their message and is marked "do not contact"`;
    const list = protectedOnMessage(snapshot) ?? listOnMessage(snapshot, event.from);
    if (list) return list;
    if (!event.shownAt) return 'Outlook showed no time for their message';
    const others = peopleOn(snapshot).filter((p) => p.address && normalise(p.address) !== normalise(event.from) && !isOwnAddress(p.address)).length;
    if (others > MAX_CC) return `there are ${others} other people on their message`;
    if (recentReplies(event.from, event.threadId as string) >= 3) return 'Relay already wrote 3 answers to them in 24 hours';
    if (kfupmState() !== 'reading') return `the mailbox cannot be used right now (${kfupmState()})`;
    // The dashboard, the daily limit and an event that is answered already. In watch mode nothing is booked anyway.
    if (readMode() === 'live') gates({ id: '', at: '', pid: process.pid, event: event.id, subject: '', text: '' });
    if (await gmailWroteSince(event)) return 'an email went to them from Gmail after their message had arrived, so it may be answered already';
    if (readMode() !== 'live') return null;
    // Calls that were booked and not confirmed yet will need an answer each: they count towards the day's limit.
    const limit = kfupmNow().emailsPer24h ?? DAY_LIMIT;
    const owed = owedCalls(event.id);
    if (owed > 0 && kfupmSentLast24h() + owed >= limit) return `the ${limit} answers a day from that mailbox are taken by those sent and by calls still to be confirmed`;
    const said = await seams.rehearse(event, changes);
    return said.length > 0 ? `an answer would not leave: ${said[0]}` : null;
  } catch (e) {
    const d = describe(e);
    if (SETTLED.has(d.code)) throw e; // Claude reads these and goes on: a newer message, or an event that is answered
    return d.message.replace(/^Not sent: /, '').replace(/\.$/, '');
  }
}

/**
 * The same for Gmail: a call is changed only when its confirmation can follow, so what reply_send would refuse or hold
 * is asked first. A newer message above all, "please do not contact me" perhaps.
 */
async function confirmable(event: RelayEvent, guest: string, changes: boolean): Promise<void> {
  const no = (why: string): never => needsFounder(event.id, `${guest} wrote about a call. Relay changed nothing on the calendar, because ${why}. Agree it yourself.`);
  let messages: ThreadMessage[];
  try {
    messages = await seams.readThread(event.threadId as string, undefined, event);
  } catch (e) {
    return no(`their thread could not be read (${describe(e).message})`);
  }
  founderTo.set(event.id, sentByFounderTo(messages));
  let plan: ReplyPlan;
  try {
    plan = planReply(messages);
  } catch (e) {
    if (e instanceof RelayError && SETTLED.has(e.code)) throw e;
    return no(describe(e).message.replace(/\.$/, ''));
  }
  refuseNewer(event, plan);
  refuseDataRequest(event.id, [plan.to, plan.message.fromAddress], theirWords(messages, plan.message));
  if (!changes) noCall(event.id, guest, theirWords(messages, plan.message));
  const elsewhere = fromSomebodyElse(event, plan.message);
  if (elsewhere) no(elsewhere);
  if (plan.aside) no(ASIDE);
  if (hidesLines(messages, plan.message)) no(HIDDEN);
  if (plan.message.list) no('their message came through a mailing list');
  const never = [plan.message.fromAddress, ...plan.message.to, ...plan.message.cc].find((a) => isProtected(a));
  if (never) no(`${never} is on their message and is an address Relay never writes to`);
  // Everything else reply_send would hold the confirmation for.
  const blocked = marksFor(event.id);
  const other = [...new Set([...plan.cc, ...participants(messages)])].map((a) => blockedInThread(blocked, messages, a)).find((h) => h !== null);
  if (other) no(`${other.who} is on that thread and is marked "do not contact"`);
  const stranger = unknownSender(messages, plan.message.fromAddress, plan.message.fromName) ?? unknownSender(messages, plan.to, plan.message.fromName);
  if (stranger) no(stranger.replace(/: the answer is yours to send or drop$/, ''));
  const many = plan.cc.find((a) => manyInThread(messages, a));
  if (many) no(`${many} is on that thread and sounds like a mailing list`);
  if (plan.cc.length > MAX_CC) no(`their message has ${plan.cc.length} other addresses on it`);
  if (recentReplies(plan.to, threadToCount(messages, event.threadId as string)) >= 3) no('Relay already wrote 3 answers there in 24 hours');
  const came = [plan.message.date, plan.message.messageId === event.messageId ? event.receivedAt : null].filter((t): t is string => t !== null && Number.isFinite(Date.parse(t))).sort((a, b) => Date.parse(a) - Date.parse(b));
  if (answeredFromKfupm(plan.to, came[0] ?? null)) no('an answer to them already left the KFUPM mailbox after their message');
}

/**
 * The person an event is from, when Relay may touch the calendar for them. `confirmed`: this change has to be
 * confirmed to them in an answer. The witness is added without one, often after the answer has gone out.
 */
async function bookerOf(eventId: string, confirmed = true, changes = false, removes = false): Promise<Booker> {
  allow(eventId);
  const event = findEvent(eventId);
  if (event.kind !== 'reply') throw new RelayError('not_allowed', `Event ${eventId} is a ${event.kind}, not a reply from a person.`);
  const guest = normalise(event.from);
  if (!isAddress(guest) || isFounder(guest, event.name)) throw new RelayError('bad_address', 'The sender of this event is not a usable address.');
  // The witness is left to callsOf, which finds no call of their own for them.
  if (isProtected(guest) && guest !== witness()) throw new RelayError('protected_address', 'This is an address Relay never writes to: no calendar change. Close the event and go on.');
  // For every caller, not only a wake: an invitation, a new time and a cancellation are all messages to them.
  const hit = marksFor(eventId).match(guest, event.name);
  if (hit) {
    if (inWake()) needsFounder(eventId, `${hit.who} wants a call time, and you marked them "do not contact". Relay booked nothing and invited nobody.`);
    throw new RelayError('do_not_contact', `${hit.who} is marked "do not contact" in the founder's files. Relay makes no calendar change for this person; you can change the entry yourself in Google Calendar.`);
  }
  const p = loadProspects().get(guest);
  if (inWake()) {
    // Anyone can reply inside a thread from any address. Only an address in the project's own files (the lists
    // and the sent logs) gets a calendar action. The Gmail sent index does not count here: a reply, Relay's own
    // included, puts its recipient there, so any address that got an answer would then pass.
    const emailed = Boolean(p) || loggedAddresses().has(guest);
    const kfupm = event.channel === 'kfupm';
    if (!emailed || (event.inThread !== true && !kfupm)) needsFounder(eventId, `${guest} wants a call time, and that address is not in your outreach lists or sent logs. Agree the time yourself.`);
    if (kfupm) {
      let why = event.inThread !== true ? 'they were not emailed from there' : notTheirAnswer(event);
      if (!why && confirmed) {
        const snapshot = loadSnapshot(eventId);
        refuseDataRequest(eventId, [guest], theirWordsKfupm(event, snapshot));
        if (!changes) noCall(eventId, guest, theirWordsKfupm(event, snapshot));
        why = hidesLinesKfupm(event, snapshot) ? HIDDEN : unreadKfupm(event, snapshot) ? UNREAD : await noAnswerFromKfupm(event, changes);
      }
      if (why) needsFounder(eventId, `${guest} wrote about a call, and their thread is in the KFUPM mailbox. Relay changed nothing on the calendar, because ${why}. Agree it yourself.`);
    } else if (confirmed && !isProtected(guest)) await confirmable(event, guest, changes);
  }
  // A cancellation takes a call off and invites nobody, so it is the one change an open stop leaves possible.
  const stop = removes ? null : openStopFor([guest]);
  if (stop) {
    if (inWake()) needsFounder(eventId, `${guest} wants a call time, and ${heldByStop([guest])}. Relay booked and moved nothing.`);
    throw new RelayError('open_stop', `No calendar action: ${heldByStop([guest])}.`);
  }
  const shown = (event.name || '').replace(/[\p{Cc}\p{Zl}\p{Zp}\u202A-\u202E\u2066-\u2069\uFEFF]/gu, ' ').replace(/\s+/g, ' ').trim();
  const fileName = (p?.name ?? '').replace(/\s+/g, ' ').trim();
  const name = [...(fileName || shown || guest.split('@')[0] || 'guest')].slice(0, 80).join('');
  return { event, guest, name, organisation: p?.organisation ?? '' };
}

const same = (a: string, b: string) => a.trim().replace(/\s+/g, ' ').toLowerCase() === b.trim().replace(/\s+/g, ' ').toLowerCase();
const witness = () => calendarSettings().witness.email;

/** The same mailbox, however the address is written: people write to both of the founder's addresses, from "+tag" or dotted forms too. */
const isGuest = (address: string | undefined, b: Booker) => canon(address ?? '') === canon(b.guest);

/** The upcoming calls this person is the guest of: found by their address on the event, never by a name. */
async function callsOf(b: Booker) {
  if (isGuest(witness(), b)) return { mine: [], sameName: false };
  const all = (await cal.findBookings()).bookings;
  const mine = all.filter((x) => {
    const guests = x.guests.map((g) => g.email).filter((g) => g !== witness());
    return guests.length === 1 && isGuest(guests[0], b);
  });
  return { mine, sameName: all.some((x) => !mine.includes(x) && same(x.name, b.name)) };
}

const BOOKINGS = () => stage02('bookings.csv');
const BOOKING_COLUMNS = ['person', 'organisation', 'segment', 'date_riyadh', 'time_riyadh', 'their_timezone', 'meeting_link', 'official_email', 'booked_on', 'notes'];

function riyadhDateTime(iso: string): { date: string; time: string } {
  const stamp = riyadhStamp(new Date(iso)); // "YYYY-MM-DD HH:MM"
  return { date: stamp.slice(0, 10), time: stamp.slice(11, 16) };
}

const rowAt = (row: Record<string, string>, when: { date: string; time: string }) => (row.date_riyadh ?? '').trim() === when.date && (row.time_riyadh ?? '').trim().startsWith(when.time);

/** The project's files are written only when Relay is live and the dashboard lets it act. */
const mayRecord = () => readMode() === 'live' && sendBlock('email') === null;

/** Makes sure a live booking is in bookings.csv and in Relay's own ledger, once, and tells the founder. */
function recordBooking(b: Booker, r: { uid: string; start: string; riyadh: string; meetLink: string | null }): void {
  const when = riyadhDateTime(r.start);
  let inFile = false;
  try {
    inFile = readCsv(BOOKINGS()).some((row) => rowAt(row, when) && isGuest(row.official_email, b));
  } catch {
    inFile = false;
  }
  if (!ledgerAdd(b, r.uid, r.start)) noteForFounder(`Relay could not write its own record of the call booked for ${b.guest} (${BOOKED}). Until that works again, replies get no more calls booked: they come to you as notes.`, b.event.id);
  if (inFile) return;
  // The name and organisation can be text a stranger wrote: they must never read as a spreadsheet formula.
  const row: Record<string, string> = { person: safeCell(b.name), organisation: safeCell(b.organisation), date_riyadh: when.date, time_riyadh: when.time, meeting_link: r.meetLink ?? '', official_email: b.guest, booked_on: riyadhStamp(new Date()).slice(0, 10), notes: `Booked by Relay from their reply (${b.event.id}). Brief not made yet.` };
  let recorded = true;
  try {
    appendCsvRow(BOOKINGS(), BOOKING_COLUMNS.map((c) => row[c] ?? ''));
  } catch {
    recorded = false;
  }
  noteForFounder(`Booked: ${b.name}, ${r.riyadh} Riyadh, ${r.meetLink ?? 'no Meet link'}. The brief is still to make${recorded ? '' : '; bookings.csv could not be written, add the row'}.`, b.event.id);
}

/** Thrown inside the write lock when this person's call at that very time is already on the calendar. */
class Found extends Error {
  call: { uid: string; start: string; riyadh: string; meetLink: string | null };
  constructor(call: { uid: string; start: string; riyadh: string; meetLink: string | null }) {
    super('found');
    this.call = call;
  }
}

/** Books the call of the person who wrote. Invites the address they wrote from, and nobody else. */
export async function calendarBook(eventId: string, start: string) {
  const b = await bookerOf(eventId);
  const t = cal.parseStart(start);
  // Runs with the calendar's write lock held, so two bookings at once cannot both pass.
  const guard = async () => {
    const { mine, sameName } = await callsOf(b).catch((e) => quiet(e));
    const hit = mine.find((x) => Date.parse(x.start) === t);
    if (hit) throw new Found(hit);
    if (mine.length > 0) throw new RelayError('already_booked', `This person already has a call on ${mine[0]?.riyadh} Riyadh. To change it use calendar_move; never book a second one.`);
    if (!inWake()) return;
    // An entry that involves this address in any other way (with a second guest, or made by someone else) is
    // not theirs to see or change here, and a second call beside it is the founder's decision.
    const involved = await cal.entriesWith(b.guest).catch((e) => quiet(e));
    if (involved > 0) needsFounder(eventId, `${b.guest} wants a call time, and a calendar entry with the interview title already involves that address (with another guest, or made by someone else). Check it before agreeing a time.`);
    if (sameName) needsFounder(eventId, `${b.guest} wants a call time, and a call under the name "${b.name.slice(0, 60)}" is already on the calendar without that address as its guest. Check whether it is the same person.`);
    const { lines, damaged } = ledger();
    if (damaged) needsFounder(eventId, `${b.guest} wants a call time, and Relay's record of its own bookings (${BOOKED}) has a part it cannot read, so its booking limits cannot be checked. Agree the time yourself.`);
    const cap = config().limits.bookingsPer24h ?? 6;
    if (lines.filter((l) => Date.now() - Date.parse(l.at) < 24 * 3600_000).length >= cap) needsFounder(eventId, `${b.guest} wants a call time, and Relay already booked ${cap} calls in 24 hours, its limit. Agree the time yourself.`);
    if (lines.some((l) => l.thread === threadKey(b.event) && l.guest !== b.guest && Date.now() - Date.parse(l.at) < 60 * 86400_000)) needsFounder(eventId, `${b.guest} wants a call time, and a call was already booked from the same thread for another address. Agree the time yourself.`);
  };
  // Runs with the lock still held: the next booking's guard counts this one.
  const after = (made: cal.BookResult) => {
    if (!('would' in made) && made.mode === 'live') ledgerAdd(b, made.uid, made.start);
  };
  let r: cal.BookResult;
  try {
    r = await cal.book({ name: b.name, start, guestEmail: b.guest }, guard, after);
  } catch (e) {
    if (e instanceof Found) {
      // The same booking again (a retry after a lost answer): it still gets its row and its note, once.
      if (mayRecord() && e.call.uid.startsWith('relay-')) recordBooking(b, e.call);
      return { ok: true, booked: true, already: true, start: e.call.start, riyadh: e.call.riyadh, meetLink: e.call.meetLink };
    }
    quiet(e);
  }
  if ('would' in r) return { ok: true, booked: false, watchMode: `Nothing was booked (watch mode). Relay would ${r.would}.`, start: r.start, riyadh: r.riyadh, meetLink: null };
  // A call made just now is always recorded. One found already there is recorded only when Relay may write now:
  // in watch mode, or while the dashboard holds Relay, the project's files stay as they are.
  if (!('already' in r) || mayRecord()) recordBooking(b, { uid: r.uid, start: r.start, riyadh: r.riyadh, meetLink: r.meetLink });
  return { ok: true, booked: true, ...('already' in r ? { already: true } : {}), start: r.start, riyadh: r.riyadh, meetLink: r.meetLink, invited: b.guest };
}

async function oneCallOf(b: Booker) {
  const { mine } = await callsOf(b).catch((e) => quiet(e));
  if (mine.length === 0) throw new RelayError('not_found', 'No upcoming call has this person\'s address as its guest. Leave the founder a note instead.');
  if (mine.length > 1) throw new RelayError('ambiguous', 'More than one upcoming call has this person as its guest. Leave the founder a note instead.');
  return mine[0] as (typeof mine)[number];
}

/** Moves the call of the person who wrote to another free time. Google tells the guests. */
export async function calendarMove(eventId: string, start: string) {
  const b = await bookerOf(eventId, true, true);
  const call = await oneCallOf(b);
  let r: Awaited<ReturnType<typeof cal.move>>;
  try {
    r = await cal.move({ uid: call.uid }, start);
  } catch (e) {
    quiet(e);
  }
  if ('would' in r) return { ok: true, moved: false, watchMode: `Nothing was moved (watch mode). Relay would ${r.would}.`, from: r.from, start: r.start, riyadh: r.riyadh, meetLink: r.meetLink };
  // The call was already at that time (the founder moved it, or this is a retry). The project's file is brought in line
  // only when Relay may write now: never in watch mode, never while the dashboard holds Relay.
  if ('already' in r && !mayRecord()) return { ok: true, moved: true, already: true, from: r.from, start: r.start, riyadh: r.riyadh, meetLink: r.meetLink };
  const now = riyadhDateTime(r.start);
  // The row follows the event. After a retry the event is already at its new time and the old one is not known:
  // the row is then this person's one dated row.
  const was = 'already' in r ? null : riyadhDateTime(r.from);
  let recorded = false;
  let inPlace = false;
  try {
    inPlace = readCsv(BOOKINGS()).some((row) => rowAt(row, now) && isGuest(row.official_email, b));
    if (!inPlace) {
      recorded = rewriteCsvRow(
        BOOKINGS(),
        (row) => isGuest(row.official_email, b) && (was ? rowAt(row, was) : (row.date_riyadh ?? '').trim() !== ''),
        (row) => {
          const old = `${(row.date_riyadh ?? '').trim()} ${(row.time_riyadh ?? '').trim().slice(0, 5)}`;
          row.date_riyadh = now.date;
          row.time_riyadh = now.time;
          row.their_timezone = '';
          row.notes = `${row.notes ?? ''} Moved by Relay on ${riyadhStamp(new Date()).slice(0, 10)} from ${old} at their request (${eventId}).`.trim();
        },
      );
    }
  } catch {
    recorded = false;
  }
  if (!('already' in r) || recorded) noteForFounder(`Moved: ${call.name}, now ${r.riyadh} Riyadh${recorded || inPlace ? '' : '; the bookings.csv row was not found, update it'}.`, eventId);
  return { ok: true, moved: true, ...('already' in r ? { already: true } : {}), from: r.from, start: r.start, riyadh: r.riyadh, meetLink: r.meetLink };
}

/** Cancels the call of the person who wrote. Google tells the guests. */
export async function calendarCancel(eventId: string) {
  const b = await bookerOf(eventId, true, true, true);
  const call = await oneCallOf(b);
  const r = await cal.cancel({ uid: call.uid });
  if ('would' in r) return { ok: true, cancelled: false, watchMode: `Nothing was cancelled (watch mode). Relay would ${r.would}.`, start: r.start, riyadh: r.riyadh };
  const was = riyadhDateTime(r.start);
  let recorded = false;
  try {
    recorded = rewriteCsvRow(
      BOOKINGS(),
      (row) => rowAt(row, was) && isGuest(row.official_email, b),
      (row) => {
        row.date_riyadh = '';
        row.time_riyadh = '';
        row.notes = `${row.notes ?? ''} Cancelled at their request on ${riyadhStamp(new Date()).slice(0, 10)} (was ${was.date} ${was.time}; Relay, ${eventId}).`.trim();
      },
    );
  } catch {
    recorded = false;
  }
  noteForFounder(`Cancelled at their request: ${call.name}, was ${r.riyadh} Riyadh${recorded ? '' : '; the bookings.csv row was not found, update it'}.`, eventId);
  return { ok: true, cancelled: true, start: r.start, riyadh: r.riyadh };
}

/** Adds the recording witness (the founder's standing rule for a call that may not be recorded) to this person's call. */
export async function calendarWitness(eventId: string) {
  const b = await bookerOf(eventId, false);
  const w = calendarSettings().witness;
  if (!w.email) {
    noteForFounder(`No recording for ${b.name}: no witness is set in your settings, so nobody was added. The call stands; decide whether to add someone.`, eventId);
    return { ok: true, added: false, noWitness: 'No witness is set, so nobody was added. The call stands, and the founder was told.' };
  }
  const call = await oneCallOf(b);
  const r = await cal.addWitness({ uid: call.uid });
  if ('would' in r) return { ok: true, added: false, watchMode: `Nothing was changed (watch mode). Relay would ${r.would}.`, riyadh: r.riyadh };
  if (!('already' in r)) noteForFounder(`No recording for ${call.name} (${r.riyadh} Riyadh): ${w.name || w.email} was added to the call as witness.`, eventId);
  return { ok: true, added: true, ...('already' in r ? { already: true } : {}), riyadh: r.riyadh };
}

/** The upcoming interview calls on the calendar, for the founder's own sessions. */
export async function calendarBookings() {
  if (inWake()) throw new RelayError('not_allowed', 'A wake cannot list the calendar.');
  const r = await cal.findBookings();
  const inFile = new Set(readCsv(BOOKINGS()).map((row) => `${(row.date_riyadh ?? '').trim()} ${(row.time_riyadh ?? '').trim().slice(0, 5)}`));
  return { ok: true, count: r.count, bookings: r.bookings.map((x) => ({ name: x.name, riyadh: x.riyadh, meet: Boolean(x.meetLink), guests: x.guests.length, inBookingsFile: inFile.has(riyadhStamp(new Date(x.start))) })) };
}

export function queuePlan(rows: string) {
  const plan = planQueue(parseRanges(rows), loadSentIndex());
  const marks = plan.unusableMarks;
  return {
    ok: true,
    // A mark that names nobody blocks nobody: the person it was meant for may be in these rows.
    ...(marks.length > 0 ? { warning: `${marks.length} "do not contact" mark${marks.length === 1 ? ' names' : 's name'} nobody Relay can recognise, so ${marks.length === 1 ? 'it blocks' : 'they block'} nobody yet: ${marks.slice(0, 3).join('; ')}. Complete the row (address or full name) before sending.` } : {}),
    toSend: plan.next.length,
    first: plan.next.slice(0, 3).map((r) => `${r.qno} ${r.email}`),
    alreadyLogged: plan.alreadyLogged,
    duplicateAddress: plan.duplicateAddress.length,
    alreadyInSentFolder: plan.alreadyInSent.length,
    doNotContact: plan.doNotContact.length,
    doNotContactRows: plan.doNotContact.slice(0, 50),
    ...(plan.notices.length > 0 ? { doNotContactNotices: plan.notices.slice(0, 10) } : {}),
    sentLast24h: sentInLast24h(loadSentIndex()),
    dailyLimit: config().limits.emailsPer24h,
    mode: readMode(),
  };
}

/** Starts a queue run as its own background process (it paces itself for an hour or more) and returns at once. */
export function queueStart(rows: string, max: number): { ok: true; started: true; log: string; max: number } {
  if (inWake()) throw new RelayError('not_allowed', 'A wake can only answer the events it was started for.');
  parseRanges(rows); // fail early on a bad range
  if (!Number.isInteger(max) || max < 1 || max > 60) throw new RelayError('usage', 'max is the number of emails for this run, 1 to 60.');
  ensureHome();
  const log = path.join(FILES.logs, `queue-${new Date().toISOString().replace(/[:.]/g, '-')}.log`);
  const out = fs.openSync(log, 'a');
  const child = spawn(process.execPath, [path.join(TOOL_ROOT, 'src', 'cli.ts'), 'queue', 'send', '--rows', rows, '--max', String(max)], {
    detached: true,
    stdio: ['ignore', out, out],
    env: process.env,
  });
  child.unref();
  fs.closeSync(out);
  return { ok: true, started: true, log, max };
}
