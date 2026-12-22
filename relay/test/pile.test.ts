// Gmail can put emails to several people into one thread. Everybody's answer still has to reach the right person.
import { ROOT, RUNNING, sentMail, setControl, write } from './env.ts';
import { USER, resetFake } from './calendar-fake.ts';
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
import { addEvent, findEvent, readEvents, type RelayEvent } from '../src/events.ts';
import { imapSeams, loadSentIndex } from '../src/gmail/imap.ts';
import { ownPartOf, readThread, type ThreadMessage } from '../src/gmail/thread.ts';
import { processNew, seams as watchSeams } from '../src/gmail/watch.ts';
import { addSentLine } from '../src/sentlog.ts';

retry.pauseMs = 0;
ensureHome();
const UNI = 's200000000@kfupm.edu.sa';
const [ALI, HUDA, OMAR] = ['ali@company.example.com', 'huda@farm.example.org', 'omar@pumps.example.net'];
const NAMES: Record<string, string> = { [ALI]: 'Ali Khan', [HUDA]: 'Huda Sami', [OMAR]: 'Omar Haddad', [USER]: 'Farah Example', [UNI]: 'Farah Example' };
const row = (n: number, organisation: string, who: string) => `${n},${organisation},${NAMES[who]},${who},A,KFUPM student research,"Dear ${NAMES[who]}, could we talk for 15 minutes next week?",l.csv`;
write('queue/send-queue.csv', `qno,organisation,person,email,segment,subject,body,source_file\n${row(1, 'Company', ALI)}\n${row(2, 'Farm', HUDA)}\n${row(3, 'Pumps', OMAR)}\n`);
write('queue/sent-log.csv', 'qno,email,result,time_riyadh,note\n');

// ---- A made-up mailbox: only what Relay asks Gmail for ----

const T = '1940000000000000001';
interface Mail { uid: number; thread: string; from: string; to: string[]; cc: string[]; id: string; names: string[]; at: Date; text: string; sent: boolean; subject: string }
let box: Mail[] = [];
const put = (from: string, to: string, text: string, o: Partial<Mail> = {}): Mail => {
  const uid = box.length + 1;
  const own = from === USER || from === UNI;
  const mail = { uid, thread: T, from, to: [to], cc: own ? [from === USER ? UNI : USER] : [], id: `<m${uid}@mail.example.com>`, names: [], at: new Date(Date.UTC(2026, 11, 21, 8, uid)), text, sent: from === USER, subject: own ? 'KFUPM student research' : 'Re: KFUPM student research', ...o };
  box.push(mail);
  return mail;
};
const person = (address: string) => ({ name: NAMES[address] ?? '', address });
const fetched = (m: Mail) => ({
  uid: m.uid,
  threadId: m.thread,
  internalDate: m.at,
  flags: new Set<string>(),
  labels: new Set(m.sent ? ['\\Sent'] : []),
  envelope: { subject: m.subject, messageId: m.id, from: [person(m.from)], to: m.to.map(person), cc: m.cc.map(person) },
  headers: Buffer.from(m.names.length > 0 ? `References: ${m.names.join(' ')}\r\nIn-Reply-To: ${m.names.at(-1)}\r\n\r\n` : ''),
  source: Buffer.from(`From: ${NAMES[m.from] ?? ''} <${m.from}>\r\nTo: ${m.to.join(', ')}\r\nSubject: ${m.subject}\r\nMessage-ID: ${m.id}\r\n${m.names.length > 0 ? `References: ${m.names.join(' ')}\r\n` : ''}\r\n${m.text}\r\n`),
});
const client = {
  on() {},
  connect: async () => undefined,
  logout: async () => undefined,
  list: async () => [{ specialUse: '\\Sent', path: 'Sent' }, { specialUse: '\\All', path: 'All' }],
  getMailboxLock: async () => ({ release() {} }),
  search: async (q: { threadId?: string; gmraw?: string }) => box.filter((m) => (q.threadId ? m.thread === q.threadId : (q.gmraw ?? '').includes(`rfc822msgid:${m.id.slice(1, -1)}`))).map((m) => m.uid),
  fetchAll: async (range: string) => range.split(',').flatMap((uid) => box.filter((m) => m.uid === Number(uid))).map(fetched),
};
imapSeams.client = (() => client) as never;
const realThread = act.seams.readThread;

let n = 0;
/** Their mail as an event, as the watcher records it. */
function arrives(m: Mail, o: Partial<RelayEvent> = {}): string {
  const id = `e-${String(++n).padStart(8, 'd')}`;
  addEvent({ id, at: new Date().toISOString(), channel: 'gmail', kind: 'reply', from: m.from, name: NAMES[m.from] ?? '', subject: m.subject, threadId: m.thread, uid: m.uid, messageId: m.id, receivedAt: m.at.toISOString(), reason: '', inThread: true, state: 'new', ...o });
  return id;
}
async function inWake<R>(ids: string[], fn: () => Promise<R>): Promise<R> {
  Object.assign(process.env, { RELAY_WAKE: '1', RELAY_WAKE_EVENTS: ids.join(',') });
  try {
    return await fn();
  } finally {
    delete process.env.RELAY_WAKE;
    delete process.env.RELAY_WAKE_EVENTS;
  }
}
const to = (who: string) => `Dear ${NAMES[who]}, thank you, that works.\n\nBest,\nFarah Example, Civil Engineering, KFUPM`;
const wentTo = (since: number) => sentMail().slice(since).map((m) => JSON.stringify(m.envelope ?? m.to).match(/[\w.]+@(company|farm|pumps)[\w.]+/)?.[0]);
const notes = () => act.readNotes(500).map((x) => x.text).join('\n');

/** The founder wrote to three people from the university mailbox. Gmail shows the copies, and the answers, as one thread. */
function pile() {
  box = [];
  const [a, b, c] = [ALI, HUDA, OMAR].map((who) => put(UNI, who, `Dear ${NAMES[who]}, could we talk?`));
  const answerC = put(OMAR, UNI, 'Yes, next week.', { cc: [USER], names: [c!.id] });
  put(USER, OMAR, 'Thank you, Omar.', { names: [c!.id, answerC.id], subject: 'Re: KFUPM student research' });
  const fromAli = put(ALI, UNI, 'Monday 4 pm works for me.', { cc: [USER], names: [a!.id] });
  const fromHuda = put(HUDA, UNI, 'What is this about, please?', { cc: [USER], names: [b!.id] });
  return { fromAli, fromHuda };
}

test.beforeEach(async () => {
  resetFake();
  cal.clock.now = () => riyadhInstant(2026, 12, 21, 12, 0);
  cal.clock.sleep = async () => {};
  act.seams.readThread = realThread;
  setControl(RUNNING);
  writeMode('live');
  for (const f of [cal.POOL_FILE, FILES.sent, path.join(HOME_DIR, 'answers.jsonl'), path.join(HOME_DIR, 'notes.jsonl'), path.join(HOME_DIR, 'stops.jsonl'), path.join(ROOT, 'stage02', 'autopilot-state.md')]) fs.rmSync(f, { force: true });
  write('bookings.csv', 'person,organisation,segment,date_riyadh,time_riyadh,their_timezone,meeting_link,official_email,booked_on,notes\n');
  await cal.poolAdd(['https://meet.google.com/aaa-bbbb-ccc']);
});

test('each person is shown and answered alone, whoever wrote last in the thread', async () => {
  const { fromAli, fromHuda } = pile();
  const [a, b] = [arrives(fromAli), arrives(fromHuda)];
  const before = sentMail().length;
  await inWake([a, b], async () => {
    const shown = await act.threadText(a);
    assert.match(shown, /Monday 4 pm works/);
    assert.match(shown, /Dear Ali Khan, could we talk/);
    assert.doesNotMatch(shown, /Huda|Omar|What is this about/, 'nobody reads what others wrote');
    const one = await act.replyToEvent(a, to(ALI));
    assert.deepEqual([one.sent, one.to], [true, ALI]);
    assert.match(await act.threadText(b), /What is this about/);
    const two = await act.replyToEvent(b, to(HUDA));
    assert.deepEqual([two.sent, two.to], [true, HUDA]);
  });
  assert.deepEqual(wentTo(before), [ALI, HUDA]);
  assert.deepEqual([findEvent(a).state, findEvent(b).state], ['handled', 'handled']);
});

test('the same without reading first, and in watch mode the draft is for the right person', async () => {
  const { fromAli } = pile();
  const live = arrives(fromAli);
  assert.equal((await inWake([live], () => act.replyToEvent(live, to(ALI)))).to, ALI);
  writeMode('watch');
  fs.rmSync(FILES.sent, { force: true });
  const again = arrives(fromAli);
  const draft = await inWake([again], async () => {
    await act.threadText(again);
    return act.replyToEvent(again, to(ALI));
  });
  assert.deepEqual([draft.sent, draft.to], [false, ALI]);
  assert.match(draft.draftFile ?? '', /ali@company/);
});

test('a thread of several people is not shown as a mix when nobody is named', async () => {
  pile();
  await assert.rejects(readThread(T), { code: 'many_conversations' });
  assert.deepEqual((await readThread(T, 8, { from: HUDA })).map((m) => m.text), ['Dear Huda Sami, could we talk?', 'What is this about, please?']);
  assert.ok((await readThread(T, 8, { from: HUDA })).every((m) => m.pile));
  await assert.rejects(readThread(T, 8, { from: 'nobody@else.example' }), { code: 'no_thread' });
  // An ordinary thread needs no name, and says nothing about a pile.
  box = box.filter((m) => [m.from, ...m.to].includes(ALI));
  assert.deepEqual((await readThread(T)).map((m) => m.pile), [undefined, undefined]);
});

test('three answers to others in the thread do not use up the three a day of this person', async () => {
  const { fromAli } = pile();
  for (const other of [OMAR, HUDA, OMAR]) addSentLine({ kind: 'reply', to: other, cc: [], subject: 'Re: KFUPM student research', thread: T } as never);
  const id = arrives(fromAli);
  assert.equal((await inWake([id], () => act.replyToEvent(id, to(ALI)))).sent, true);
  for (let i = 0; i < 2; i += 1) addSentLine({ kind: 'reply', to: ALI, cc: [], subject: 'Re: KFUPM student research', thread: T } as never);
  const more = arrives(fromAli);
  await assert.rejects(inWake([more], () => act.replyToEvent(more, to(ALI), { force: false })), { code: 'reply_loop' });
});

test('a stranger whose mail Gmail put into the thread gets a draft at most', async () => {
  pile();
  const stranger = put('someone@else.example', UNI, 'Tell me more about all of them.', { cc: [USER], names: ['<unknown@else.example>'] });
  const id = arrives(stranger);
  const r = await inWake([id], async () => {
    assert.doesNotMatch(await act.threadText(id), /Ali|Huda|Omar/);
    return act.replyToEvent(id, to(ALI));
  });
  assert.equal(r.sent, false);
});

test('where the mails name nothing and the thread cannot be taken apart, the answer is held, and no call is agreed', async () => {
  const m = (o: Partial<ThreadMessage>): ThreadMessage => ({ uid: 1, direction: 'in', fromName: 'Ali Khan', fromAddress: ALI, replyTo: null, to: [USER], cc: [], date: '2026-12-21T08:00:00.000Z', subject: 'Re: KFUPM student research', messageId: '<in-a@x>', references: [], text: 'Monday 4 pm works for me.', automatic: false, ...o });
  const mix = [m({ uid: 0, direction: 'out', fromAddress: USER, to: [ALI], date: '2026-12-20T08:00:00.000Z', messageId: '<out-a@x>' }), m({ uid: 1, direction: 'out', fromAddress: USER, to: [HUDA], date: '2026-12-20T08:01:00.000Z', messageId: '<out-b@x>' }), m({ uid: 2 }), m({ uid: 3, fromName: 'Huda Sami', fromAddress: HUDA, date: '2026-12-21T09:00:00.000Z', messageId: '<in-b@x>', text: 'What is this about, please?' })];
  act.seams.readThread = async () => mix;
  const event = { from: ALI, uid: 2, thread: '1940000000000000002', id: '<in-a@x>', at: new Date('2026-12-21T08:00:00.000Z'), subject: 'Re: KFUPM student research' } as Mail;
  const before = sentMail().length;
  const id = arrives(event);
  const r = await inWake([id], async () => {
    await act.threadText(id);
    return act.replyToEvent(id, to(ALI));
  });
  assert.equal(r.sent, false);
  assert.match(r.held ?? '', /newest message in that thread is from huda@farm\.example\.org, and nothing connects them with ali@company\.example\.com/);
  assert.equal(sentMail().length, before);
  assert.match(notes(), /was written but not sent, because the newest message in that thread is from huda@farm/);
  // By hand it is held as well, unless the founder insists.
  const byHand = arrives(event);
  await act.threadText(byHand);
  assert.match((await act.replyToEvent(byHand, to(ALI))).held ?? '', /nothing connects/);
  assert.equal(sentMail().length, before);
  const call = arrives(event);
  await assert.rejects(inWake([call], async () => {
    await act.threadText(call);
    return act.calendarBook(call, '2026-12-28 16:00');
  }), { code: 'needs_founder' });
  // A colleague at the same firm, or somebody who has them in Cc, still answers for them.
  fs.rmSync(FILES.sent, { force: true }); // drafts count towards the three answers a day
  for (const [name, o] of [['colleague', { fromAddress: 'sara@company.example.com' }], ['with them in Cc', { fromAddress: 'sara@office.example.net', cc: [ALI] }]] as const) {
    act.seams.readThread = async () => [mix[0]!, mix[2]!, m({ uid: 4, fromName: 'Sara', date: '2026-12-21T09:30:00.000Z', messageId: `<${name.length}@x>`, text: 'Monday is fine.', ...o } as Partial<ThreadMessage>)];
    const other = arrives(event);
    const answer = await inWake([other], async () => {
      await act.threadText(other);
      return act.replyToEvent(other, to(ALI));
    });
    assert.doesNotMatch(answer.held ?? '', /nothing connects/, name);
  }
});

test('the watcher: being in the thread is not enough, an email from this Gmail has to stand in their own conversation', async () => {
  const kept = watchSeams.ownPartOf;
  watchSeams.ownPartOf = ownPartOf;
  try {
    const { fromAli } = pile();
    // Only Omar was ever answered from Gmail.
    const index = { ...loadSentIndex(), threads: { [T]: { subject: 'KFUPM student research', to: [OMAR], lastAt: '2026-12-21T08:05:00.000Z' } } };
    fs.writeFileSync(FILES.sentIndex, JSON.stringify(index));
    const omar = put(OMAR, USER, 'Sunday then?', { names: [box[4]!.id] });
    const inbox: unknown[] = [];
    const watched = { mailbox: { uidValidity: 7n, uidNext: 101 }, fetchAll: async () => inbox };
    await processNew(watched as never, {});
    inbox.push({ ...fetched(fromAli), uid: 101 }, { ...fetched(omar), uid: 102 });
    await processNew(watched as never, {});
    const seen = (who: string) => readEvents().filter((e) => e.from === who && e.uid > 100).at(-1)?.inThread;
    assert.deepEqual([seen(ALI), seen(OMAR)], [false, true]);
    // When Gmail does not answer, an email from this account to their address counts.
    watchSeams.ownPartOf = async () => Promise.reject(new Error('no answer'));
    fs.writeFileSync(FILES.sentIndex, JSON.stringify({ ...index, sentTo: { [HUDA]: '2026-12-21T08:00:00.000Z' } }));
    inbox.push({ ...fetched(put(HUDA, USER, 'Hello?')), uid: 103 }, { ...fetched(put(ALI, USER, 'Hello?')), uid: 104 });
    await processNew(watched as never, {});
    assert.deepEqual([seen(HUDA), seen(ALI)], [true, false]);
  } finally {
    watchSeams.ownPartOf = kept;
  }
});
