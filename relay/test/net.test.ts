// Who counts as introduced, the net for "stop", two mails in a row, and a stop typed into the dashboard's file.
// Nothing here reaches a real mailbox or calendar.
import { RUNNING, STAGE, sentMail, setControl, write } from './env.ts';
import { USER, resetFake, seed, writes } from './calendar-fake.ts';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import * as act from '../src/actions.ts';
import * as cal from '../src/calendar/book.ts';
import { riyadhInstant } from '../src/calendar/slots.ts';
import { FILES, HOME_DIR, ensureHome } from '../src/config.ts';
import { parseControls, writeMode } from '../src/control.ts';
import { retry } from '../src/donotcontact.ts';
import { addEvent, findEvent, type RelayEvent } from '../src/events.ts';
import type { ThreadMessage } from '../src/gmail/thread.ts';
import { asksToStop, saysNoCall } from '../src/requests.ts';
import { openStops } from '../src/stops.ts';

retry.pauseMs = 0;
ensureHome();
const KFUPM = 's200000000@kfupm.edu.sa';
const BODY = 'Dear Ali, I am a student at KFUPM. I would like to know how you store water. Could we talk for 15 minutes next week?';
write('queue/send-queue.csv', `qno,organisation,person,email,segment,subject,body,source_file\n1,Company,Ali Khan,ali@company.example.com,A,KFUPM student research,"${BODY}",l.csv\n`);
write('queue/sent-log.csv', 'qno,email,result,time_riyadh,note\n');

const msg = (o: Partial<ThreadMessage> = {}): ThreadMessage => ({ uid: 1, direction: 'in', fromName: 'Ali Khan', fromAddress: 'ali@company.example.com', replyTo: null, to: [USER], cc: [], date: '2026-12-21T08:00:00.000Z', subject: 'Re: KFUPM student research', messageId: '<in-1@company.example.com>', references: [], text: 'Monday 4 pm works.', automatic: false, ...o });
const mine = (o: Partial<ThreadMessage> = {}) => msg({ uid: 0, direction: 'out', fromName: 'Farah Example', fromAddress: USER, to: ['ali@company.example.com'], cc: [KFUPM], date: '2026-12-20T08:00:00.000Z', messageId: '<out-1@gmail.com>', text: BODY, full: BODY, ...o });
const thread = (...messages: ThreadMessage[]) => {
  act.seams.readThread = async () => messages;
};
let n = 0;
function arrives(o: Partial<RelayEvent> = {}): string {
  const id = `e-${String(++n).padStart(8, 'a')}`;
  addEvent({ id, at: new Date().toISOString(), channel: 'gmail', kind: 'reply', from: 'ali@company.example.com', name: 'Ali Khan', subject: 'Re: KFUPM student research', threadId: `19300000${String(n).padStart(6, '0')}`, uid: n, messageId: '<in-1@company.example.com>', receivedAt: new Date().toISOString(), reason: 'test', inThread: true, state: 'new', ...o });
  return id;
}
async function inWake<T>(ids: string, fn: () => Promise<T> | T): Promise<T> {
  Object.assign(process.env, { RELAY_WAKE: '1', RELAY_WAKE_EVENTS: ids });
  try {
    return await fn();
  } finally {
    delete process.env.RELAY_WAKE;
    delete process.env.RELAY_WAKE_EVENTS;
  }
}
const REPLY = 'Thanks, that works for me. I will send a Google Meet link for Monday.\n\nBest,\nFarah Example, Civil Engineering, KFUPM';
const answer = (id: string) => inWake(id, () => act.replyToEvent(id, REPLY));
const book = (id: string) => inWake(id, () => act.calendarBook(id, '2026-12-28 16:00'));
const allNotes = () => act.readNotes(500);
const notesOf = (id: string) => allNotes().filter((x) => x.event === id).map((x) => x.text).join('\n');
test.beforeEach(async () => {
  resetFake();
  cal.clock.now = () => riyadhInstant(2026, 12, 21, 9, 0);
  cal.clock.sleep = async () => {};
  setControl(RUNNING);
  writeMode('live');
  for (const f of [cal.POOL_FILE, FILES.sent, FILES.sentIndex, path.join(HOME_DIR, 'booked.jsonl'), path.join(HOME_DIR, 'notes.jsonl'), path.join(HOME_DIR, 'answers.jsonl'), path.join(HOME_DIR, 'stops.jsonl')]) fs.rmSync(f, { force: true });
  write('bookings.csv', 'person,organisation,segment,date_riyadh,time_riyadh,their_timezone,meeting_link,official_email,booked_on,notes\n');
  write('autopilot-state.md', '## Standing facts\n');
  await cal.poolAdd(['https://meet.google.com/aaa-bbbb-ccc', 'https://meet.google.com/ddd-eeee-fff']);
});

test('R1: an address that wrote first is never introduced by the answer it got', async () => {
  for (const third of ['farah.example@outlook.com', 's.visor@dept.school.example.net']) {
    const own = (o: Partial<ThreadMessage> = {}) => msg({ uid: 5, fromName: 'Farah', fromAddress: third, to: ['ali@company.example.com'], cc: [USER], date: '2026-12-21T09:00:00.000Z', messageId: '<own@x>', text: 'Yes, Tuesday 5 pm works.', ...o });
    const id = arrives({ from: third, name: 'Farah', messageId: '<own2@x>' });
    thread(mine(), msg(), own(), msg({ uid: 6, to: [third], cc: [USER], date: '2026-12-21T10:00:00.000Z', messageId: '<a2@x>', text: 'Good. Who will join?' }), own({ uid: 7, date: '2026-12-21T11:00:00.000Z', messageId: '<own2@x>', text: 'Only me. See you!' }));
    const before = sentMail().length;
    const r = await answer(id);
    assert.equal(r.sent, false, third);
    assert.match(r.held ?? '', /in none of your lists/);
    assert.equal(sentMail().length, before);
  }
});

const STOPS = [
  // plain requests
  'Please stop emailing me.', 'Not interested, do not write again.', 'Kindly refrain from contacting me in the future.', 'pls dont mail me agian', 'Take me off your list.', 'Unsubscribe', 'Leave me alone.', 'I would appreciate it if you did not contact our team any more.', 'No more emails please', 'Remove me.', 'We do not take part in surveys, please do not follow up.', 'Thank you for your interest, but I must ask you to end this correspondence.', 'لا تراسلني مرة أخرى', 'الرجاء عدم التواصل معي', 'وقف الرسايل لو سمحت', 'أرجو إزالتي من قائمتكم',
  // the same in other words
  'Please do not contact me again.', 'Do not contact us anymore, thanks.', 'Stop.', 'STOP', 'Please don\u2019t reach out again.', 'Please cease all communication.', 'I asked you already: stop sending me emails.', 'Stop this.', 'I do not wish to be contacted.', 'I do not want to receive any more emails from you.', 'Please do not contact me or my colleagues.', 'please do not email me on this address again', 'Never contact me again!', 'Do not send me any further messages.', 'Please remove our company from your list.', 'Not interested. Do not reply.', 'لا ترسل لي رسائل', 'لا اريد استقبال رسائل منك', 'رجاء لا تتواصل معي مجددا',
  // more
  'No further emails.', 'Not interested, please leave it.', 'This is spam.', 'Who gave you my address, stop', "Don't contact me again.",
];
const ORDINARY = [
  'Monday 4 pm works.', "Monday 4 pm works. Please don't text me, email is better.", "Happy to help! Please don't text me, email is better.", "Yes, Monday 4 pm. Please don't email me, call me on Google Meet at that time.", 'The sensors stop sending, so we replace them.', 'When the battery is low the sensors stop sending, so we check the tank by hand.', "We can stop emailing, let's just have the call on Monday.", 'Sure. Do not message me, my assistant Sara (Cc) keeps my calendar.', "Please don't hesitate to contact me.", 'If I do not answer, please do not write to me before Sunday.', 'No more messages are needed, see you Monday at 4.', 'No more emails, please: I confirm Monday 4 pm.', 'I was off sick, sorry I had to stop writing. Monday works.', "Please don't contact us through the web form, use this address.", 'Our supplier told us to stop sending. That is the main problem.', 'I never contact me', 'Do not write to us at the old address.', 'The customers unsubscribe. That is our problem.', 'Unfortunately they never message us, so we find out late.', "Please don't call, write.", 'Stop by our office on Sunday.', 'Please remove the attachment before you forward it.', 'I will not follow the link.', 'Can we move it to 5 pm?', 'My colleague Sara is the right person, I have copied her.', 'Tuesday suits me better.', "Don't worry about the delay.", 'I cannot make Monday, what about Wednesday?', 'Do not send me the form yet, after the call is fine.', 'لا تتردد في مراسلتي', 'نعم يناسبني يوم الاثنين',
];

test('R2: the net catches plain requests to stop and leaves ordinary answers alone', () => {
  const missed = STOPS.filter((s) => !asksToStop(s));
  const wrong = ORDINARY.filter((s) => asksToStop(s));
  assert.ok(STOPS.length - missed.length >= 30, `missed ${missed.join(' / ')}`);
  assert.ok(wrong.length <= 2, `taken for a stop: ${wrong.join(' / ')}`);
  assert.ok(ORDINARY.length >= 25);
  assert.equal(asksToStop('STOP'), true);
  assert.equal(asksToStop('Please stop sending me emails.'), true);
  for (const yes of ["Monday 4 pm works. Please don't text me, email is better.", 'The sensors stop sending, so we replace them.']) assert.equal(asksToStop(yes), false, yes);
});

test('R2: a match of the net marks nobody and is told to Claude as a hint only', async () => {
  const id = arrives();
  thread(mine(), msg({ text: 'Please stop emailing me.' }));
  const marks = path.join(STAGE, 'autopilot-state.md');
  await assert.rejects(answer(id), (e: Error & { code?: string }) => e.code === 'stop_request' && /word match, not a finding/.test(e.message) && /only if they really ask to stop/.test(e.message));
  assert.match(notesOf(id), /may ask you to stop writing, so Relay sent nothing and marked nobody/);
  assert.doesNotMatch(fs.readFileSync(marks, 'utf8'), /DO NOT CONTACT/);
});

const two = (first: string, second: string) => [mine(), msg({ text: first }), msg({ uid: 2, date: '2026-12-21T08:05:00.000Z', messageId: '<in-2@x>', text: second })];

test('R3: a stop, a data question or a no to a call in the earlier of two mails still counts', async () => {
  const before = sentMail().length;
  for (const [first, code] of [['Please stop emailing me.', 'stop_request'], ['Where did you get my email?', 'data_request']] as const) {
    for (const run of [answer, book]) {
      const id = arrives({ messageId: '<in-2@x>' });
      thread(...two(first, 'And tell your friends the same.'));
      await assert.rejects(run(id), { code }, first);
      assert.ok(notesOf(id).includes(first), first);
    }
  }
  const id = arrives({ messageId: '<in-2@x>' });
  thread(...two('We do not want a call.', 'Good luck.'));
  await assert.rejects(book(id), { code: 'needs_founder' });
  assert.equal(sentMail().length, before);
  assert.equal(writes().length, 0);
  // What the founder has since answered is over. The note on the stop above is closed first.
  act.closeNote('ali@company.example.com');
  const later = arrives({ messageId: '<in-2@x>' });
  thread(mine(), msg({ text: 'Where did you get my email?' }), mine({ uid: 3, date: '2026-12-21T09:00:00.000Z' }), msg({ uid: 4, date: '2026-12-21T10:00:00.000Z', messageId: '<in-2@x>', text: 'Fine, Monday works.' }));
  assert.equal((await answer(later)).sent, true);
});
test('R3: what is a no to a call, and what only moves it', () => {
  for (const s of ['No call, please.', 'We do not want a call.', 'I would rather not meet.', 'Not interested in a meeting.', 'لا أريد مكالمة']) assert.equal(saysNoCall(s), true, s);
  for (const s of ['I cannot do a call on Monday, Tuesday works.', 'No calls before 10.', "I can't join the meeting at 4, 5 pm is fine.", 'A call is fine.', 'No problem, call me.']) assert.equal(saysNoCall(s), false, s);
});

test('R4: the earlier of two mails is closed with the answer, and no note asks to write again', async () => {
  const threadId = '19399999999';
  const first = arrives({ threadId });
  const second = arrives({ threadId, messageId: '<in-2@x>', at: new Date(Date.now() + 1000).toISOString() });
  thread(...two('Monday 4 pm works.', 'Or 5 pm.'));
  await inWake(`${first},${second}`, async () => {
    await assert.rejects(act.replyToEvent(first, REPLY), { code: 'newer_message' });
    await act.threadText(second);
    assert.equal((await act.replyToEvent(second, REPLY)).sent, true);
    assert.equal(findEvent(first).state, 'handled');
    act.eventDone(second, 'answered');
    act.eventDone(first, `answered in ${second}`);
  });
  assert.doesNotMatch(allNotes().map((x) => x.text).join('\n'), /without sending anything|answer them yourself|it is yours/);
});

test('R5: a stop typed into the dashboard file above the founder\'s notes pauses, with no end', () => {
  const file = (line: string, where: 'above' | 'below' = 'above') => (where === 'above' ? `Autopilot: RUNNING\n${line}\n- Email: ON\n## Notes from the founder\n` : `Autopilot: RUNNING\n- Email: ON\n## Notes from the founder\n${line}\n`);
  for (const line of ['STOP', 'Paused', 'stop everything', '- pause', '> Please stop', '* halt', '1. Stopped until I say', '"Stop"', 'please, pause the emails', '!!! STOP !!!', '(STOP)', '\u{1F6D1} STOP', 'توقف', 'أوقف', 'اوقف كل شيء', 'إيقاف', 'ايقاف', '⛔ قف']) {
    const c = parseControls(file(line));
    assert.deepEqual([c.paused, c.pausedUntil], [true, null], line);
  }
  for (const line of ['Stopover notes', 'Do not stop', 'We will pause on Friday', '- Email: ON', 'Pausenbrot', 'قفزة في الأرقام', 'توقفنا أمس', '2026 stop']) assert.equal(parseControls(file(line)).paused, false, line);
  assert.equal(parseControls(file('stop calling him Dr', 'below')).paused, false);
  assert.equal(parseControls('Autopilot: PAUSED until 2099-01-01 10:00\nSTOP\n').pausedUntil, null);
});

const stopHeld = /may ask you to stop writing/;
const call = () => seed(USER, 'ali.ics', ['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', 'UID:ali@google.com', 'DTSTART:20261223T080000Z', 'DTEND:20261223T083000Z', 'SUMMARY:Interview: Ali', `ORGANIZER:mailto:${USER}`, 'ATTENDEE;PARTSTAT=ACCEPTED:mailto:ali@company.example.com', 'SEQUENCE:0', 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n'));

test('R6: while the note on a stop is open, that person is only drafted to and not booked, in every conversation', async () => {
  const first = arrives();
  thread(mine(), msg({ text: 'Please stop emailing me.' }));
  await assert.rejects(answer(first), { code: 'stop_request' });
  assert.match(notesOf(first), /Until you close this note \(\.\/relay notes close e-\w+\), Relay only drafts to them and books nothing\./);
  const before = sentMail().length;
  const hello = arrives({ messageId: '<hello@x>' });
  thread(mine({ messageId: '<other@gmail.com>' }), msg({ messageId: '<hello@x>', text: 'Hello?' }));
  assert.match((await answer(hello)).held ?? '', stopHeld);
  const again = arrives({ messageId: '<hello@x>' });
  await assert.rejects(book(again), { code: 'needs_founder' });
  const own = await act.sendNew({ to: 'ali@company.example.com', subject: 'KFUPM student research', text: BODY, again: true });
  assert.deepEqual([own.sent, stopHeld.test(own.held ?? '')], [false, true]);
  // Somebody else in the thread who would take them along.
  const sara = arrives({ from: 'sara@company.example.com', name: 'Sara', messageId: '<s@x>' });
  thread(mine(), msg({ uid: 3, fromAddress: 'sara@company.example.com', fromName: 'Sara', cc: ['ali@company.example.com'], messageId: '<s@x>', text: 'I can join.' }));
  assert.match((await answer(sara)).held ?? '', stopHeld);
  assert.equal(sentMail().length, before);
  assert.equal(writes().length, 0);
  await assert.rejects(inWake(first, () => act.closeNote(first)), { code: 'not_allowed' });
  const cli = spawnSync(process.execPath, [fileURLToPath(new URL('../src/cli.ts', import.meta.url)), 'notes', 'close', first], { encoding: 'utf8' });
  assert.match(cli.stdout, /Closed\. Relay may answer and book for ali@company\.example\.com again/, cli.stderr);
  assert.ok(allNotes().filter((x) => x.event === first).every((x) => x.solved));
  // The mail that was ruled on is not asked about again, though it still stands in the thread.
  const after = arrives({ messageId: '<in-2@x>' });
  thread(mine(), msg({ text: 'Please stop emailing me.' }), msg({ uid: 2, date: '2026-12-21T12:00:00.000Z', messageId: '<in-2@x>', text: 'Hello?' }));
  assert.equal((await answer(after)).sent, true);
  const anew = arrives({ messageId: '<in-3@x>' });
  thread(mine(), msg({ messageId: '<in-3@x>', text: 'Stop emailing me.' }));
  await assert.rejects(answer(anew), { code: 'stop_request' });
});

test('R6: a stop that was only read, and then closed as an event, holds the person as well', async () => {
  const id = arrives();
  thread(mine(), msg({ text: 'Please stop emailing me.' }));
  await inWake(id, async () => {
    await act.threadText(id);
    act.eventDone(id, 'nothing to answer');
  });
  assert.match(notesOf(id), /notes close/);
  const next = arrives({ messageId: '<hello@x>' });
  thread(mine(), msg({ messageId: '<hello@x>', text: 'Hello?' }));
  assert.match((await answer(next)).held ?? '', stopHeld);
});

test('R6: a stop from the other person in a thread keeps them out of an answer to all', async () => {
  const sara = arrives({ from: 'sara@company.example.com', name: 'Sara', messageId: '<s@x>' });
  thread(mine(), msg({ text: 'Please stop emailing me.' }), msg({ uid: 3, fromAddress: 'sara@company.example.com', fromName: 'Sara', date: '2026-12-21T08:10:00.000Z', cc: ['ali@company.example.com'], messageId: '<s@x>', text: 'I can join.' }));
  const before = sentMail().length;
  const r = await answer(sara);
  assert.match(r.held ?? '', stopHeld);
  assert.equal(sentMail().length, before);
  assert.match(notesOf(sara), /A mail of ali@company\.example\.com may ask you to stop writing/);
});

test('R7: a call is cancelled or moved although their words say no to a meeting', async () => {
  call();
  const id = arrives();
  thread(mine(), msg({ text: 'Please cancel our call. We do not want a meeting any more.' }));
  assert.equal((await inWake(id, () => act.calendarCancel(id))).cancelled, true);
  resetFake();
  call();
  const moved = arrives();
  thread(mine(), msg({ text: 'No meetings. Not then. Please move it to Monday 4 pm.' }));
  await inWake(moved, () => act.calendarMove(moved, '2026-12-28 16:00'));
  assert.equal(writes().length, 1);
  // A note that is still open stops a new time and leaves the cancelling.
  const stop = arrives();
  thread(mine(), msg({ text: 'Please stop emailing me.' }));
  await assert.rejects(answer(stop), { code: 'stop_request' });
  const off = arrives({ messageId: '<off@x>' });
  thread(mine(), msg({ messageId: '<off@x>', text: 'Please cancel our call.' }));
  await assert.rejects(inWake(off, () => act.calendarMove(off, '2026-12-28 17:00')), { code: 'needs_founder' });
  assert.equal((await inWake(off, () => act.calendarCancel(off))).cancelled, true);
});

test('R8: the earlier mails of a person whose answer goes to somebody else are not closed', async () => {
  const threadId = '19388888888';
  const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
  const one = arrives({ threadId, at: ago(9000), messageId: '<q@x>' });
  const two_ = arrives({ threadId, at: ago(8000), messageId: '<in-2@x>' });
  thread(...two('What will you do with my answers?', 'And is it paid?'), msg({ uid: 3, fromAddress: 'sara@company.example.com', fromName: 'Sara', date: '2026-12-21T08:10:00.000Z', messageId: '<s@x>', text: 'I can join too.' }));
  await inWake(`${one},${two_}`, async () => {
    await act.threadText(two_);
    const r = await act.replyToEvent(two_, REPLY);
    assert.deepEqual([r.sent, r.to], [true, 'sara@company.example.com']);
  });
  assert.deepEqual([findEvent(one).state, findEvent(two_).state], ['skipped', 'skipped']);
  assert.match(notesOf(two_), /went to sara@company\.example\.com, not to ali@company\.example\.com/);
});

test('R8: a mail of theirs with hidden or no text still counts after the founder wrote to somebody else', async () => {
  for (const older of [{ text: 'See below.', cut: 'Ali: please never write to me again.' }, { text: '' }]) {
    const id = arrives({ messageId: '<in-2@x>' });
    thread(mine(), msg(older), mine({ uid: 3, to: ['sara@company.example.com'], date: '2026-12-21T09:00:00.000Z', messageId: '<to-sara@x>' }), msg({ uid: 4, date: '2026-12-21T10:00:00.000Z', messageId: '<in-2@x>', text: 'And is it paid?' }));
    const r = await answer(id);
    assert.equal(r.sent, false, JSON.stringify(older));
  }
});

test('R9: a stop with a reason behind it is still caught', () => {
  for (const s of ['Please stop emailing me, I already said no.', 'Stop emailing me or I will report you.', 'Do not contact me, I am too busy for this.', 'Please stop writing to us, we do not do interviews.', 'Please do not email me again because I am not the right person.', 'Remove me from your list, I never signed up.', 'Unsubscribe me now', 'Take us off your mailing list immediately.', 'Please do not write to me any more, I have retired.', 'Do not message me again and do not call.']) assert.equal(asksToStop(s), true, s);
  for (const s of ["Please don't text me, email is better.", 'Do not write to me at the old address, use this one.', 'Please do not contact me on Friday and Saturday.', 'You will get no more messages from the system until the tank is full.', 'First I thought this is spam. Monday 4 pm works.']) assert.equal(asksToStop(s), false, s);
});

test('R10: "I have no meetings" books, a no to a meeting does not', async () => {
  for (const s of ['I have no meetings. Monday 4 pm works.', 'I have no classes and no meetings on Monday.', 'There is no meeting at 4, so Monday works.', 'No meeting?', 'Not a call? OK.']) assert.equal(saysNoCall(s), false, s);
  for (const s of ['No meetings.', 'No calls please.', 'Sorry, no interview.', 'Thanks, but no call.', 'Not interested in a call.', 'We want no meetings.']) assert.equal(saysNoCall(s), true, s);
  const id = arrives();
  thread(mine(), msg({ text: 'I have no meetings. Monday 4 pm works.' }));
  assert.equal((await book(id)).booked, true);
});

test('R11: a mail that came while the answer to the one before was leaving is not closed unseen', async () => {
  const threadId = '19377777777';
  const first = arrives({ threadId });
  thread(mine(), msg());
  assert.equal((await answer(first)).sent, true);
  // It arrived a moment before that answer left, so it was not in the thread that was read.
  const second = arrives({ threadId, at: new Date(Date.now() - 5000).toISOString(), messageId: '<in-2@x>' });
  await inWake(second, () => act.eventDone(second, 'answered with the first'));
  assert.match(notesOf(second), /closed the message from ali@company\.example\.com without sending anything/);
});

test("R12: the founder's own address in Reply-To is not held, so mails to others still go out", async () => {
  const id = arrives();
  thread(mine(), msg({ replyTo: KFUPM, text: 'Please stop emailing me.' }));
  await inWake(id, () => act.threadText(id));
  assert.deepEqual(openStops().map((s) => s.addresses), [['ali@company.example.com']]);
  const other = await act.sendNew({ to: 'new.person@firm.example.org', subject: 'KFUPM student research', text: BODY });
  assert.deepEqual([other.sent, other.cc], [true, [KFUPM]]);
});

test('R13: the note on a stop quotes the words that matched, also from a long mail, and says what is left to do', async () => {
  const id = arrives();
  thread(mine(), msg({ text: `Please cancel our call and stop emailing me. ${'We talked about requests like this one for a long time. '.repeat(12)}` }));
  await assert.rejects(answer(id), { code: 'stop_request' });
  assert.match(notesOf(id), /Their words: "Please cancel our call and stop emailing me\."/);
  assert.match(notesOf(id), /Read the whole mail\..*cancel any call with them yourself\..*Relay will not answer this mail\./);
  assert.equal(findEvent(id).state, 'skipped');
});
