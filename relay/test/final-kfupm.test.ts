// The rules of final.test.ts in the university mailbox, without a browser: the watcher's own serve() with a
// made-up page behind it.
import { RUNNING, setControl, setKfupm, write } from './env.ts';
import { USER, resetFake, seed, writes } from './calendar-fake.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import * as act from '../src/actions.ts';
import * as cal from '../src/calendar/book.ts';
import { riyadhInstant } from '../src/calendar/slots.ts';
import { FILES, HOME_DIR, ensureHome } from '../src/config.ts';
import { writeMode } from '../src/control.ts';
import { retry } from '../src/donotcontact.ts';
import { addEvent, findEvent, setEventState, type RelayEvent } from '../src/events.ts';
import { imapSeams } from '../src/gmail/imap.ts';
import { splitBody } from '../src/gmail/thread.ts';
import { gates, serve, times } from '../src/outlook/post.ts';
import { loadSnapshot, saveSnapshot } from '../src/outlook/thread.ts';

retry.pauseMs = 0;
times.everyMs = 10;
ensureHome();
const KF = 's200000000@kfupm.edu.sa';
const BODY = 'Dear Noor, I would like to know how you store water. Could we talk for 15 minutes next week?';
const people = [['Noor Alami', 'noor'], ['Sami Idris', 'sami'], ['Lina Dot', 'lina']] as const;
const address = (who: number) => `${people[who]![1]}@uni${who}.example.com`;
write('queue/send-queue.csv', `qno,organisation,person,email,segment,subject,body,source_file\n${people.map(([p], i) => `${i + 1},Uni ${i},${p},${address(i)},A,KFUPM student research,"${BODY}",l.csv`).join('\n')}\n`);
write('queue/sent-log.csv', `qno,email,result,time_riyadh,note\n${people.map((_, i) => `${i + 1},${address(i)},sent,2026-12-20 12:00,"sent from KFUPM Outlook"`).join('\n')}\n`);

type Row = { convId: string; from: string; name: string; subject: string; time: string; unread: boolean; preview: string; draft?: boolean };
const page = { inbox: [] as Row[], sent: [] as Row[], drafts: [] as Row[], pressed: 0, typed: 0 };
const ids = new Map<Row, string>();
let n = 0;
const at = (min: number) => `2026-12-22T10:${String(min).padStart(2, '0')}`;
function arrives(who: number, text: string, o: { thread?: string; cut?: string; min?: number; from?: string } = {}): string {
  const from = o.from ?? address(who);
  const name = people[who]![0];
  const id = `e-${String(++n).padStart(8, 'a')}`;
  const now = new Date().toISOString();
  const shownAt = at(o.min ?? 10);
  const convId = o.thread ?? `conv-${n}`;
  addEvent({ id, at: now, channel: 'kfupm', kind: 'reply', from, name, subject: 'RE: KFUPM student research', threadId: convId, uid: 0, messageId: null, receivedAt: now, shownAt, reason: 't', inThread: true, state: 'new' } as RelayEvent);
  saveSnapshot({ event: id, convId, savedAt: now, from, name, subject: 'RE: KFUPM student research', shownFrom: `${name}<${from}>`, receivedAt: now, to: '', cc: '', people: [{ name: 'Farah', address: KF }], text, full: true, ...(o.cut ? { cut: o.cut } : {}) });
  const row: Row = { convId, from, name, subject: 'RE: KFUPM student research', time: shownAt, unread: false, preview: '' };
  page.inbox.unshift(row);
  ids.set(row, id);
  return id;
}
const wrote = (conv: string, time: string) => page.sent.unshift({ convId: conv, from: KF, name: 'Farah Example', subject: 'KFUPM student research', time, unread: false, preview: '' });
const bench = {
  get rows() { return page.inbox; },
  read: async () => page.inbox,
  opens: () => undefined,
  idOf: (r: Row) => ids.get(r) ?? 'none',
  limited: async (_: number, work: Promise<unknown>) => work,
  answer: async (job: any) => {
    job.before(page.sent, page.drafts);
    page.typed++;
    const form = { to: [{ name: job.row.name, address: job.row.from, kind: 'OneOff' }], cc: [{ name: 'Farah', address: 'farah.example@gmail.com', kind: 'OneOff' }], bcc: [] };
    if (!job.send) return { sent: 'no', form };
    job.lastCheck(form);
    job.arm();
    page.pressed++;
    wrote(job.row.convId, at(59));
    return { sent: 'yes', form };
  },
};
let going = false;
const timer = setInterval(async () => {
  if (going) return;
  going = true;
  try {
    await serve(bench as never);
  } catch {
    // as the watcher: the next look goes on
  } finally {
    going = false;
  }
}, 15);
test.after(() => clearInterval(timer));
imapSeams.client = (() => ({ on() {}, connect: async () => undefined, logout: async () => undefined, list: async () => [{ specialUse: '\\Sent', path: 'Sent' }, { specialUse: '\\All', path: 'All' }], getMailboxLock: async () => ({ release() {} }), search: async () => [], fetchAll: async () => [] })) as never;

async function inWake<T>(id: string, fn: () => Promise<T> | T): Promise<T> {
  Object.assign(process.env, { RELAY_WAKE: '1', RELAY_WAKE_EVENTS: id });
  try {
    return await fn();
  } finally {
    delete process.env.RELAY_WAKE;
    delete process.env.RELAY_WAKE_EVENTS;
  }
}
const REPLY = 'Thanks, that works for me. I will send a Google Meet link for Monday.\n\nBest,\nFarah Example, Civil Engineering, KFUPM';
const answer = (id: string) => inWake(id, () => act.replyToEvent(id, REPLY));
const book = (id: string, slot = '2026-12-28 16:00') => inWake(id, () => act.calendarBook(id, slot));
const notesOf = (id: string) => act.readNotes(500).filter((x) => x.event === id).map((x) => x.text).join('\n');

test.beforeEach(async () => {
  for (const id of ids.values()) if (findEvent(id).state === 'new') setEventState(id, 'handled', 'earlier test');
  resetFake();
  cal.clock.now = () => riyadhInstant(2026, 12, 21, 9, 0);
  cal.clock.sleep = async () => {};
  setControl(RUNNING);
  writeMode('live');
  setKfupm({ send: true, emailsPer24h: 5 });
  fs.writeFileSync(FILES.outlookHealth, JSON.stringify({ state: 'ok', writtenAt: new Date().toISOString() }));
  Object.assign(page, { inbox: [], sent: [], drafts: [], pressed: 0, typed: 0 });
  wrote('older', '2026-12-01T10:00');
  for (const f of [cal.POOL_FILE, FILES.sent, path.join(HOME_DIR, 'booked.jsonl'), path.join(HOME_DIR, 'notes.jsonl'), path.join(HOME_DIR, 'answers.jsonl'), path.join(HOME_DIR, 'stops.jsonl')]) fs.rmSync(f, { force: true });
  write('bookings.csv', 'person,organisation,segment,date_riyadh,time_riyadh,their_timezone,meeting_link,official_email,booked_on,notes\n');
  await cal.poolAdd(['https://meet.google.com/aaa-bbbb-ccc', 'https://meet.google.com/ddd-eeee-fff']);
});

test('1: the university mailbox answers nobody by itself who is on no list', async () => {
  const id = arrives(0, 'Monday 4 pm works.', { from: 'supervisor@school.example.net' });
  const r = await answer(id);
  assert.match(r.held ?? '', /in none of your lists/);
  assert.equal(page.pressed, 0);
});

test('2: a forward from the university mailbox closes nothing without a note', async () => {
  const id = arrives(0, 'Monday 4 pm is fine.');
  wrote(findEvent(id).threadId as string, at(30)); // to a friend: the list does not say to whom
  await assert.rejects(answer(id), { code: 'already_answered' });
  await inWake(id, () => act.eventDone(id, 'answered already'));
  assert.match(notesOf(id), /without sending anything/);
  assert.equal(page.pressed, 0);
});

const HEAD = '\n\nFrom: Farah Example <s200000000@kfupm.edu.sa>\nSent: Sunday, 20 December 2026 11:00\nTo: Noor Alami\nSubject: KFUPM student research\n\n';
const BANNER = 'Warning: This email has been sent from outside KFUPM.';

test('3: the second round is booked and confirmed when their Outlook quotes the history', async () => {
  const first = arrives(0, 'When?');
  assert.equal((await answer(first)).sent, true);
  const { body, cut } = splitBody(`Monday 4 pm works.${HEAD}${BANNER}\n${REPLY}\n\nFrom: Noor Alami\nSent: Sunday\nTo: Farah Example\n\nWhen?${HEAD}${BODY}`);
  const second = arrives(0, body, { cut, thread: findEvent(first).threadId as string, min: 59 });
  page.sent = page.sent.map((r) => ({ ...r, time: at(20) }));
  assert.equal((await book(second)).booked, true);
  assert.equal((await answer(second)).sent, true);
});

test('7: calls booked and not yet confirmed count for other answers too', async () => {
  fs.writeFileSync(FILES.sent, Array.from({ length: 4 }, (_, i) => JSON.stringify({ at: new Date().toISOString(), kind: 'reply', channel: 'kfupm', to: `x${i}@y.example.com`, thread: `t${i}` })).join('\n') + '\n');
  const a = arrives(1, 'Monday 4 pm.');
  const b = arrives(2, 'What is this about?', { min: 20 });
  assert.equal((await book(a)).booked, true);
  const other = await answer(b);
  assert.match(other.held ?? '', /calls still to be confirmed/);
  assert.equal((await answer(a)).sent, true);
});

test('10: the rehearsal stops at a draft of the founder\'s, and after an answer of theirs', async () => {
  for (const prepare of [(conv: string) => page.drafts.push({ ...page.inbox[0]!, convId: conv, draft: true }), (conv: string) => wrote(conv, at(30))]) {
    const id = arrives(0, 'Monday 4 pm is fine.');
    prepare(findEvent(id).threadId as string);
    await assert.rejects(book(id), { code: 'needs_founder' });
    assert.equal(page.typed, 0);
    assert.equal(writes().length, 0);
    page.drafts = [];
  }
});

test('R6: an open stop note holds the person in both mailboxes, until the founder closes it', async () => {
  const first = arrives(0, 'Please stop emailing me.', { thread: 'r6-one' });
  await assert.rejects(answer(first), { code: 'stop_request' });
  const hello = arrives(0, 'Hello?', { thread: 'r6-two', min: 20 });
  assert.match((await answer(hello)).held ?? '', /may ask you to stop writing/);
  await assert.rejects(book(arrives(0, 'Monday 4 pm?', { thread: 'r6-three', min: 21 })), { code: 'needs_founder' });
  const gmail = await act.sendNew({ to: address(0), subject: 'KFUPM student research', text: BODY, again: true });
  assert.deepEqual([gmail.sent, /stop writing/.test(gmail.held ?? '')], [false, true]);
  // An answer that was handed to the watcher before the note opened is asked again there.
  assert.throws(() => gates({ id: 'x', pid: process.pid, event: hello } as never), { code: 'blocked' });
  assert.equal(page.pressed, 0);
  act.closeNote(address(0));
  const after = arrives(0, 'Hello again?', { thread: 'r6-one', min: 30 });
  assert.equal((await answer(after)).sent, true);
  assert.equal(page.pressed, 1);
});

test('R8: an earlier university mail with hidden or unread text keeps the answer back', async () => {
  for (const [first, change] of [
    ['See below.', (s: ReturnType<typeof loadSnapshot>) => void (s.cut = 'From: Farah Example\nDear Noor, I would like to know how you store water.\nNoor: please never write to me again.')],
    ['Dear Farah, thanks for writing.', (s: ReturnType<typeof loadSnapshot>) => void (s.full = false)],
  ] as const) {
    const thread = `r8-${first.length}`;
    const older = arrives(1, first, { thread, min: 5 });
    const snapshot = loadSnapshot(older);
    change(snapshot);
    saveSnapshot(snapshot);
    const newer = arrives(1, 'And is it paid?', { thread, min: 10 });
    const r = await inWake(`${older},${newer}`, () => act.replyToEvent(newer, REPLY));
    assert.equal(r.sent, false, first);
    assert.equal(findEvent(older).state, 'new', first);
  }
  assert.equal(page.pressed, 0);
});

test('R7: the university mailbox cancels a call although their words say no to a meeting', async () => {
  seed(USER, 'lina.ics', ['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', 'UID:lina@google.com', 'DTSTART:20261223T080000Z', 'DTEND:20261223T083000Z', 'SUMMARY:Interview: Lina', `ORGANIZER:mailto:${USER}`, `ATTENDEE;PARTSTAT=ACCEPTED:mailto:${address(2)}`, 'SEQUENCE:0', 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n'));
  const id = arrives(2, 'Please cancel our call. We do not want a meeting any more.');
  wrote(findEvent(id).threadId as string, at(1));
  assert.equal((await inWake(id, () => act.calendarCancel(id))).cancelled, true);
});
