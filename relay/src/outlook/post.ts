// The way an answer leaves from the KFUPM mailbox. Only the watcher can send there, because only one process can
// use Relay's Chrome. So whoever writes an answer (a wake, the command line) leaves a request, and the watcher
// takes it after its next look at the inbox.
//
// A request is one small file whose ending says how far it is: ask -> work -> pressed -> done. Each step is a
// rename, which only one process can win. The one who asked can take the request back until it is "pressed"; from
// then on it counts as sent, even if everything stops in that moment. No answer is ever tried a second time.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { HOME_DIR, config, ensureHome, isOwnAddress, isProtected, kfupmNow, kfupmUser } from '../config.ts';
import { readMode, sendBlock } from '../control.ts';
import { doNotContact } from '../donotcontact.ts';
import { openStopFor } from '../stops.ts';
import { RelayError, describe } from '../errors.ts';
import { findEvent, readEvents, setEventState, type RelayEvent } from '../events.ts';
import { checkContent } from '../gmail/send.ts';
import { alive } from '../lock.ts';
import { normalise } from '../prospects.ts';
import { addSentLine, sentLines, went, keepAnswer } from '../sentlog.ts';
import { callLinks, letters, soundsLikeMany } from '../text.ts';
import { DRAFT_LEFT, stop, type AnswerJob, type Answered } from './answer.ts';
import type { FormRead, Pill } from './compose.ts';
import type { OnMessage, PaneRead } from './page.ts';
import { loadSnapshot, newText } from './thread.ts';
import type { TabRow } from './watch.ts';

const DIR = path.join(HOME_DIR, 'kfupm-out');
type Stage = 'ask' | 'work' | 'pressed' | 'done';
const file = (id: string, stage: Stage | 'taken-back') => path.join(DIR, `${id}.${stage}`);

/** More other people than this on the message, and the answer waits for the founder (the same number as for Gmail). */
const MAX_OTHERS = 5;
/** How many answers leave the KFUPM mailbox in 24 hours, when the settings give no number. */
export const DAY_LIMIT = 5;
/**
 * How long the steps may take. An answer has `answerMs` in all, and Send is not pressed any more once less than
 * `proofMs` of it is left: that is what looking for the email in Sent Items can take. Tests shorten these.
 */
export const times = { everyMs: 500, claimMs: 100_000, doneMs: 5 * 60_000, oldMs: 3 * 60_000, answerMs: 5 * 60_000, proofMs: 2 * 60_000 };
/** The longest that askWatcher waits for one answer. */
export const longestMs = () => times.doneMs + times.proofMs;

export interface Ask {
  id: string;
  at: string;
  /** The process that waits for the outcome. */
  pid: number;
  /** The event answered. Empty for a test between the founder's own two addresses. */
  event: string;
  subject: string;
  text: string;
  /**
   * A test. 'send' answers a test message from the founder's own Gmail address, to that address. 'rehearse' does everything
   * but Send: on the newest message from that address, or on the event given.
   */
  test?: 'rehearse' | 'send';
  /** Answer an event that is closed already (the command line's --force). */
  force?: boolean;
  /** A rehearsal before a call is moved or cancelled: it also says when the founder never wrote in that conversation. */
  wrote?: boolean;
}

export interface Outcome {
  sent: 'yes' | 'unsure' | 'no';
  /** Why it was not sent, or what is unsure. */
  code?: string;
  message?: string;
  to?: string;
  cc?: string[];
  /** The form as it was, for a test. */
  form?: FormRead;
  /** What would have stopped the answer, had this not been a rehearsal. */
  said?: string[];
  /** For the test between the founder's own two addresses: what Outlook showed after Send. */
  trace?: string[];
  /** The watcher never said how it went, so it may not have told the founder either. */
  silent?: true;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function readJson<T>(name: string): T | null {
  try {
    return JSON.parse(fs.readFileSync(name, 'utf8')) as T;
  } catch {
    return null;
  }
}

function writeJson(name: string, value: unknown): void {
  const tmp = `${name}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value), { mode: 0o600 });
  fs.renameSync(tmp, name);
}

/** Moves a request to its next step. False when another process moved it first. */
function step(id: string, from: Stage, to: Stage | 'taken-back'): boolean {
  try {
    fs.renameSync(file(id, from), file(id, to));
    return true;
  } catch {
    return false;
  }
}

const remove = (id: string, ...stages: (Stage | 'taken-back')[]) => stages.forEach((s) => fs.rmSync(file(id, s), { force: true }));

function listed(stage: Stage): string[] {
  try {
    return fs.readdirSync(DIR).filter((f) => f.endsWith(`.${stage}`)).map((f) => f.slice(0, -stage.length - 1));
  } catch {
    return [];
  }
}

/** True while an answer waits to be sent from the KFUPM mailbox. */
export const waiting = (): boolean => listed('ask').length > 0;

/**
 * The events whose answers are on their way through the watcher at this moment. A request that nobody has taken yet
 * counts only while its writer runs: the watcher sends nothing for a run that has ended. The steps are looked at in
 * their order, so a request that moves on meanwhile is still seen.
 */
export const onTheWay = (): string[] =>
  (['ask', 'work', 'pressed'] as const).flatMap((stage) =>
    listed(stage).flatMap((id) => {
      const ask = readJson<Ask>(file(id, stage));
      return ask?.event && (stage !== 'ask' || alive(ask.pid)) ? [ask.event] : [];
    }),
  );

/** True while an answer to this event is on its way. */
export const inProgress = (eventId: string): boolean => onTheWay().includes(eventId);

// ---- The one who asks ------------------------------------------------------------------------------------------

/**
 * Asks the watcher to send an answer and waits for the outcome. `beat` runs at every look, to keep the caller's
 * own lock fresh. Throws when nothing was sent; the answer is then still the caller's.
 */
export async function askWatcher(o: Omit<Ask, 'id' | 'at' | 'pid'>, beat: () => void = () => undefined): Promise<Outcome> {
  ensureHome();
  fs.mkdirSync(DIR, { recursive: true, mode: 0o700 });
  const id = `a-${crypto.randomBytes(6).toString('hex')}`;
  const ask: Ask = { id, at: new Date().toISOString(), pid: process.pid, ...o };
  writeJson(file(id, 'ask'), ask);
  const start = Date.now();
  /** Takes the request back. True when it was not pressed yet: then it never will be. */
  const takeBack = (): boolean => {
    const mine = step(id, 'ask', 'taken-back') || step(id, 'work', 'taken-back');
    remove(id, 'taken-back');
    return mine;
  };
  for (;;) {
    await sleep(times.everyMs);
    beat();
    const outcome = readJson<Outcome>(file(id, 'done'));
    if (outcome) {
      remove(id, 'done');
      if (outcome.sent !== 'no' || outcome.form) return outcome;
      throw new RelayError(outcome.code ?? 'outlook_not_sent', outcome.message ?? 'Not sent.');
    }
    const waited = Date.now() - start;
    if (waited > times.claimMs && step(id, 'ask', 'taken-back')) {
      remove(id, 'taken-back');
      throw new RelayError('outlook_busy', 'Not sent: the background watcher did not take the answer in time.');
    }
    if (waited <= times.doneMs) continue;
    if (takeBack()) throw new RelayError('outlook_busy', 'Not sent: sending from the KFUPM mailbox took too long and was given up.');
    if (fs.existsSync(file(id, 'done'))) continue;
    // Send was pressed, and the watcher has not said how it went: it records that itself.
    if (waited > times.doneMs + times.proofMs) return { sent: 'unsure', silent: true, message: 'the background watcher never said how it went' };
  }
}

// ---- The watcher -----------------------------------------------------------------------------------------------

/** How many answers left the KFUPM mailbox through Relay in the last 24 hours. Throws when that cannot be known. */
export function sentLast24h(now = Date.now()): number {
  return sentLines().filter((l) => l.channel === 'kfupm' && went(l) && !(now - Date.parse(l.at) >= 24 * 3600_000)).length;
}

/** Calls booked in the last 24 hours whose confirmation has not left yet: each takes one of the day's answers. */
export function owedCalls(except?: string): number {
  let lines: string[];
  try {
    lines = fs.readFileSync(path.join(HOME_DIR, 'booked.jsonl'), 'utf8').split('\n');
  } catch {
    return 0;
  }
  const waiting = new Set<string>();
  for (const line of lines) {
    try {
      const b = JSON.parse(line) as { at: string; event: string; thread: string };
      if (b.thread.startsWith('kfupm:') && b.event !== except && Date.now() - Date.parse(b.at) < 24 * 3600_000 && findEvent(b.event).state === 'new') waiting.add(b.event);
    } catch {
      // a cut line, or an event that is gone
    }
  }
  return waiting.size;
}

/** Everything that can forbid an answer whatever the page shows. Runs before the work starts and again right before Send. */
export function gates(ask: Ask): void {
  if (!alive(ask.pid)) stop('the run that wrote this answer has ended');
  if (ask.test !== 'rehearse') {
    const block = sendBlock('email');
    if (block) throw new RelayError('blocked', `Not sent: ${block}.`);
    const limit = kfupmNow().emailsPer24h ?? DAY_LIMIT;
    const used = sentLast24h();
    const owed = ask.test ? 0 : owedCalls(ask.event);
    if (used + owed >= limit) throw new RelayError('daily_limit', `Not sent: ${used} answers left the KFUPM mailbox in the last 24 hours${owed > 0 ? `, ${owed} booked calls still to be confirmed,` : ''} and the limit is ${limit}.`);
  }
  if (!ask.event) {
    if (!ask.test) throw new RelayError('no_event', 'Not sent: the request names no event.');
    return; // a test between the founder's own two addresses
  }
  const event = findEvent(ask.event);
  if (event.channel !== 'kfupm' || event.kind !== 'reply') throw new RelayError('not_allowed', `Event ${event.id} is not a reply in the KFUPM mailbox.`);
  const hit = doNotContact().match(event.from, event.name);
  if (hit) throw new RelayError('do_not_contact', `Not sent: ${hit.who} is marked "do not contact" in the founder's files. This person gets no message.`);
  if (isProtected(normalise(event.from))) throw new RelayError('protected_address', 'Not sent: this is an address Relay never writes to.');
  if (ask.test === 'rehearse') return;
  refuseStop([event.from]);
  if (ask.test) throw new RelayError('not_allowed', 'A test email goes to your own addresses only.');
  if (readMode() !== 'live') throw new RelayError('outlook_send_not_ready', 'Not sent: Relay is in watch mode.');
  if (!kfupmNow().send) throw new RelayError('outlook_send_not_ready', 'Not sent: sending from the KFUPM mailbox is switched off in the settings, or the two-message test (./relay outlook test --send) is not done.');
  if (event.state !== 'new' && !ask.force) throw new RelayError('already_handled', `Event ${event.id} is already ${event.state}. Nothing sent.`);
}

/** A mail of theirs may ask to stop, and the founder has not closed its note: nothing leaves by itself. */
function refuseStop(addresses: string[]): void {
  const stop = openStopFor(addresses);
  if (stop) throw new RelayError('blocked', `Not sent: a mail of ${stop.address} may ask you to stop writing, and its note is open (./relay notes close ${stop.event}).`);
}

const bare = (subject: string) => letters(subject.replace(/^(?:\s*(?:re|fw|fwd|aw|رد)\s*:)+/i, ''));
const everyone = (form: FormRead): Pill[] => [...form.to, ...form.cc, ...form.bcc];
const shown = (p: Pill) => p.address || p.name || 'someone';
/** A line as Outlook's form gives it back: without the characters that take no room (compose.ts reads it the same way). */
const visible = (line: string) => line.replace(/[\u200b-\u200f\u2060\ufeff]/g, '').replace(/[\s\u00a0]+/g, ' ').trim();

/** Someone on the form who is marked "do not contact". */
function blockedOnForm(form: FormRead): string | null {
  const blocked = doNotContact();
  return everyone(form).map((p) => blocked.match(p.address, p.name)).find((h) => h !== null)?.who ?? null;
}

/** Someone on the form whom Relay never writes to (neverWriteTo, the witness, the confirmation address). */
const neverOnForm = (form: FormRead): string | null => everyone(form).find((p) => isProtected(p.address))?.address ?? null;

/** Someone blocked among the others gets a reason of its own: the draft is then for the sender alone. */
function refuseBlocked(form: FormRead): void {
  const hit = blockedOnForm(form);
  if (hit) throw new RelayError('only_sender', `Not sent: ${hit} is on the message and is marked "do not contact".`);
  const never = neverOnForm(form);
  if (never) throw new RelayError('only_sender', `Not sent: ${never} is on the message and is an address Relay never writes to.`);
}

/** Outlook's own words for a list: PublicDL, PrivateDL, GroupMailbox. */
const IS_LIST = /DL$|Group/i;

/** A mailing list, by Outlook's word for it or by its name. What is wrong with it, or null. */
function manyBehind(p: { name: string; address: string; kind?: string }): string | null {
  const who = p.address || p.name;
  if (IS_LIST.test(p.kind ?? '')) return `${who} is a mailing list, and nobody can see who is on it`;
  if (soundsLikeMany(p.address, p.name)) return `${who} sounds like a mailing list, and nobody can see who is on it`;
  return null;
}

/** Outlook's words for one mailbox (Microsoft's list of mailbox types). The others are lists, public folders or "unknown". */
const ONE_MAILBOX = ['Mailbox', 'OneOff', 'Contact', 'ImplicitContact', 'User'];

/** The same for a recipient on the form, where Outlook has to say that it is one mailbox. */
function notOnePerson(p: Pill): string | null {
  const many = manyBehind(p);
  if (many) return many;
  // Outlook knows the people of the university. An address there that it takes for an outside one can be anything.
  const domain = kfupmUser().split('@')[1] as string;
  const inside = p.address.endsWith(`@${domain}`) || p.address.endsWith(`.${domain}`);
  if (!ONE_MAILBOX.includes(p.kind ?? '') || (p.kind === 'OneOff' && inside)) return `Outlook does not say whether ${p.address} is one person or a mailing list`;
  return null;
}

/** A mailing list among the people of a message that was read: the answer is then for the sender alone. */
export function listOnMessage(pane: Pick<PaneRead, 'to' | 'cc' | 'people'>, sender: string): string | null {
  return peopleOn(pane).filter((p) => normalise(p.address) !== normalise(sender) && !isOwnAddress(p.address)).map(manyBehind).find((why) => why !== null) ?? null;
}

/**
 * The people their message shows on its To and Cc lines. Outlook keeps an address for each; someone who is only
 * named on the line, without one, stays in the list with the name alone.
 */
export function peopleOn(pane: Pick<PaneRead, 'to' | 'cc' | 'people'>): OnMessage[] {
  const people = [...(pane.people ?? [])];
  for (const piece of `${pane.to};${pane.cc}`.split(/[;\n]/)) {
    const name = piece.replace(/<[^<>]*>/g, ' ').trim();
    if (letters(name) && !people.some((p) => letters(p.name) === letters(name) || p.address === normalise(name))) people.push({ name, address: normalise(/<([^<>\s]+@[^<>\s]+)>/.exec(piece)?.[1] ?? '') });
  }
  return people;
}

/** Was this recipient on their message? By address wherever Outlook gives one: a name can be anybody's. */
const wasOn = (p: Pill, people: OnMessage[]): boolean => people.some((q) => (q.address ? normalise(q.address) === normalise(p.address) : letters(q.name) !== '' && letters(q.name) === letters(p.name)));

const NOT_SHOWN = 'is on the form but is not shown on their message';

/** Is the form what it has to be: from the founder, to the person who wrote, a copy to the other address, this text, this message? */
export function judgeForm(form: FormRead, want: { to: string; copy: string; subject: string; lines: string[]; message: string; people?: OnMessage[] }): string | null {
  const from = kfupmUser();
  if (form.forms !== 1) return `${form.forms} answer forms are open`;
  if (!form.send) return 'the form has no Send button that can be pressed';
  if (form.from !== from) return `the form sends from ${form.from || 'an address that cannot be read'}, not from ${from}`;
  if (form.bcc.length > 0) return 'the form has someone in Bcc';
  const nameless = everyone(form).find((p) => !p.address);
  if (nameless) return `Outlook shows no address, or more than one, for ${nameless.name || 'one of the recipients'}`;
  // "Reply all" puts the person who wrote in To. Anyone else there or in Cc was on their message.
  if (form.to.filter((p) => normalise(p.address) === want.to).length !== 1) return `the form is not addressed to ${want.to} (it is to ${form.to.map(shown).join(', ') || 'nobody'})`;
  if (!everyone(form).some((p) => normalise(p.address) === want.copy)) return `${want.copy} is not on the form: every email goes to both of your addresses`;
  const others = everyone(form).filter((p) => normalise(p.address) !== want.to && !isOwnAddress(p.address));
  if (others.length > MAX_OTHERS) return `there are ${others.length} other people on the message`;
  // "Reply all" also goes to every address the sender asks for in a Reply-To line, which the message does not show.
  const hidden = others.find((p) => !wasOn(p, want.people ?? []));
  if (hidden) return `${shown(hidden)} ${NOT_SHOWN}`;
  if (bare(form.subject) !== bare(want.subject)) return `the form's subject is "${form.subject.slice(0, 80)}"`;
  const lines = want.lines.map(visible).filter(Boolean);
  if (lines.length === 0 || form.lines.join('\n') !== lines.join('\n')) return 'the text in the form is not the answer';
  const text = want.lines.join('\n');
  if (form.links.some((l) => !text.includes(l.replace(/\/$/, '')))) return 'a link in the form leads somewhere else than its text says';
  if (form.quoteFrom !== want.to) return `the form answers a message from ${form.quoteFrom || 'an unknown sender'}`;
  // The quoted message has to be the one that was open. Its first words are enough, and a very short one is compared whole.
  const message = letters(want.message).slice(0, 80);
  if (!message) return 'their message has no text that the quoted one could be compared with';
  if (!letters(form.quoteText).includes(message)) return 'the form quotes another message';
  return null;
}

/** An answer line by line, as it is typed into the form. */
export const linesOf = (text: string): string[] => text.split('\n').map((l) => l.replace(/[\s\u00a0]+/g, ' ').trim());

/** A later reply of the same person in the same conversation that waits too: that one is to be answered. */
export function newerFrom(event: RelayEvent): RelayEvent | null {
  const at = event.shownAt ?? '';
  return readEvents().filter((e) => e.channel === 'kfupm' && e.kind === 'reply' && e.id !== event.id && e.threadId === event.threadId && e.state === 'new' && (e.shownAt ?? '') > at && normalise(e.from) === normalise(event.from)).at(-1) ?? null;
}

export function sayNewer(newer: RelayEvent): never {
  throw new RelayError('newer_message', `They wrote again after that message: event ${newer.id}. Nothing sent. The newest message is the one to answer, with what this one said in mind. If ${newer.id} is one of your events, answer it. Close this event with event_done.`);
}

/** Looks for signs that the message was answered already, or that the conversation went on. Throws when it finds one. */
export function stillOpen(event: RelayEvent, inbox: TabRow[], sent: TabRow[], drafts: TabRow[]): void {
  const at = event.shownAt as string;
  const same = (r: TabRow) => r.convId === event.threadId;
  // The founder's own emails: from KFUPM they are in Sent Items, from Gmail their copy is in the inbox.
  const own = [...sent.filter(same), ...inbox.filter((r) => same(r) && isOwnAddress(r.from))];
  if (own.some((r) => r.time && r.time > at)) throw new RelayError('already_answered', 'You already answered in this conversation after that message. Nothing sent.');
  if (own.some((r) => r.time === at)) stop('an email of yours in that conversation has the same minute as their message, so it may be answered already');
  if (own.some((r) => !r.time)) stop('an email of yours in that conversation shows no time, so it may be answered already');
  if (drafts.some(same)) stop('there is a draft in that conversation: you are writing there, or an answer of Relay was left there');
  const later = inbox.filter((r) => same(r) && !isOwnAddress(r.from) && (!r.time || r.time > at));
  if (later.length === 0) return;
  const newer = newerFrom(event);
  if (newer && later.every((r) => normalise(r.from) === normalise(event.from))) sayNewer(newer);
  stop('the conversation went on after that message');
}

export interface Bench {
  /** The rows of the look that was just made. */
  rows: TabRow[];
  /** Reads the inbox further down. Throws when it cannot be read that far. */
  read(reached: (row: TabRow) => boolean): Promise<TabRow[]>;
  /** A message that shows as unread is about to be opened: it is marked unread again afterwards. */
  opens(row: TabRow, what: string): void;
  answer(job: AnswerJob): Promise<Answered>;
  /** The event a row stands for. */
  idOf(row: TabRow): string;
  /** Runs one piece of work and gives up on it after so long. */
  limited<T>(ms: number, work: Promise<T>): Promise<T>;
  log?(line: string): void;
  note?(text: string): void;
}

/**
 * Writes down that an answer went out. Runs in the watcher, so that it holds even when the one who asked is gone.
 * Never throws: the email has left. What could not be written down is told to the founder.
 */
function record(ask: Ask, r: { sent: 'yes' | 'unsure'; to: string; cc: string[]; why?: string }, b: Pick<Bench, 'log' | 'note'>): void {
  const what = ask.test ? 'test email' : `answer to ${ask.event}`;
  const missed: string[] = [];
  const attempt = (name: string, work: () => void) => {
    try {
      work();
    } catch {
      missed.push(name);
    }
  };
  let thread: string | null = null;
  attempt('the event', () => {
    if (!ask.test) thread = findEvent(ask.event).threadId;
  });
  attempt('the list of sent emails', () => {
    addSentLine({ kind: ask.test ? 'test' : 'reply', channel: 'kfupm', to: r.to, cc: r.cc, subject: ask.subject, ...(ask.test ? {} : { eventId: ask.event, thread }), ...(r.sent === 'unsure' ? { unsure: true } : {}) });
  });
  attempt('the text of the answer', () => {
    if (!ask.test) keepAnswer(findEvent(ask.event).from, ask.text);
  });
  attempt('the event\'s state', () => {
    if (!ask.test) setEventState(ask.event, 'handled', r.sent === 'yes' ? `replied to ${r.to} from KFUPM` : `Send was pressed in KFUPM Outlook for ${r.to}; not confirmed (${r.why ?? 'unknown'})`);
  });
  // Ids and codes only: the log is a plain file that stays, and names no one.
  attempt('the log', () => b.log?.(`KFUPM: ${what} ${r.sent === 'yes' ? 'sent' : 'not confirmed'}`));
  attempt('a note', () => {
    if (r.sent === 'unsure') b.note?.(`Relay pressed Send on an answer to ${r.to} in KFUPM Outlook and could not see it in Sent Items afterwards (${r.why ?? 'unknown'}). It will not send it again: look in Sent Items and Drafts before you write to them.`);
    if (missed.length > 0) b.note?.(`An answer to ${r.to} left KFUPM Outlook, and Relay could not write down ${missed.join(' and ')}. Do not answer that person's last message again.`);
  });
}

function finish(ask: Ask, outcome: Outcome): void {
  // Somebody who is gone reads nothing: the outcome is in the event and the log.
  try {
    if (alive(ask.pid)) writeJson(file(ask.id, 'done'), outcome);
  } catch {
    // Whoever waits gives up by itself. A request that stayed would keep that person "busy" for good.
  } finally {
    remove(ask.id, 'ask', 'work', 'pressed');
  }
}

/** Is every tab of the inbox read back to before this time? The last dated row decides: pinned rows stand on top. */
function readBackTo(rows: TabRow[], at: string): boolean {
  return [...new Set(rows.map((r) => r.tab))].every((tab) => {
    const last = rows.filter((r) => r.tab === tab && r.time).at(-1);
    return Boolean(last?.time && last.time < at);
  });
}

/** Everything about one request that does not need the page, and the job for the part that does. */
async function jobFor(ask: Ask, b: Bench, deadline: number, state: { pressed: boolean; said: string[]; trace: string[] }): Promise<{ job: AnswerJob; to: string }> {
  const gmail = normalise(config().gmail.user);
  let to: string;
  let row: TabRow | undefined;
  let before: AnswerJob['before'] = () => undefined;
  let opened: AnswerJob['opened'] = () => null;
  const own = !ask.event;
  if (own) {
    // Between the founder's own two addresses only: the message answered is one from the Gmail address, and so is the recipient.
    to = gmail;
    row = b.rows.find((r) => normalise(r.from) === gmail && r.time && (ask.test === 'rehearse' || bare(r.subject) === bare(ask.subject)));
    if (!row) throw new RelayError('not_there_yet', 'The message to answer is not in the KFUPM inbox yet.');
  } else {
    const event = findEvent(ask.event);
    to = normalise(event.from);
    const at = event.shownAt;
    if (!at) return stop('Outlook showed no time for their message');
    // The founder's copy of an answer from Gmail can be in the other tab than their message: both are read back to it.
    let inbox = b.rows;
    if (!readBackTo(inbox, at)) inbox = await b.read((r) => Boolean(r.time && r.time < at));
    row = inbox.find((r) => b.idOf(r) === event.id);
    if (!row) return stop('their message is not in the inbox any more (moved, archived or deleted)');
    const snapshot = loadSnapshot(event.id);
    if (!snapshot.full && !ask.force) return stop('only the first line of their message could be read');
    before = (sent, drafts) => {
      if (ask.wrote && !sent.some((r) => r.convId === event.threadId) && !inbox.some((r) => r.convId === event.threadId && isOwnAddress(r.from))) state.said.push('you never wrote in that conversation, as far as Relay can see');
      // A rehearsal stops here too: nothing is opened beside a draft of the founder's, or after an answer.
      stillOpen(event, inbox, sent, drafts);
    };
    opened = (pane) => {
      if (!snapshot.full) return null;
      const now = newText(pane.bodies);
      return letters(now) === letters(snapshot.text) && callLinks(now) === callLinks(snapshot.text) ? null : 'the message Outlook opened is not the one this answer was written for';
    };
  }
  const lines = linesOf(checkContent('reply', ask.subject, ask.text));
  // The kit's rule: both of their addresses on every email. An answer from KFUPM has the Gmail address on it, and the
  // test, which goes to the Gmail address, has the KFUPM one.
  const copy = own ? kfupmUser() : gmail;
  const subject = own ? row.subject : ask.subject;
  const judge = (form: FormRead, pane: PaneRead) => judgeForm(form, { to, copy, subject, lines, message: pane.bodies.find((t) => t.trim()) ?? '', people: peopleOn(pane) });
  const job: AnswerJob = {
    row,
    // A rehearsal answers a copy of some outreach email of the founder's, with that person on it: the sender only.
    how: own && ask.test === 'rehearse' ? 'Reply' : 'Reply all',
    lines,
    copy,
    since: row.time as string,
    before,
    ...(ask.wrote ? { conv: row.convId } : {}),
    opened,
    judge: (form, pane) => {
      if (own && everyone(form).some((p) => !isOwnAddress(p.address))) return 'a test goes to your own two addresses only';
      refuseBlocked(form);
      const wrong = judge(form, pane);
      if (wrong?.endsWith(NOT_SHOWN)) throw new RelayError('only_sender', `Not sent: ${wrong}.`);
      if (wrong) return wrong;
      if (everyone(form).some((p) => normalise(p.address) === to && IS_LIST.test(p.kind ?? ''))) return `${to} is a mailing list, and nobody can see who is on it`;
      // Last, because then every other recipient is known by address and was on their message.
      const many = everyone(form).filter((p) => normalise(p.address) !== to && !isOwnAddress(p.address)).map(notOnePerson).find((why) => why !== null);
      if (many) throw new RelayError('only_sender', `Not sent: ${many}.`);
      return null;
    },
    // The marks, the dashboard and the mode may have changed while the form was filled: all of it is looked at again.
    lastCheck: (form) => {
      gates(ask);
      refuseBlocked(form);
      refuseStop(everyone(form).map((p) => p.address));
    },
    arm: () => {
      if (Date.now() > deadline) stop('it took too long');
      if (!step(ask.id, 'work', 'pressed')) stop('the request was taken back');
      state.pressed = true;
    },
    disarm: () => {
      step(ask.id, 'pressed', 'work');
      state.pressed = false;
    },
    send: ask.test !== 'rehearse',
    ...(ask.test === 'send' ? { trace: (line: string) => state.trace.push(line) } : {}),
  };
  return { job, to };
}

/** The reader is gone (the page froze, or asks for a sign-in): the next look starts it again and sees what is left. */
const READER_GONE = ['outlook_sign_in', 'outlook_unreadable', 'outlook_unreachable', 'browser_down', 'browser_busy'];

/** Sends the answers that wait, one after the other. */
export async function serve(b: Bench): Promise<void> {
  for (const id of listed('ask').slice(0, 5)) {
    if (!step(id, 'ask', 'work')) continue; // taken back in this very moment
    const ask = readJson<Ask>(file(id, 'work'));
    if (!ask || ask.id !== id) {
      remove(id, 'work');
      continue;
    }
    const state = { pressed: false, said: [] as string[], trace: [] as string[] };
    const traced = () => (state.trace.length > 0 ? { trace: state.trace } : {});
    let to = '';
    let form: FormRead | null = null;
    try {
      if (Date.now() - Date.parse(ask.at) > times.oldMs) stop('the request is too old');
      gates(ask);
      const made = await jobFor(ask, b, Date.now() + times.answerMs - times.proofMs, state);
      to = made.to;
      if (made.job.row.unread) b.opens(made.job.row, ask.event || 'the test');
      const r = await b.limited(times.answerMs, b.answer(made.job));
      form = r.form;
      if (r.sent === 'no') {
        b.log?.('KFUPM: rehearsal of an answer done, nothing sent');
        finish(ask, { sent: 'no', to, form: r.form, ...(state.said.length > 0 ? { said: state.said } : {}) });
        continue;
      }
      const cc = r.form.cc.map((p) => p.address);
      record(ask, { sent: r.sent, to, cc, ...(r.why ? { why: r.why } : {}) }, b);
      finish(ask, { sent: r.sent, to, cc, ...(r.why ? { message: r.why } : {}), ...(ask.test ? { form: r.form } : {}), ...traced() });
    } catch (e) {
      const d = describe(e);
      if (state.pressed) {
        // Something broke after the click. Nobody knows whether it left: it counts as sent and the founder is told.
        const cc = form?.cc.map((p) => p.address) ?? [];
        record(ask, { sent: 'unsure', to, cc, why: d.message }, b);
        finish(ask, { sent: 'unsure', to, cc, message: d.message, ...traced() });
        continue;
      }
      const gone = READER_GONE.includes(d.code);
      if (d.message.includes(DRAFT_LEFT)) b.note?.(`Relay started an answer to ${to || 'someone'} in KFUPM Outlook, did not send it, and could not throw its draft away. Delete it from Drafts, or send it yourself: while it is there, Relay answers nothing in that conversation.`);
      const message = gone ? `${d.message} A draft Relay had started may be left in Outlook's Drafts.` : d.message;
      b.log?.(`KFUPM: ${ask.test ? 'test' : `answer to ${ask.event}`} not sent (${d.code})`);
      finish(ask, { sent: 'no', code: d.code === 'error' ? 'outlook_not_sent' : d.code, message: [message, ...state.trace].join('\n') });
      if (gone) throw e;
    }
  }
}

/** Outlook cannot be used now: whoever waits for an answer to go out is told at once. */
export function refuseAll(why: string): void {
  for (const id of listed('ask')) {
    if (!step(id, 'ask', 'work')) continue;
    const ask = readJson<Ask>(file(id, 'work'));
    if (ask) finish(ask, { sent: 'no', code: 'outlook_not_sent', message: `Not sent: ${why}` });
    else remove(id, 'work');
  }
}

/** At the watcher's start: requests that an earlier watcher left behind when it stopped. */
export function recover(b: Pick<Bench, 'log' | 'note'>): void {
  // Each request by itself: one that cannot be settled must not keep the others, or the watcher, from going on.
  const each = (stage: 'work' | 'pressed', settle: (ask: Ask) => void) => {
    for (const id of listed(stage)) {
      const ask = readJson<Ask>(file(id, stage));
      try {
        if (ask) settle(ask);
      } catch (e) {
        b.log?.(`KFUPM: an old request could not be settled (${describe(e).code})`);
      }
      remove(id, stage);
    }
  };
  each('work', (ask) => finish(ask, { sent: 'no', code: 'outlook_not_sent', message: 'Not sent: the background watcher was restarted.' }));
  each('pressed', (ask) => {
    const to = ask.test ? normalise(config().gmail.user) : normalise(readEvents().find((e) => e.id === ask.event)?.from ?? '');
    const why = 'the background watcher stopped while the email was going out';
    record(ask, { sent: 'unsure', to, cc: [], why }, b);
    finish(ask, { sent: 'unsure', to, cc: [], message: why });
  });
  // Outcomes that nobody came to read.
  for (const id of listed('done')) {
    try {
      if (Date.now() - fs.statSync(file(id, 'done')).mtimeMs > 3600_000) remove(id, 'done');
    } catch {
      // read in this moment
    }
  }
}
