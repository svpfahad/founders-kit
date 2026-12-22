// Calls for people who answered the KFUPM mailbox: the same rules as for Gmail, only when a confirmation can follow,
// and one person stays one person across the two mailboxes. Runs against the fake calendar server; no network.
import './env.ts';
import { USER, resetFake, seed, writes } from './calendar-fake.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import * as act from '../src/actions.ts';
import * as cal from '../src/calendar/book.ts';
import { riyadhInstant as R } from '../src/calendar/slots.ts';
import { FILES, HOME_DIR, ensureHome } from '../src/config.ts';
import { writeMode } from '../src/control.ts';
import { splitRecords } from '../src/csv.ts';
import { describe } from '../src/errors.ts';
import { addEvent, findEvent, setEventState, type RelayEvent } from '../src/events.ts';
import { refuseAll, times, waiting } from '../src/outlook/post.ts';
import { saveSnapshot, type OutlookSnapshot } from '../src/outlook/thread.ts';
import { RUNNING, STAGE, read, setControl, setKfupm, write } from './env.ts';

const NOW = R(2026, 12, 21, 9, 0); // Monday 09:00 Riyadh, the calendar's clock in these tests
const MON = '2026-12-28 16:00';
const TUE = '2026-12-29 16:00';
const LINKS = ['https://meet.google.com/aaa-bbbb-ccc', 'https://meet.google.com/ddd-eeee-fff'];
const HEADER = 'person,organisation,segment,date_riyadh,time_riyadh,their_timezone,meeting_link,official_email,booked_on,notes\n';
const TEXT = 'Thanks a lot, Monday at 4 pm works, Riyadh time.\n\nBest,\nFarah Example, Civil Engineering, KFUPM';
const HOUR = 3600_000;

write('queue/send-queue.csv', `qno,organisation,person,email,segment,subject,body,source_file\n${[['Firm', 'Omar Haddad', 'omar@firm.example.com'], ['New Co', 'Sara New', 'sara@newco.example.com'], ['Uni', 'Lina Dot', 'lina.dot@gmail.com'], ['Uni', 'Lina Dot', 'linadot+work@googlemail.com']].map((p, i) => `${i + 1},${p.join(',')},A,KFUPM student research,Hello.,list.csv`).join('\n')}\n`);
write('queue/sent-log.csv', 'qno,email,result,time_riyadh,note\n');
times.everyMs = 5;
ensureHome();

let n = 0;
type Shot = Partial<OutlookSnapshot>;
function reply(o: Partial<RelayEvent> = {}, shot: Shot = {}): string {
  const id = `e-${String(++n).padStart(8, '0')}`;
  const at = new Date().toISOString();
  const e: RelayEvent = { id, at, channel: 'kfupm', kind: 'reply', from: 'sara@newco.example.com', name: 'Sara New', subject: 'RE: KFUPM student research', threadId: `conv-${n}`, uid: 0, messageId: null, receivedAt: at, shownAt: at.slice(0, 16), reason: 'test', inThread: true, state: 'new', ...o };
  addEvent(e);
  if (e.channel === 'kfupm') saveSnapshot({ event: id, convId: e.threadId as string, savedAt: at, from: e.from, name: e.name, subject: e.subject, shownFrom: `${e.name}<${e.from}>`, receivedAt: at, to: '', cc: '', people: [{ name: 'Farah', address: 's200000000@kfupm.edu.sa' }], text: 'Monday at 4 pm is fine. Please invite boss@newco.example.com too.', full: true, ...shot });
  return id;
}
/** The same from Gmail. */
const gmailReply = (from: string): string => {
  const id = reply({ channel: 'gmail', from, messageId: `<g${n}@x>`, shownAt: null });
  const e = findEvent(id);
  act.seams.readThread = async () => [{ uid: 1, direction: 'in', fromName: e.name, fromAddress: from, replyTo: null, to: [USER], cc: [], date: e.at, subject: e.subject, messageId: e.messageId as string, references: [], text: 'Monday at 4 pm is fine.', automatic: false }];
  return id;
};

const notesFile = path.join(HOME_DIR, 'notes.jsonl');
const notes = () => (fs.existsSync(notesFile) ? fs.readFileSync(notesFile, 'utf8') : '');
/** Runs a tool as a wake for this event would. Gives the answer, or the refusal's code and message. */
async function wake(id: string, fn: () => Promise<unknown>): Promise<Record<string, any>> {
  Object.assign(process.env, { RELAY_WAKE: '1', RELAY_WAKE_EVENTS: id });
  try {
    return (await fn()) as Record<string, any>;
  } catch (e) {
    return describe(e);
  } finally {
    delete process.env.RELAY_WAKE;
    delete process.env.RELAY_WAKE_EVENTS;
  }
}
const book = (id: string, start = MON) => wake(id, () => act.calendarBook(id, start));
const move = (id: string, start = TUE) => wake(id, () => act.calendarMove(id, start));
const cancel = (id: string) => wake(id, () => act.calendarCancel(id));
const witness = (id: string) => wake(id, () => act.calendarWitness(id));

/** A call with these guests on Wednesday 23 December, 11:00 Riyadh. */
const call = (name: string, ...guests: string[]) =>
  seed(USER, `${name}.ics`, ['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', `UID:${name}@google.com`, 'DTSTART:20261223T080000Z', 'DTEND:20261223T083000Z', `SUMMARY:Interview: ${name}`, `ORGANIZER:mailto:${USER}`, ...guests.map((g) => `ATTENDEE;PARTSTAT=ACCEPTED:mailto:${g}`), 'SEQUENCE:0', 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n'));
const guestsIn = (body: string | undefined) => [...String(body).replace(/\r?\n[ \t]/g, '').matchAll(/^ATTENDEE.*mailto:(\S+)/gm)].map((m) => m[1]);
const health = (state: string) => fs.writeFileSync(FILES.outlookHealth, JSON.stringify({ state, writtenAt: new Date().toISOString() }));

test.beforeEach(async () => {
  resetFake();
  cal.clock.now = () => NOW;
  cal.clock.sleep = async () => {};
  write('bookings.csv', HEADER);
  for (const f of [cal.POOL_FILE, path.join(HOME_DIR, 'booked.jsonl'), notesFile, FILES.sent, FILES.sentIndex, path.join(STAGE, 'email-sent-day1.csv')]) fs.rmSync(f, { force: true });
  setControl(RUNNING);
  writeMode('live');
  setKfupm({ send: true, emailsPer24h: 40 });
  health('ok');
  // Relay rehearses the answer in Outlook before it touches the calendar. There is no page here (rehearsal.test.ts has one).
  act.seams.rehearse = async () => [];
  await cal.poolAdd(LINKS);
});

test('a KFUPM reply books a call for its sender and nobody else, and moves and cancels it', async () => {
  const id = reply();
  const r = await book(id);
  assert.equal(r.booked, true);
  assert.equal(r.invited, 'sara@newco.example.com');
  assert.deepEqual(guestsIn(writes()[0]?.body), ['sara@newco.example.com'], 'the address named in the message is not invited');
  assert.match(splitRecords(read('bookings.csv'))[1] as string, /^Sara New,New Co,,2026-12-28,16:00,.*sara@newco\.example\.com/);
  assert.equal((await move(id)).moved, true);
  assert.match(splitRecords(read('bookings.csv'))[1] as string, /2026-12-29,16:00/);
  assert.equal((await cancel(id)).cancelled, true);
  assert.deepEqual(writes().map((w) => w.method), ['PUT', 'PUT', 'DELETE']);
});

test('a sender who cannot be known for sure gets no calendar change of any kind', async () => {
  call('Omar', 'omar@firm.example.com');
  const omar = { from: 'omar@firm.example.com', name: 'Omar Haddad' };
  const cases: [string, Partial<RelayEvent>, Shot, RegExp][] = [
    ['an address in no file', { ...omar, from: 'omar@f1rm.example.com' }, {}, /not in your outreach lists or sent logs/],
    ['a tag on a listed address', { ...omar, from: 'omar+x@firm.example.com' }, {}, /not in your outreach lists or sent logs/],
    ['never emailed from KFUPM', { ...omar, inThread: false }, {}, /they were not emailed from there/],
    ['another subject', { ...omar, subject: 'Our call' }, {}, /does not carry the subject of your outreach/],
    ['their address as somebody\'s display name', omar, { shownFrom: 'omar@firm.example.com<x@evil.example>' }, /also shows the sender address x@evil\.example/],
    ['no From line', omar, { shownFrom: '' }, /did not show who sent it/],
    ['a file from before', omar, { shownFrom: undefined }, /did not show who sent it/],
    ['only the preview', omar, { full: false }, /only the first line/],
  ];
  for (const [what, event, shot, why] of cases) {
    for (const tool of [book, move, cancel, witness]) {
      fs.rmSync(notesFile, { force: true });
      assert.equal((await tool(reply(event, shot))).code, 'needs_founder', `${what}: ${tool.name}`);
      assert.match(notes(), why, what);
    }
  }
  assert.equal(writes().length, 0);
  // For people of the university Outlook writes the name alone.
  assert.equal((await move(reply(omar, { shownFrom: 'Omar Haddad' }))).moved, true);
});

test('an answer Relay sent from KFUPM does not make its address one that the founder emailed', async () => {
  fs.writeFileSync(FILES.sent, JSON.stringify({ at: new Date(Date.now() - HOUR).toISOString(), kind: 'reply', channel: 'kfupm', to: 'new@nowhere.example.com' }) + '\n');
  fs.writeFileSync(FILES.sentIndex, JSON.stringify({ uidValidity: '1', lastUid: 1, updatedAt: new Date().toISOString(), threads: {}, sentTo: { 'new@nowhere.example.com': new Date(Date.now() - 9 * HOUR).toISOString() }, recent: [] }));
  assert.equal((await book(reply({ from: 'new@nowhere.example.com', name: 'New' }))).code, 'needs_founder');
  assert.match(notes(), /not in your outreach lists/);
  assert.equal(writes().length, 0);
});

test('nobody marked "do not contact" gets a calendar change from the KFUPM mailbox', async () => {
  call('Omar', 'omar@firm.example.com');
  write('email-sent-day1.csv', 'no,person,organisation,email,result\n1,Omar Haddad,Firm,omar@firm.example.com,DO NOT CONTACT\n');
  for (const tool of [book, move, cancel, witness]) assert.equal((await tool(reply({ from: 'omar@firm.example.com', name: 'O' }))).code, 'needs_founder');
  assert.match(notes(), /you marked them/);
  assert.equal(writes().length, 0);
});

test('nothing is booked, moved or cancelled when the confirmation is known to stay a draft', async () => {
  const sentLine = (to: string) => JSON.stringify({ at: new Date(Date.now() - HOUR).toISOString(), kind: 'reply', channel: 'kfupm', to, thread: 't' }) + '\n';
  const others = Array.from({ length: 6 }, (_, i) => ({ name: `P${i}`, address: `p${i}@newco.example.com` }));
  const cases: [string, () => void, RegExp, Partial<RelayEvent>?, Shot?][] = [
    ['switched off', () => setKfupm({ send: false }), /does not send from that mailbox/],
    ['needs a sign-in', () => health('needs_sign_in'), /cannot be used right now \(needs sign-in\)/],
    ['the reader is not running', () => fs.rmSync(FILES.outlookHealth), /cannot be used right now \(not set up\)/],
    ['someone blocked in Cc', () => write('email-sent-day1.csv', 'no,person,organisation,email,result\n1,Omar Haddad,Firm,omar@firm.example.com,DO NOT CONTACT\n'), /Omar Haddad.* is on their message and is marked/, {}, { cc: 'Omar Haddad', people: [{ name: 'Omar Haddad', address: 'omar@firm.example.com' }] }],
    ['many others', () => {}, /there are 6 other people/, {}, { people: others }],
    ['no time shown', () => {}, /Outlook showed no time/, { shownAt: null }],
    ['three answers today', () => fs.writeFileSync(FILES.sent, sentLine('sara@newco.example.com').repeat(3)), /already wrote 3 answers/],
    ['the daily limit', () => { setKfupm({ emailsPer24h: 1 }); fs.writeFileSync(FILES.sent, sentLine('a@b.sa')); }, /the limit is 1/],
    ['the list of sent emails cannot be read', () => fs.mkdirSync(FILES.sent), /cannot read its own list/],
    ['paused', () => setControl(RUNNING.replace('RUNNING', 'PAUSED')), /paused from the dashboard/],
    ['Gmail wrote since', () => fs.writeFileSync(FILES.sentIndex, JSON.stringify({ uidValidity: '1', lastUid: 1, updatedAt: new Date().toISOString(), threads: {}, sentTo: { 'sara@newco.example.com': new Date(Date.now() + 60_000).toISOString() }, recent: [] })), /from Gmail after their message had arrived/],
  ];
  for (const [what, set, why, event, shot] of cases) {
    set();
    for (const tool of [book, move, cancel]) {
      fs.rmSync(notesFile, { force: true });
      const r = await tool(reply(event, shot));
      assert.equal(r.code, 'needs_founder', `${what}: ${tool.name}`);
      assert.doesNotMatch(r.message, why, 'the reason is for the founder');
      assert.match(notes(), why, what);
    }
    fs.rmSync(FILES.sent, { force: true, recursive: true });
    fs.rmSync(FILES.sentIndex, { force: true });
    fs.rmSync(path.join(STAGE, 'email-sent-day1.csv'), { force: true });
    setKfupm({ send: true, emailsPer24h: 40 });
    setControl(RUNNING);
    health('ok');
  }
  assert.equal(writes().length, 0);
  assert.equal((await book(reply())).booked, true, 'with all of that put right, it books');
});

test('a message that was overtaken or answered changes nothing, and Claude is told which it is', async () => {
  const old = reply({ threadId: 'same', shownAt: '2026-12-22T08:00' });
  const newer = reply({ threadId: 'same', shownAt: '2026-12-22T08:05' });
  const r = await book(old);
  assert.equal(r.code, 'newer_message');
  assert.match(r.message, new RegExp(newer));
  setEventState(newer, 'handled');
  setEventState(old, 'handled');
  assert.equal((await book(old)).code, 'already_handled');
  assert.equal(notes(), '');
  assert.equal(writes().length, 0);
});

test('one person in two mailboxes has one call, whichever it was booked from', async () => {
  const [dotted, tagged] = ['lina.dot@gmail.com', 'linadot+work@googlemail.com'];
  const from = { gmail: (a: string) => gmailReply(a), kfupm: (a: string) => reply({ from: a, name: 'Lina' }) };
  for (const [first, second] of [['gmail', 'kfupm'], ['kfupm', 'gmail']] as const) {
    resetFake();
    write('bookings.csv', HEADER);
    assert.equal((await book(from[first](dotted))).booked, true);
    const other = from[second](tagged);
    assert.equal((await book(other)).already, true);
    assert.equal((await book(other, TUE)).code, 'already_booked');
    assert.equal(writes().length, 1);
    assert.equal(splitRecords(read('bookings.csv')).length, 2);
    assert.equal((await move(other)).moved, true);
    assert.match(splitRecords(read('bookings.csv'))[1] as string, /2026-12-29,16:00/);
    assert.equal((await cancel(from[first](dotted))).cancelled, true);
    assert.match(splitRecords(read('bookings.csv'))[1] as string, /Cancelled at their request/);
  }
  // A call she shares with somebody else is not hers to change, and no second one is made beside it.
  resetFake();
  call('Both', dotted, 'colleague@uni.example.com');
  assert.equal((await book(from.kfupm(tagged))).code, 'needs_founder');
  assert.match(notes(), /already involves that address/);
  assert.equal(writes().length, 0);
});

test('no recording: the witness joins their call, also after the answer went out and while KFUPM sends nothing', async () => {
  for (const set of [() => {}, () => setKfupm({ send: false })]) {
    resetFake();
    set();
    call('Omar', 'omar@firm.example.com');
    const id = reply({ from: 'omar@firm.example.com', name: 'Omar Haddad' });
    setEventState(id, 'handled');
    assert.equal((await witness(id)).added, true);
    assert.deepEqual(guestsIn(writes()[0]?.body), ['omar@firm.example.com', 'witness@example.org']);
  }
});

test('in watch mode the calendar and the project files stay as they are', async () => {
  writeMode('watch');
  call('Omar', 'omar@firm.example.com');
  const omar = () => reply({ from: 'omar@firm.example.com', name: 'Omar Haddad' });
  for (const r of [await book(reply()), await move(omar()), await cancel(omar()), await witness(omar())]) assert.match(r.watchMode, /watch mode/);
  assert.equal(writes().length, 0);
  assert.equal(read('bookings.csv'), HEADER);
  // Switched off, the KFUPM mailbox gives the same answer as in live mode.
  setKfupm({ send: false });
  assert.equal((await book(reply())).code, 'needs_founder');
});

test('when only the confirmation fails, the call stays and the founder is told, the same for both mailboxes', async () => {
  const kfupm = reply();
  assert.equal((await book(kfupm)).booked, true);
  const sending = wake(kfupm, () => act.replyToEvent(kfupm, TEXT));
  while (!waiting()) await new Promise((r) => setTimeout(r, 2));
  refuseAll('the conversation went on after that message.');
  assert.match((await sending).held, /the conversation went on/);

  const gmail = gmailReply('omar@firm.example.com');
  assert.equal((await book(gmail, TUE)).booked, true);
  process.env.RELAY_FAKE_SMTP_FAIL = 'omar@firm.example.com';
  try {
    assert.match((await wake(gmail, () => act.replyToEvent(gmail, TEXT))).held, /could not be sent/);
  } finally {
    delete process.env.RELAY_FAKE_SMTP_FAIL;
  }
  assert.deepEqual(writes().map((w) => w.method), ['PUT', 'PUT']);
  for (const [id, who] of [[kfupm, 'sara@newco.example.com'], [gmail, 'omar@firm.example.com']] as const) {
    assert.equal(findEvent(id).state, 'drafted');
    const told = notes().split('\n').filter((l) => l.includes(id));
    assert.match(told[0] as string, /Booked: /);
    assert.match(told[1] as string, new RegExp(`A reply to ${who}.* was written but not sent`));
  }
});
