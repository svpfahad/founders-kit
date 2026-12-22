// One test for each safety rule that has a letter. B, I and the KFUPM half
// of D need the Outlook page and are in rehearsal.test.ts. Nothing here reaches a real mailbox or calendar.
import { ROOT, RUNNING, setControl, setKfupm, write } from './env.ts';
import { USER, resetFake, writes } from './calendar-fake.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import * as act from '../src/actions.ts';
import * as cal from '../src/calendar/book.ts';
import { riyadhInstant } from '../src/calendar/slots.ts';
import { FILES, HOME_DIR, TOOL_ROOT, ensureHome, isOwnAddress } from '../src/config.ts';
import { writeMode } from '../src/control.ts';
import { doNotContact, retry } from '../src/donotcontact.ts';
import { addEvent, type RelayEvent } from '../src/events.ts';
import { imapSeams } from '../src/gmail/imap.ts';
import { processNew } from '../src/gmail/watch.ts';
import { cleanBody, planReply, readThread, renderThread, splitBody, type ThreadMessage } from '../src/gmail/thread.ts';
import { saveSnapshot } from '../src/outlook/thread.ts';
import { isFounder } from '../src/prospects.ts';
import { sendQueue } from '../src/queue.ts';
import { asksAboutData } from '../src/requests.ts';

retry.pauseMs = 0;
ensureHome();
const KFUPM = 's200000000@kfupm.edu.sa';
const FORMAL = 'Dear Ali, a short question about how you store water.';
const row = (n: number, org: string, person: string, email: string) => `${n},${org},${person},${email},A,KFUPM student research,"${FORMAL}",list.csv\n`;
write(
  'queue/send-queue.csv',
  `qno,organisation,person,email,segment,subject,body,source_file\n${row(1, 'Company', 'Ali Khan', 'ali@company.example.com')}${row(2, 'Uni', 'Farah Example', 'farah.namesake@kfupm.edu.sa')}${row(3, 'Rival', 'Sara Other', 'sara@rival.example.com')}${row(4, 'Uni', 'Noor Alami', 'noor@kfupm.edu.sa')}${row(5, 'Mail', 'Lina Dot', 'lina.example@gmail.com')}${row(6, 'Twin One', 'Omar Twin', 'omar@one.example.com')}${row(7, 'Twin Two', 'Omar Twin', 'omar@two.example.com')}`,
);
write('queue/sent-log.csv', 'qno,email,result,time_riyadh,note\n');
write('bookings.csv', 'person,organisation,segment,date_riyadh,time_riyadh,their_timezone,meeting_link,official_email,booked_on,notes\n');

const CLOCK = '2026-12-21T08:00:00.000Z';
const MONDAY = '2026-12-28 16:00';
let serial = 0;
function arrives(o: Partial<RelayEvent> = {}): string {
  serial++;
  const id = `e-${String(serial).padStart(8, 'b')}`;
  addEvent({ id, at: new Date().toISOString(), channel: 'gmail', kind: 'reply', from: 'ali@company.example.com', name: 'Ali Khan', subject: 'Re: KFUPM student research', threadId: `19100000${String(serial).padStart(6, '0')}`, uid: serial, messageId: '<in-1@company.example.com>', receivedAt: new Date().toISOString(), reason: 'test', inThread: true, state: 'new', ...o });
  return id;
}
const msg = (o: Partial<ThreadMessage> = {}): ThreadMessage => ({ uid: 1, direction: 'in', fromName: 'Ali Khan', fromAddress: 'ali@company.example.com', replyTo: null, to: ['farah.example@gmail.com'], cc: [], date: CLOCK, subject: 'Re: KFUPM student research', messageId: '<in-1@company.example.com>', references: ['<out-1@gmail.com>'], text: 'Sure, Monday at 4 pm works.', automatic: false, ...o });
const mine = (to = ['ali@company.example.com'], o: Partial<ThreadMessage> = {}) => msg({ uid: 0, direction: 'out', fromName: 'Farah Example', fromAddress: 'farah.example@gmail.com', to, cc: [KFUPM], date: '2026-12-20T08:00:00.000Z', subject: 'KFUPM student research', messageId: '<out-1@gmail.com>', references: [], text: FORMAL, full: FORMAL, ...o });
const thread = (...messages: ThreadMessage[]) => {
  act.seams.readThread = async () => messages;
};
async function inWake<T>(id: string, fn: () => Promise<T> | T): Promise<T> {
  Object.assign(process.env, { RELAY_WAKE: '1', RELAY_WAKE_EVENTS: id });
  try {
    return await fn();
  } finally {
    delete process.env.RELAY_WAKE;
    delete process.env.RELAY_WAKE_EVENTS;
  }
}
const REPLY = 'Thanks, that works for me. I will send a Google Meet link.\n\nBest,\nFarah Example, Civil Engineering, KFUPM';
const answer = (id: string) => inWake(id, () => act.replyToEvent(id, REPLY));
const book = (id: string) => inWake(id, () => act.calendarBook(id, MONDAY));
const notes = () => act.readNotes(200).map((n) => n.text).join('\n');
const STATE = path.join(ROOT, 'stage02', 'autopilot-state.md');

test.beforeEach(async () => {
  resetFake();
  cal.clock.now = () => riyadhInstant(2026, 12, 21, 9, 0);
  cal.clock.sleep = async () => {};
  setControl(RUNNING);
  writeMode('live');
  for (const f of [cal.POOL_FILE, FILES.sent, FILES.sentIndex, STATE, path.join(HOME_DIR, 'booked.jsonl'), path.join(HOME_DIR, 'notes.jsonl')]) fs.rmSync(f, { force: true });
  await cal.poolAdd(['https://meet.google.com/aaa-bbbb-ccc', 'https://meet.google.com/ddd-eeee-fff']);
});

test('A: somebody the founder only forwarded the thread to is answered by a draft only', async () => {
  const friend = 'friend.example@gmail.com';
  const id = arrives({ from: friend, name: 'A Friend' });
  thread(mine(), mine([friend], { uid: 2, text: 'Look at this', full: 'Look at this' }), msg({ fromName: 'A Friend', fromAddress: friend, text: 'Nice, well done!' }));
  const r = await answer(id);
  assert.equal(r.sent, false);
  assert.match(r.held ?? '', /only ever wrote to them/);
  // Somebody the other side brought in is no forward.
  const other = arrives({ from: 'colleague@company.example.com', name: 'A Colleague' });
  thread(mine(), msg({ uid: 1, cc: ['colleague@company.example.com'], messageId: '<in-0@company.example.com>' }), mine(['colleague@company.example.com'], { uid: 3 }), msg({ uid: 4, fromName: 'A Colleague', fromAddress: 'colleague@company.example.com' }));
  assert.doesNotMatch((await answer(other)).held ?? '', /only ever wrote/);
});

test('C: a newer message stops the calendar tools, as it stops the answer', async () => {
  const id = arrives();
  thread(mine(), msg(), msg({ uid: 2, date: '2026-12-21T08:30:00.000Z', messageId: '<in-2@company.example.com>', text: 'Actually, please do not contact me.' }));
  await assert.rejects(book(id), { code: 'newer_message' });
  await assert.rejects(inWake(id, () => act.calendarMove(id, MONDAY)), { code: 'newer_message' });
  await assert.rejects(inWake(id, () => act.calendarCancel(id)), { code: 'newer_message' });
  assert.equal(writes().length, 0);
});

test('D: a quote without marks is said to be cut, and lines of theirs under it hold the answer and the call', async () => {
  const raw = 'Sounds good.\r\n\r\nFrom: Farah Example <farah.example@gmail.com>\r\nSent: Sunday\r\nTo: Ali Khan\r\nSubject: KFUPM student research\r\n\r\nDear Ali, a short question about how you\r\nstore water.\r\n\r\nPlease do not write to me again.\r\n';
  const parts = splitBody(raw);
  assert.equal(parts.body, 'Sounds good.');
  assert.equal(cleanBody(raw), 'Sounds good.');
  assert.match(parts.cut, /do not write to me again/);

  const kept = imapSeams.client;
  const source = (from: string, body: string) => Buffer.from(`From: ${from}\r\nTo: farah.example@gmail.com\r\nSubject: Re: x\r\nMessage-ID: <d${body.length}@company.example.com>\r\n\r\n${body}`);
  imapSeams.client = (() => ({ on() {}, connect: async () => undefined, logout: async () => undefined, list: async () => [{ specialUse: '\\Sent', path: 'Sent' }, { specialUse: '\\All', path: 'All' }], getMailboxLock: async () => ({ release() {} }), search: async () => [1, 2], fetchAll: async () => [{ uid: 1, flags: new Set(), source: source('Farah Example <farah.example@gmail.com>', 'Dear Ali, a short question.\r\n'), internalDate: new Date('2026-12-20T08:00:00Z') }, { uid: 2, flags: new Set(), source: source('Ali Khan <ali@company.example.com>', raw), internalDate: new Date(CLOCK) }] })) as never;
  let read: ThreadMessage[];
  try {
    read = await readThread('1900000000000000123');
  } finally {
    imapSeams.client = kept;
  }
  assert.match(read[1]?.cut ?? '', /do not write/);
  assert.match(read[0]?.full ?? '', /short question/);
  assert.match(renderThread('1900000000000000123', read), /Sounds good\.\n\[the quoted mail under this is not shown\]/);

  const id = arrives();
  thread(mine(), msg({ text: parts.body, cut: parts.cut }));
  const r = await answer(id);
  assert.equal(r.sent, false);
  assert.match(r.held ?? '', /lines you did not write/);
  const second = arrives();
  thread(mine(), msg({ text: parts.body, cut: parts.cut }));
  await assert.rejects(book(second), { code: 'needs_founder' });
  assert.equal(writes().length, 0);
  // Nothing but the founder's own words under the quote: the answer goes out.
  const third = arrives();
  thread(mine(), msg({ text: parts.body, cut: parts.cut.replace('Please do not write to me again.', '') }));
  assert.equal((await answer(third)).sent, true);
});

const ASKS = [
  'How did you get my email?',
  'Where did you get my email from?',
  'May I ask where you got my email address?',
  'Can I ask how you found my details?',
  'Who gave you my email?',
  'How did you come across my address?',
  'How did you get my contacts?',
  'From where did you have my email',
  'What data do you hold about me?',
  'Please delete my data.',
  'Please remove me from your database.',
  'Please delete my email from your list.',
  'Send me a copy of the personal data you hold on me.',
  'Where is my data stored?',
  'من أين حصلت على بريدي؟',
  'احذف بياناتي من فضلك',
];
const ORDINARY = [
  'My email is ali@company.example.com, write to me there.',
  'Please send the details to my colleague.',
  'You can contact me on Sunday.',
  'Sure, Tuesday at 4 pm works for me.',
  'Here is my number, call me after 3.',
  'How did you get interested in water storage?',
  'I got your email, thank you. What information do you need from me?',
  'Could you send me more details about the project?',
  'I will remove the old meeting from my calendar.',
  'We store our water data in a spreadsheet, happy to show you.',
  'شكرا على تواصلك، يمكنك مراسلتي على بريدي الشخصي.',
  'أرسل التفاصيل على ايميلي لو سمحت',
];

test('E: questions about their own data are seen, ordinary replies are not taken for them', async () => {
  for (const text of ASKS) assert.equal(asksAboutData(text), true, text);
  for (const text of ORDINARY) assert.equal(asksAboutData(text), false, text);
  const id = arrives();
  thread(mine(), msg({ text: 'Happy to help. But how did you get my email?' }));
  await assert.rejects(answer(id), { code: 'data_request' });
});

test('F: a stranger who shows the founder\'s own full name gets a draft and a note', async () => {
  const id = arrives({ from: 'farah.other@company.example.com', name: 'Farah Example' });
  thread(mine(['farah.other@company.example.com']), msg({ fromName: 'Farah Example', fromAddress: 'farah.other@company.example.com', cc: ['farah.other@company.example.com'] }));
  const r = await answer(id);
  assert.equal(r.sent, false);
  assert.match(r.held ?? '', /your own name/);
});

test('G: somebody on a list is never the founder by name alone', async () => {
  // The watcher: their mail is a reply, not taken for one of the founder's own.
  const inbox: Record<string, unknown>[] = [];
  const watched = { mailbox: { uidValidity: 7n, uidNext: 101 }, fetchAll: async () => inbox };
  await processNew(watched as never, {});
  inbox.push({ uid: 101, threadId: '1800000000101', internalDate: new Date(), envelope: { subject: 'Re: KFUPM student research', messageId: '<g1@kfupm.edu.sa>', from: [{ name: 'Farah Example', address: 'farah.namesake@kfupm.edu.sa' }] }, headers: Buffer.from('') });
  const woken: string[] = [];
  await processNew(watched as never, { onWakeEvent: (e) => woken.push(e.id) });
  assert.equal(woken.length, 1);
  assert.equal(isOwnAddress('farah.namesake@kfupm.edu.sa', 'Farah Example'), true);
  assert.equal(isFounder('farah.namesake@kfupm.edu.sa', 'Farah Example'), false);
  assert.equal(isFounder('farah.unlisted@kfupm.edu.sa', 'Farah Example'), true);
  const theirs = msg({ fromName: 'Farah Example', fromAddress: 'farah.namesake@kfupm.edu.sa' });
  assert.equal(planReply([mine(['farah.namesake@kfupm.edu.sa']), theirs]).to, 'farah.namesake@kfupm.edu.sa');
});

test('H: stop from an unlisted address marks the one listed person of that name, and says both', async () => {
  const id = arrives({ from: 'ali.private.example@gmail.com', name: 'Eng. Ali Khan' });
  thread(msg({ fromName: 'Eng. Ali Khan', fromAddress: 'ali.private.example@gmail.com', text: 'Stop writing to me.' }));
  await inWake(id, () => act.markDoNotContact(id, false));
  assert.ok(doNotContact().match('ali@company.example.com'));
  assert.ok(doNotContact().match('ali.private.example@gmail.com'));
  assert.match(notes(), /ali\.private\.example@gmail\.com asked not to be contacted[^\n]*Also marked: Ali Khan/);
  // Two people of that name in two organisations: nobody can tell which, so neither is marked.
  fs.rmSync(STATE);
  const twin = arrives({ from: 'omar.private.example@gmail.com', name: 'Omar Twin' });
  thread(msg({ fromName: 'Omar Twin', fromAddress: 'omar.private.example@gmail.com' }));
  await inWake(twin, () => act.markDoNotContact(twin, false));
  assert.equal(doNotContact().match('omar@one.example.com'), null);
  assert.match(notes(), /the person on your list is still open/);
});

test('J: a question about their data stops a booking too', async () => {
  const id = arrives();
  thread(mine(), msg({ text: 'Where did you get my email? Monday at 4 is fine.' }));
  await assert.rejects(book(id), { code: 'data_request' });
  assert.equal(writes().length, 0);
});

test('K: only listed addresses are marked besides the sender, and never a whole university or mail service', async () => {
  const id = arrives({ from: 'x.example@gmail.com', name: 'Unknown Person' });
  thread(mine(['ali@company.example.com', 'teacher@school.example.net']), msg({ fromName: 'Unknown Person', fromAddress: 'x.example@gmail.com' }));
  await inWake(id, () => act.markDoNotContact(id, false));
  assert.ok(doNotContact().match('ali@company.example.com'));
  assert.equal(doNotContact().match('teacher@school.example.net'), null);

  for (const [from, name] of [['noor@kfupm.edu.sa', 'Noor Alami'], ['lina.example@gmail.com', 'Lina Dot'], ['sara@rival.example.com', 'Sara Other']] as const) {
    const each = arrives({ from, name });
    thread(mine([from]), msg({ fromName: name, fromAddress: from }));
    await inWake(each, () => act.markDoNotContact(each, true));
  }
  const lines = fs.readFileSync(STATE, 'utf8').split('\n');
  const whole = (address: string) => lines.filter((l) => l.includes(address)).some((l) => l.includes('whole organisation'));
  assert.equal(whole('noor@kfupm.edu.sa'), false);
  assert.equal(whole('lina.example@gmail.com'), false);
  assert.equal(whole('sara@rival.example.com'), true);
  assert.match(notes(), /Only this person is blocked, not the organisation/);
});

test('L: reply_send says who was left out, and the prompt says what to do with that', async () => {
  const id = arrives();
  thread(mine(), msg({ cc: ['stranger.example@gmail.com'] }));
  assert.deepEqual((await answer(id)).leftOut, ['stranger.example@gmail.com']);
  assert.match(fs.readFileSync(path.join(TOOL_ROOT, 'prompts', 'reply-handler.template.md'), 'utf8'), /"leftOut".*did not get your reply/);
});

test('M: a queue run stops when its lock is no longer its own', async () => {
  writeMode('watch');
  const lock = path.join(HOME_DIR, 'queue.lock');
  const log: string[] = [];
  try {
    const r = await sendQueue({ ranges: [[1, 7]], max: 3, gap: [0, 0], log: (line) => {
      log.push(line);
      if (line.startsWith('drafted')) fs.writeFileSync(lock, '1');
    } });
    assert.match(r.stopped ?? '', /took over/);
    assert.equal(r.drafted, 1);
  } finally {
    fs.rmSync(lock, { force: true });
  }
});

test('M: calls booked and not yet confirmed count towards the day\'s answers from the university mailbox', async () => {
  setKfupm({ send: true, emailsPer24h: 1 });
  fs.writeFileSync(FILES.outlookHealth, JSON.stringify({ state: 'ok', writtenAt: new Date().toISOString() }));
  act.seams.rehearse = async () => [];
  const kfupm = (from: string, name: string) => {
    const at = new Date().toISOString();
    const id = arrives({ channel: 'kfupm', from, name, threadId: `conv-${serial}`, messageId: null, shownAt: at.slice(0, 16), receivedAt: at });
    saveSnapshot({ event: id, convId: `conv-${serial - 1}`, savedAt: at, from, name, subject: 'RE: KFUPM student research', shownFrom: `${name}<${from}>`, receivedAt: at, to: '', cc: '', people: [{ name: 'Farah', address: USER }], text: 'Monday at 4 pm is fine.', full: true });
    return id;
  };
  const first = kfupm('sara@rival.example.com', 'Sara Other');
  assert.equal((await book(first)).booked, true);
  const second = kfupm('ali@company.example.com', 'Ali Khan');
  await assert.rejects(book(second), { code: 'needs_founder' });
  assert.match(notes(), /calls still to be confirmed/);
});
