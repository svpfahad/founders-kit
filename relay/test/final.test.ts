// One test for each safety rule of the answers: the Gmail side and the text rules. Nothing here reaches a real
// mailbox or calendar.
import { ROOT, RUNNING, sentMail, setControl, write } from './env.ts';
import { USER, resetFake, writes } from './calendar-fake.ts';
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
import { describe } from '../src/errors.ts';
import { addEvent, findEvent, type RelayEvent } from '../src/events.ts';
import { splitBody, type ThreadMessage } from '../src/gmail/thread.ts';
import { linesOfOthers } from '../src/quoted.ts';
import { asksAboutData, asksToStop } from '../src/requests.ts';
import { addSentLine, keptAnswers } from '../src/sentlog.ts';

retry.pauseMs = 0;
ensureHome();
const KFUPM = 's200000000@kfupm.edu.sa';
const SUP = 'supervisor@school.example.net';
const BODY = 'Dear Ali, I am a student at KFUPM. I would like to know how you store water. Could we talk for 15 minutes next week?';
write('queue/send-queue.csv', `qno,organisation,person,email,segment,subject,body,source_file\n1,Company,Ali Khan,ali@company.example.com,A,KFUPM student research,"${BODY}",l.csv\n2,Company,Omar Blocked,omar@company.example.com,A,KFUPM student research,"${BODY}",l.csv\n`);
write('queue/sent-log.csv', 'qno,email,result,time_riyadh,note\n');
const STATE = path.join(ROOT, 'stage02', 'autopilot-state.md');

const msg = (o: Partial<ThreadMessage> = {}): ThreadMessage => ({ uid: 1, direction: 'in', fromName: 'Ali Khan', fromAddress: 'ali@company.example.com', replyTo: null, to: [USER], cc: [], date: '2026-12-21T08:00:00.000Z', subject: 'Re: KFUPM student research', messageId: '<in-1@company.example.com>', references: [], text: 'Monday 4 pm works.', automatic: false, ...o });
const mine = (o: Partial<ThreadMessage> = {}) => msg({ uid: 0, direction: 'out', fromName: 'Farah Example', fromAddress: USER, to: ['ali@company.example.com'], cc: [KFUPM], date: '2026-12-20T08:00:00.000Z', messageId: '<out-1@gmail.com>', text: BODY, full: BODY, ...o });
const sup = (o: Partial<ThreadMessage> = {}) => msg({ uid: 7, fromName: 'Dr Supervisor', fromAddress: SUP, date: '2026-12-21T10:00:00.000Z', messageId: '<sup@x>', text: 'Good. When can you show me the results?', ...o });
const forward = mine({ uid: 6, to: [SUP], cc: [], date: '2026-12-21T09:00:00.000Z', messageId: '<fwd@x>', text: 'Look, he said yes!', full: 'Look, he said yes!' });
const thread = (...messages: ThreadMessage[]) => {
  act.seams.readThread = async () => messages;
};
let n = 0;
function arrives(o: Partial<RelayEvent> = {}): string {
  const id = `e-${String(++n).padStart(8, 'c')}`;
  addEvent({ id, at: new Date().toISOString(), channel: 'gmail', kind: 'reply', from: 'ali@company.example.com', name: 'Ali Khan', subject: 'Re: KFUPM student research', threadId: `19200000${String(n).padStart(6, '0')}`, uid: n, messageId: '<in-1@company.example.com>', receivedAt: new Date().toISOString(), reason: 'test', inThread: true, state: 'new', ...o });
  return id;
}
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
const book = (id: string) => inWake(id, () => act.calendarBook(id, '2026-12-28 16:00'));
const notesOf = (id: string) => act.readNotes(500).filter((x) => x.event === id).map((x) => x.text).join('\n');

test.beforeEach(async () => {
  resetFake();
  cal.clock.now = () => riyadhInstant(2026, 12, 21, 9, 0);
  cal.clock.sleep = async () => {};
  setControl(RUNNING);
  writeMode('live');
  for (const f of [cal.POOL_FILE, FILES.sent, FILES.sentIndex, STATE, path.join(HOME_DIR, 'booked.jsonl'), path.join(HOME_DIR, 'notes.jsonl'), path.join(HOME_DIR, 'answers.jsonl'), path.join(HOME_DIR, 'stops.jsonl')]) fs.rmSync(f, { force: true });
  write('bookings.csv', 'person,organisation,segment,date_riyadh,time_riyadh,their_timezone,meeting_link,official_email,booked_on,notes\n');
  await cal.poolAdd(['https://meet.google.com/aaa-bbbb-ccc', 'https://meet.google.com/ddd-eeee-fff']);
});

// ---- 1. Somebody on no list ----

async function held(from: string, name: string, why: RegExp, ...messages: ThreadMessage[]) {
  const before = sentMail().length;
  fs.rmSync(FILES.sent, { force: true }); // drafts count towards the three answers a day
  const id = arrives({ from, name, messageId: messages.at(-1)!.messageId });
  thread(...messages);
  const r = await inWake(id, async () => {
    await act.threadText(id);
    return act.replyToEvent(id, REPLY);
  });
  assert.equal(r.sent, false, `${from} ${name}`);
  assert.match(r.held ?? '', why);
  assert.match(notesOf(id), why);
  assert.equal(sentMail().length, before);
}

test('1: a supervisor who copies himself is answered by a draft', async () => {
  await held(SUP, 'Dr Supervisor', /only ever wrote to them/, mine(), msg(), forward, sup({ cc: [SUP] }));
});
test('1: a supervisor writing from a second address is answered by a draft, also when the first one named it', async () => {
  const second = 's.visor@dept.school.example.net';
  await held(second, 'Dr Supervisor', /in none of your lists/, mine(), msg(), forward, sup({ fromAddress: second }));
  await held(second, 'Dr Supervisor', /nobody on your lists brought them/, mine(), msg(), forward, sup({ uid: 8, cc: [second], messageId: '<sup0@x>', date: '2026-12-21T09:30:00.000Z' }), sup({ fromAddress: second }));
});
test('1: a supervisor in the founder\'s Cc stays unknown after the other side used Reply all', async () => {
  await held(SUP, 'Dr Supervisor', /only ever wrote to them/, mine({ cc: [KFUPM, SUP] }), msg({ cc: [SUP] }), sup());
});
test('1: the founder\'s third address is answered by a draft whatever name it shows', async () => {
  for (const name of ['فرح', '', 'Farah', 'F. Example']) {
    const third = 'farah.example@outlook.example.org';
    await held(third, name, /in none of your lists/, mine(), msg(), msg({ uid: 5, fromName: name, fromAddress: third, to: ['ali@company.example.com'], cc: [USER], date: '2026-12-21T09:00:00.000Z', messageId: '<own@x>' }));
  }
});
test('1: a colleague of the listed person, and somebody that person named first, are answered', async () => {
  for (const [from, messages] of [
    ['sara@company.example.com', [mine(), msg({ uid: 3, fromAddress: 'sara@company.example.com', fromName: 'Sara', messageId: '<s@x>' })]],
    ['pa@assistant.example.org', [mine(), msg({ cc: ['pa@assistant.example.org'] }), msg({ uid: 3, fromAddress: 'pa@assistant.example.org', fromName: 'PA', messageId: '<s@x>', date: '2026-12-21T11:00:00.000Z' })]],
  ] as [string, ThreadMessage[]][]) {
    const id = arrives({ from, messageId: '<s@x>' });
    thread(...messages);
    assert.equal((await answer(id)).sent, true, from);
  }
});

// ---- 2. A forward is no answer ----

test('2: a forward to somebody else is no answer: nothing is booked or closed without a note', async () => {
  const id = arrives();
  thread(mine(), msg(), forward);
  const before = sentMail().length;
  const shown = await inWake(id, () => act.threadText(id));
  assert.match(String(shown), /to somebody else only, which is no answer/);
  await assert.rejects(book(id), { code: 'needs_founder' });
  assert.equal(writes().length, 0);
  assert.match(notesOf(id), /somebody else/);
  const other = arrives();
  thread(mine(), msg(), forward);
  const r = await answer(other);
  assert.equal(r.sent, false);
  assert.match(r.held ?? '', /somebody else only/);
  assert.equal(sentMail().length, before);
});
test('2: an event closed with nothing sent leaves a note', async () => {
  const id = arrives();
  thread(mine(), msg(), mine({ uid: 6, date: '2026-12-21T09:00:00.000Z' }));
  await inWake(id, async () => {
    await assert.rejects(act.replyToEvent(id, REPLY), { code: 'already_answered' });
    assert.equal(act.eventDone(id, 'answered already').state, 'handled');
  });
  assert.match(notesOf(id), /without sending anything/);
});

// ---- 3, 4, 5. Quoted mail ----

const HEAD = '\n\nFrom: Farah Example <farah.example@gmail.com>\nSent: Sunday, 20 December 2026 11:00\nTo: Ali Khan <ali@company.example.com>\nSubject: KFUPM student research\n\n';
const WRAPPED = BODY.replace('how you', 'how\nyou');
const cutOf = (raw: string) => splitBody(raw).cut;

test('3: an answer Relay sent is known when it is quoted back', async () => {
  const id = arrives();
  thread(mine(), msg());
  assert.equal((await answer(id)).sent, true);
  assert.equal(keptAnswers('ali@company.example.com').length, 1);
  const second = arrives({ messageId: '<in-2@x>' });
  const { body, cut } = splitBody(`Good, see you then.${HEAD}${REPLY}\n\nFrom: Ali Khan\nSent: Sunday\n\nMonday 4 pm works.${HEAD}${WRAPPED}`);
  thread(mine(), msg(), msg({ uid: 4, messageId: '<in-2@x>', date: '2026-12-21T12:00:00.000Z', text: body, cut }));
  assert.equal((await answer(second)).sent, true);
});
test('4: a short answer under or between quoted lines counts as theirs', () => {
  const own = [BODY];
  assert.equal(linesOfOthers(cutOf(`See below.${HEAD}${WRAPPED}`), own), false);
  for (const extra of ['No', 'no', 'Next week', 'Not next week', 'Date: never, please stop writing to me']) assert.equal(linesOfOthers(cutOf(`See below.${HEAD}${WRAPPED}\n${extra}\n`), own), true, extra);
  assert.equal(linesOfOthers(cutOf(`See below.${HEAD}${BODY} No, please stop writing.`), own), true);
  assert.equal(linesOfOthers(cutOf(`See below.${HEAD}Dear Ali, I am a student at KFUPM.\nNo\nI would like to know how you store water. Could we talk for 15 minutes next week?`), own), true);
});
test('5: links as Outlook writes them, Safe Links and curly quotes are the founder\'s own lines', () => {
  const own = 'Great, Monday 4 pm it is. The link is https://meet.google.com/aaa-bbbb-ccc\nWrite to farah.example@gmail.com if it doesn\'t open.';
  for (const quoted of [
    own.replace(/(https:\S+)/, '$1<$1>'),
    own.replace(/(https:\S+)/, 'https://eur01.safelinks.protection.outlook.com/?url=https%3A%2F%2Fmeet.google.com%2Faaa-bbbb-ccc&data=05'),
    own.replace(/(farah\.example@gmail\.com)/, '$1<mailto:$1>'),
    own.replace("'", '\u2019'),
  ]) assert.equal(linesOfOthers(cutOf(`Can we move it?${HEAD}${quoted}`), [own]), false, quoted);
});

// ---- 6. Before a call is booked ----

test('6: no call is booked where the confirmation would be held', async () => {
  const sent = (o: object) => addSentLine({ kind: 'reply', channel: 'gmail', to: 'ali@company.example.com', thread: 'x', ...o } as never);
  const cases: [string, ThreadMessage, (() => void)?][] = [
    ['do not contact', msg({ cc: ['omar@company.example.com'] }), () => write('autopilot-state.md', '## Standing facts\n- DO NOT CONTACT Omar Blocked (Company, omar@company.example.com)\n')],
    ['mailing list', msg({ cc: ['all-staff@company.example.com'] })],
    ['other addresses', msg({ cc: [1, 2, 3, 4, 5, 6].map((x) => `p${x}@company.example.com`) })],
    ['3 answers', msg(), () => [1, 2, 3].forEach(() => sent({}))],
    ['KFUPM mailbox', msg(), () => sent({ channel: 'kfupm', eventId: 'e-00000000' })],
  ];
  for (const [what, message, prepare] of cases) {
    fs.rmSync(FILES.sent, { force: true });
    fs.rmSync(STATE, { force: true });
    prepare?.();
    const id = arrives();
    thread(mine(), message);
    await assert.rejects(book(id), { code: 'needs_founder' }, what);
    assert.equal(writes().length, 0, what);
  }
});

// ---- 8, 9. What they ask ----

test('8: more ways to ask about their data, and fewer ordinary replies taken for one', () => {
  for (const s of ['how did you find me?', 'where u got my email??', 'Were did you get my adress from', 'Could you tell me how you obtained it?', 'Which website did you take my email from?', 'Do you store any information about me?', 'I would like to exercise my right to be forgotten.', 'ممكن تمسح رقمي لو سمحت', 'كيف وصلتوا لي؟']) assert.equal(asksAboutData(s), true, s);
  for (const s of ['I do not know why you did not receive my email, I sent the times yesterday.', 'Not sure how the filter works, but did you get my last email with the times?', 'How would you like to have my data, as Excel or PDF?']) assert.equal(asksAboutData(s), false, s);
});
test('9: an unmistakable request to stop is seen in English and Arabic', () => {
  for (const s of ['Please stop emailing me.', 'Stop writing to me', 'stop messaging me please', 'Please stop contacting me.', 'Do not contact me again.', "Don't email me.", 'Do not write to me any more.', 'Remove me from your list.', 'Kindly remove me from your mailing list', 'Unsubscribe', 'لا تراسلني', 'لا تتواصل معي مرة أخرى', 'أرجو التوقف. توقف عن مراسلتي', 'احذفني من القائمة']) assert.equal(asksToStop(s), true, s);
  for (const s of ["Don't hesitate to contact me.", "I can't stop by on Monday.", "If you don't email me by Monday I will assume no.", 'Do not contact me before 10, after that any time.', "Don't email me on Friday, Sunday is better.", 'Stop by my office on Sunday.', 'Please email me the questions.', 'Do not call, write to me.', 'You can remove me from the Monday slot, Tuesday is better.', 'لا تتردد في مراسلتي', 'لا تتواصل معي قبل العاشرة، بعدها أي وقت']) assert.equal(asksToStop(s), false, s);
});
test('9: a request to stop gets no answer and no call, only a note with their words', async () => {
  const before = sentMail().length;
  for (const run of [answer, book]) {
    const id = arrives();
    thread(mine(), msg({ text: 'Please stop emailing me.' }));
    await assert.rejects(run(id), { code: 'stop_request' });
    assert.match(notesOf(id), /Their words: "Please stop emailing me\."/);
    assert.equal(findEvent(id).state, 'skipped');
  }
  assert.equal(sentMail().length, before);
  assert.equal(writes().length, 0);
  // "Don't hesitate to contact me" is answered as usual, once the founder has closed the notes above.
  act.closeNote('ali@company.example.com');
  const id = arrives({ messageId: '<in-9@x>' });
  thread(mine(), msg({ messageId: '<in-9@x>', text: "Sure. Don't hesitate to contact me." }));
  assert.equal((await answer(id)).sent, true);
});
