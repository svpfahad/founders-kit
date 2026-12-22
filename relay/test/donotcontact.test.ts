// "Do not contact": a person the founder marked gets nothing from Relay, on any channel (the kit's rule).
// The first test is the rule itself. The others each keep one gap closed. Calendar changes are in booking.test.ts.
import './env.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import * as act from '../src/actions.ts';
import { FILES, HOME_DIR } from '../src/config.ts';
import { writeMode } from '../src/control.ts';
import { parseTableStrict } from '../src/csv.ts';
import { doNotContact, nameWords, retry } from '../src/donotcontact.ts';
import { addEvent, findEvent, pendingForWake, type RelayEvent } from '../src/events.ts';
import { loadSentIndex } from '../src/gmail/imap.ts';
import { deliver } from '../src/gmail/send.ts';
import { namesOf, shownNames, type ThreadMessage } from '../src/gmail/thread.ts';
import { saveSnapshot } from '../src/outlook/thread.ts';
import { planQueue, sendQueue } from '../src/queue.ts';
import { runWake } from '../src/wake.ts';
import { ROOT, RUNNING, SMTP_FILE, STAGE, sentMail, setControl, write } from './env.ts';

retry.pauseMs = 0;

const KFUPM = 's200000000@kfupm.edu.sa';
const SUBJECT = 'KFUPM student research';
const TEXT = 'Thanks, that works for me. I will send a Google Meet link for Tuesday.\n\nBest,\nFarah Example, Civil Engineering, KFUPM';
const SENT_HEAD = 'no,person,organisation,email,result,time_riyadh,note\n';
const QUEUE_HEAD = 'qno,organisation,person,email,segment,subject,body,source_file\n';
const queueRow = (qno: number, person: string, email: string, body = 'Dear Sir, a short question about water supply.') => `${qno},Org,${person},${email},A,${SUBJECT},"${body}",list.csv\n`;

const ev = (id: string, o: Partial<RelayEvent> = {}): RelayEvent => ({
  id,
  at: new Date().toISOString(),
  channel: 'gmail',
  kind: 'reply',
  from: 'sami@org.example.com',
  name: 'Sami Fine',
  subject: `Re: ${SUBJECT}`,
  threadId: `18${id.slice(-4)}`,
  uid: 10,
  messageId: '<in-1@org.example.com>',
  receivedAt: new Date().toISOString(),
  reason: 'test',
  inThread: true,
  state: 'new',
  ...o,
});

const msg = (o: Partial<ThreadMessage>): ThreadMessage => ({
  uid: 1,
  direction: 'in',
  fromName: 'Sami Fine',
  fromAddress: 'sami@org.example.com',
  replyTo: null,
  to: ['farah.example@gmail.com'],
  cc: [],
  date: '2026-12-21T08:00:00.000Z',
  subject: `Re: ${SUBJECT}`,
  messageId: '<in-1@org.example.com>',
  references: ['<out-1@gmail.com>'],
  text: 'Sure, happy to talk.',
  automatic: false,
  ...o,
});
const sentTo = (to: string) => msg({ uid: 0, direction: 'out', fromName: 'Farah Example', fromAddress: 'farah.example@gmail.com', to: [to], cc: [KFUPM], date: '2026-12-20T08:00:00.000Z', subject: SUBJECT, messageId: '<out-1@gmail.com>', references: [] });

async function asWake<T>(ids: string[], fn: () => Promise<T> | T): Promise<T> {
  process.env.RELAY_WAKE = '1';
  process.env.RELAY_WAKE_EVENTS = ids.join(',');
  try {
    return await fn();
  } finally {
    delete process.env.RELAY_WAKE;
    delete process.env.RELAY_WAKE_EVENTS;
  }
}

const notes = () => act.readNotes(50).map((n) => n.text);
const drafts = () => {
  try {
    return fs.readdirSync(FILES.outbox);
  } catch {
    return [];
  }
};

test.beforeEach(() => {
  fs.rmSync(STAGE, { recursive: true, force: true });
  fs.mkdirSync(path.join(STAGE, 'queue'), { recursive: true });
  fs.rmSync(HOME_DIR, { recursive: true, force: true });
  fs.rmSync(SMTP_FILE, { force: true });
  write('queue/send-queue.csv', QUEUE_HEAD + queueRow(1, 'Lina Marked', 'lina@firm.example.com') + queueRow(2, 'Free Person', 'free@org3.example.com', 'Do not contact me again is something you can always say. A short question.') + queueRow(3, 'Tariq Open', 'tariq@open.example.com'));
  write('queue/sent-log.csv', 'qno,email,result,time_riyadh,note\n');
  setControl(RUNNING);
  writeMode('watch');
});

test('a marked person gets nothing: no email, no draft, no queue row, and no wake', async () => {
  // Marked the two ways the project's files do it: a result cell, and a status cell that names the address.
  write('email-sent-day1.csv', `${SENT_HEAD}1,Lina Marked,Firm,lina@firm.example.com,do_not_contact,2026-11-10 10:00,"DO NOT CONTACT (Farah 12 Nov 2026): no follow-up"\n2,Sami Fine,Org,sami@org.example.com,emailed,2026-11-10 10:01,\n`);
  write('prospects-extra.csv', 'no,person,role,organisation,status,profile_url\n7,Omar Second,Lead,Org2,"DO NOT CONTACT (Farah 12 Nov 2026): emailed 2026-11-10 (omar@org2.example.com); no follow-up or any message",https://example.com/p\n8,Other Person,Lead,Org2,emailed,https://example.com/q\n');
  const blocked = doNotContact();
  assert.deepEqual(blocked.people.flatMap((p) => p.addresses).sort(), ['lina@firm.example.com', 'omar@org2.example.com']);
  assert.deepEqual(blocked.unusable, []);
  // A message's own text is not a mark: row 2's body holds the words and stays in the queue.
  const plan = planQueue([[1, 3]], loadSentIndex());
  assert.deepEqual(plan.doNotContact, [1]);
  assert.deepEqual(plan.next.map((r) => r.qno), [2, 3]);

  for (const mode of ['watch', 'live'] as const) {
    writeMode(mode);
    await assert.rejects(deliver({ kind: 'new', to: 'omar@org2.example.com', subject: SUBJECT, text: TEXT }), { code: 'do_not_contact' });
    await assert.rejects(deliver({ kind: 'new', to: 'sami@org.example.com', cc: ['Lina@Firm.example.com'], subject: SUBJECT, text: TEXT }), { code: 'do_not_contact' });
    await assert.rejects(act.sendNew({ to: ' LINA@firm.example.com ', subject: SUBJECT, text: TEXT, again: true }), { code: 'do_not_contact' });
  }

  // Her reply: Claude is never started for it, and an answer tried anyway is refused and set aside.
  addEvent(ev('e-0000d001', { from: 'lina@firm.example.com', name: 'Lina Marked' }));
  addEvent(ev('e-0000d002', { from: 'Lina@Firm.example.com', name: '' }));
  act.seams.readThread = async () => [sentTo('lina@firm.example.com'), msg({ fromAddress: 'lina@firm.example.com', fromName: 'Lina Marked' })];
  await assert.rejects(asWake(['e-0000d001'], () => act.replyToEvent('e-0000d001', TEXT)), { code: 'do_not_contact' });
  assert.equal(findEvent('e-0000d001').state, 'skipped');
  assert.equal(act.setAsideDoNotContact(), 1);
  assert.equal(findEvent('e-0000d002').state, 'skipped');
  assert.equal(pendingForWake().length, 0);
  // Outside a wake the same answer is refused and the event is left as it is, for the founder.
  addEvent(ev('e-0000d003', { from: 'lina@firm.example.com', name: 'Lina Marked' }));
  await assert.rejects(act.replyToEvent('e-0000d003', TEXT), { code: 'do_not_contact' });
  assert.equal(findEvent('e-0000d003').state, 'new');

  assert.equal(sentMail().length, 0);
  assert.deepEqual(drafts(), []);
  assert.ok(notes().some((n) => n.startsWith('Lina Marked (lina@firm.example.com) is marked "do not contact" in your files')), notes().join('\n'));
});

// ---- a mark with no readable address blocked nobody ----

test('a mark on a row without an address still blocks the person: in the queue, in the tables, and from a second address', async () => {
  write('linkedin-sent-day1.csv', 'no,person,profile_url,result,time_riyadh,note\n1,"Dr. Lina Marked",https://www.linkedin.com/in/lina,do_not_contact,2026-12-20 10:00,\n2,Tariq Open,https://www.linkedin.com/in/tariq,sent,2026-12-20 10:01,\n');
  const blocked = doNotContact();
  assert.equal(blocked.people.length, 1);
  // Her address was never on the marked row: it is found under her name in the queue table.
  assert.deepEqual(blocked.people[0]?.addresses, ['lina@firm.example.com']);
  assert.deepEqual(planQueue([[1, 3]], loadSentIndex()).doNotContact, [1]);
  writeMode('live');
  await assert.rejects(deliver({ kind: 'new', to: 'lina@firm.example.com', subject: SUBJECT, text: TEXT }), { code: 'do_not_contact' });

  // She writes from an address no file holds, her name in the "Last, First (Company)" form.
  addEvent(ev('e-0000d101', { from: 'lina.private@home.example.com', name: 'Marked, Lina (Firm)' }));
  assert.equal(act.setAsideDoNotContact(), 1);
  assert.equal(findEvent('e-0000d101').state, 'skipped');
  addEvent(ev('e-0000d102', { from: 'lina.private@home.example.com', name: 'LINA A. MARKED' }));
  act.seams.readThread = async () => [sentTo('lina@firm.example.com'), msg({ fromAddress: 'lina.private@home.example.com', fromName: 'LINA A. MARKED' })];
  await assert.rejects(asWake(['e-0000d102'], () => act.replyToEvent('e-0000d102', TEXT)), { code: 'do_not_contact' });
  assert.equal(findEvent('e-0000d102').state, 'skipped');
  // A different person who shares one of her names is not her.
  assert.equal(blocked.match('lina.other@org.example.com', 'Lina Othername'), null);
  assert.equal(blocked.match('x@org.example.com', 'Lina'), null);
  assert.equal(sentMail().length, 0);
});

test('every way an address is written on a marked row is read', () => {
  write(
    'people.csv',
    'Name,E-mail,Other,Status\n' +
      'Ann One,"a1@org.example.com; a2@org.example.com",,do not contact\n' +
      'Bob Two,"Bob Two <b2@org.example.com>",,Do-Not-Contact\n' +
      'Cy Three,c3@org.example.com.,,DNC\n' +
      'Di Four,,,"DO NOT CONTACT email:d4@org.example.com, asked on the phone"\n' +
      'Ed Five,E5.Name.Example+news@GoogleMail.com,,never contact\n' +
      'Fay Six,,backup f6@org.example.com,do not contact\n',
  );
  const blocked = doNotContact();
  for (const a of ['a1@org.example.com', 'a2@org.example.com', 'b2@org.example.com', 'c3@org.example.com', 'd4@org.example.com', 'f6@org.example.com', ' A1@ORG.example.com ', 'e5nameexample@gmail.com', 'E5.NAME.EXAMPLE@gmail.com', 'e5.name.example+other@gmail.com']) assert.ok(blocked.match(a), a);
  assert.equal(blocked.match('z9@org.example.com'), null);
  assert.deepEqual(nameWords('Almustafa, Nabil K. (Examco)'), nameWords('Dr. Nabil Al-Mustafa'));
});

test('a mark that names nobody is reported to the founder once, and is shown as blocking nobody', () => {
  write('linkedin-sent-day1.csv', 'no,person,profile_url,result,time_riyadh,note\n1,Lina,https://www.linkedin.com/in/lina,do_not_contact,2026-12-20 10:00,\n');
  assert.deepEqual(doNotContact().unusable, ['linkedin-sent-day1.csv row 2']);
  act.setAsideDoNotContact();
  act.setAsideDoNotContact();
  const told = notes().filter((n) => n.includes('names nobody Relay can recognise'));
  assert.equal(told.length, 1);
  assert.match(told[0] ?? '', /linkedin-sent-day1\.csv row 2/);
});

// ---- one mark could stop all email ----

test("a mark that mentions the founder's own addresses never blocks the Cc: other mail still goes", async () => {
  write('notes.csv', `person,email,status\nGone Person,gone@org.example.com,"DO NOT CONTACT: he wrote to ${KFUPM} and farah.example@gmail.com to stop"\n`);
  assert.deepEqual(doNotContact().people[0]?.addresses, ['gone@org.example.com']);
  writeMode('live');
  const r = await deliver({ kind: 'new', to: 'tariq@open.example.com', subject: SUBJECT, text: TEXT });
  assert.equal(r.sent, true);
  assert.deepEqual(r.cc, [KFUPM]);
  await assert.rejects(deliver({ kind: 'new', to: 'gone@org.example.com', subject: SUBJECT, text: TEXT }), { code: 'do_not_contact' });
  assert.equal(sentMail().length, 1);
});

// ---- marks missed silently ----

test('the mark is read however it is worded and whatever the table looks like, and nothing else is taken for it', () => {
  write(
    'a.csv',
    'person,email,status\n' +
      'P One,p1@x.example.com,do_not_contact_again\n' +
      'P Two,p2@x.example.com,"emailed; DO NOT CONTACT"\n' +
      'P Three,p3@x.example.com,[DO NOT CONTACT]\n' +
      'P Four,p4@x.example.com,"Don\'t contact"\n' +
      'P Five,p5@x.example.com,DNC\n' +
      'P Six,p6@x.example.com,"DNC - asked to stop"\n' +
      'P Seven,p7@x.example.com,asked not to be contacted\n',
  );
  write('semi.csv', 'person;email;status\nS One;s1@x.example.com;do not contact\nS Two;s2@x.example.com;emailed\n');
  write('dup.csv', 'person,email,note,note\nD One,d1@x.example.com,DO NOT CONTACT,called 20 Dec\n');
  fs.mkdirSync(path.join(STAGE, 'more', 'lists'), { recursive: true });
  write('more/lists/deep.csv', 'person,email,status\nDeep One,deep1@x.example.com,do not contact\n');
  write('state.md', '# Standing facts\n- DO NOT CONTACT Mona Noted (Org, mona@x.example.com, row 9): nothing (Farah).\n- [x] 20 Dec: wrote to asked@x.example.com, who said do not contact before January.\n- Do NOT send the queue from Gmail to free5@x.example.com.\n');
  // None of these is a mark: a company called DNC, an address at dnc.example.com, a bounce note, and a message's own text.
  write(
    'free.csv',
    'organisation,person,email,note,body\n' +
      'DNC Group,Free One,free1@x.example.com,BOUNCED - do not follow up by email,"We will not contact you again."\n' +
      'Org,Free Two,info@dnc.example.com,emailed,"If you want me to stop, say do not contact me."\n' +
      'Org,Free Three,free3@x.example.com,no contact details yet,\n',
  );
  const blocked = doNotContact();
  for (const a of ['p1@x.example.com', 'p2@x.example.com', 'p3@x.example.com', 'p4@x.example.com', 'p5@x.example.com', 'p6@x.example.com', 'p7@x.example.com', 's1@x.example.com', 'd1@x.example.com', 'deep1@x.example.com', 'mona@x.example.com', 'asked@x.example.com']) assert.ok(blocked.match(a), a);
  for (const a of ['s2@x.example.com', 'free1@x.example.com', 'info@dnc.example.com', 'free3@x.example.com', 'free5@x.example.com']) assert.equal(blocked.match(a), null, a);
  assert.ok(blocked.match('someone@else.example.com', 'Mona Noted'), 'the name written after the words in a notes line is blocked too');
  assert.deepEqual(blocked.unusable, []);
});

test('a table with a broken quote stops every send instead of hiding the rows after it', async () => {
  write('broken.csv', 'person,email,status\n"Open Quote,x@y-com.example.com,emailed\nHidden Marked,hidden@y-com.example.com,do_not_contact\n');
  assert.throws(() => doNotContact(), { code: 'cannot_read' });
  writeMode('live');
  await assert.rejects(deliver({ kind: 'new', to: 'tariq@open.example.com', subject: SUBJECT, text: TEXT }), { code: 'cannot_read' });
  assert.throws(() => planQueue([[1, 3]], loadSentIndex()), { code: 'cannot_read' });
  assert.throws(() => act.setAsideDoNotContact(), { code: 'cannot_read' });
  assert.equal(sentMail().length, 0);
  // A quote that closes in a later row, in front of more text, is caught too; a quote inside a cell is plain text.
  assert.throws(() => parseTableStrict('a,b\n"Open,1\nNext,"q",z\n', 't.csv'), { code: 'cannot_read' });
  assert.deepEqual(parseTableStrict('a,b\n1,she said "any day"\n"x ""y""\nz" ,2\n', 't.csv'), [
    ['a', 'b'],
    ['1', 'she said "any day"'],
    ['x "y"\nz', '2'],
  ]);
});

// ---- the wrong person was named, and an ordinary sender's reply was dropped ----

test('a blocked person in Cc: the answer waits for the founder as a draft that leaves them out, and the note names them', async () => {
  write('email-sent-day1.csv', `${SENT_HEAD}1,Karim Blocked,Org,karim@org.example.com,do_not_contact,2026-12-20 10:00,\n2,Sami Fine,Org,sami@org.example.com,emailed,2026-12-20 10:01,\n`);
  writeMode('live');
  addEvent(ev('e-0000d501'));
  act.seams.readThread = async () => [sentTo('sami@org.example.com'), msg({ cc: ['karim@org.example.com', 'third@org.example.com'] })];
  const r = await asWake(['e-0000d501'], () => act.replyToEvent('e-0000d501', TEXT));
  assert.equal(r.sent, false);
  assert.equal(r.drafted, true);
  assert.equal(r.to, 'sami@org.example.com');
  assert.deepEqual(r.cc, ['third@org.example.com', KFUPM]);
  assert.match(r.held ?? '', /^Karim Blocked \(karim@org\.example\.com\) is on that thread and is marked "do not contact"/);
  assert.equal(findEvent('e-0000d501').state, 'drafted');
  assert.equal(sentMail().length, 0);
  const head = fs.readFileSync(r.draftFile as string, 'utf8').split('\n\n')[0] ?? '';
  assert.ok(!head.includes('karim@org.example.com'), head);
  assert.ok(notes().some((n) => n.startsWith('A reply to sami@org.example.com was written but not sent, because Karim Blocked (karim@org.example.com) is on that thread')), notes().join('\n'));

  // The blocked person wrote last in a thread recorded for someone else: the answer would go to them, so none is written.
  addEvent(ev('e-0000d502'));
  act.seams.readThread = async () => [sentTo('sami@org.example.com'), msg({}), msg({ uid: 2, fromAddress: 'karim@org.example.com', fromName: 'Karim Blocked', date: '2026-12-21T09:00:00.000Z', messageId: '<in-2@org.example.com>' })];
  await assert.rejects(asWake(['e-0000d502'], () => act.replyToEvent('e-0000d502', TEXT)), { code: 'do_not_contact' });
  assert.equal(findEvent('e-0000d502').state, 'skipped');
  assert.ok(notes().some((n) => n.startsWith('Karim Blocked (karim@org.example.com) is marked "do not contact" in your files, and a reply would have gone to them')), notes().join('\n'));
  assert.equal(sentMail().length, 0);
  assert.equal(drafts().length, 1);
});

// ---- KFUPM drafts ignored the other recipients ----

test('a KFUPM message with a blocked person among the others: the draft is for the sender only and says so', async () => {
  write('email-sent-day1.csv', `${SENT_HEAD}1,Karim Blocked,Org,karim@org.example.com,do_not_contact,2026-12-20 10:00,\n`);
  const now = new Date().toISOString();
  const snap = { convId: 'conv', savedAt: now, subject: SUBJECT, receivedAt: now, text: 'Happy to talk next week.', full: true };
  addEvent(ev('e-0000d601', { channel: 'kfupm' }));
  saveSnapshot({ ...snap, event: 'e-0000d601', from: 'sami@org.example.com', name: 'Sami Fine', to: 'Farah Example', cc: 'Blocked, Karim; Someone Else' });
  const r = await asWake(['e-0000d601'], () => act.replyToEvent('e-0000d601', TEXT));
  assert.equal(r.sent, false);
  const draft = fs.readFileSync(r.draftFile as string, 'utf8');
  assert.match(draft, /Do NOT use Reply all: Karim Blocked \(karim@org\.example\.com\) is on their message and is marked "do not contact"\./);
  assert.match(draft, /with Reply, to the sender only/);
  assert.ok(!draft.includes('Reply all keeps them'));
  assert.match(r.held ?? '', /answer the sender only, never with Reply all/);
  assert.ok(notes().some((n) => n.includes('(KFUPM mailbox) was written but not sent, because Karim Blocked (karim@org.example.com) is on their message')), notes().join('\n'));

  // Shown with the address instead of the name: the same.
  addEvent(ev('e-0000d602', { channel: 'kfupm' }));
  saveSnapshot({ ...snap, event: 'e-0000d602', from: 'sami@org.example.com', name: 'Sami Fine', to: 'Farah Example; k <Karim@Org.example.com>', cc: '' });
  const r2 = await asWake(['e-0000d602'], () => act.replyToEvent('e-0000d602', TEXT));
  assert.match(r2.held ?? '', /Karim Blocked/);

  // From the blocked person, at an address no file holds: nothing is written at all.
  const before = drafts().length;
  addEvent(ev('e-0000d603', { channel: 'kfupm', from: 'karim@home.example.com', name: 'Karim Blocked' }));
  saveSnapshot({ ...snap, event: 'e-0000d603', from: 'karim@home.example.com', name: 'Karim Blocked', to: 'Farah Example', cc: '' });
  await assert.rejects(asWake(['e-0000d603'], () => act.replyToEvent('e-0000d603', TEXT)), { code: 'do_not_contact' });
  assert.equal(findEvent('e-0000d603').state, 'skipped');
  assert.equal(drafts().length, before);
});

// ---- side effects on ordinary mail ----

test('a blocked row is left out of a queue run without counting as a problem or stopping it', async () => {
  write('email-sent-day1.csv', `${SENT_HEAD}1,Lina Marked,Firm,lina@firm.example.com,do_not_contact,2026-11-10 10:00,\n`);
  let rows = queueRow(1, 'Lina Marked', 'lina@firm.example.com');
  for (let i = 2; i <= 9; i++) rows += queueRow(i, `Person Number${String.fromCharCode(64 + i)}`, `p${i}@open.example.com`);
  write('queue/send-queue.csv', QUEUE_HEAD + rows);
  // Watch mode: eight drafts, and the run goes to its end.
  const watch = await sendQueue({ ranges: [[1, 9]], max: 20 });
  assert.equal(watch.drafted, 8);
  assert.deepEqual(watch.problems, []);
  assert.deepEqual(watch.doNotContact, [1]);
  assert.equal(watch.stopped, null);
  // Live: eight emails, none to her, and her row gets no line in the project's log.
  writeMode('live');
  const live = await sendQueue({ ranges: [[1, 9]], max: 20 });
  assert.equal(live.sent, 8);
  assert.deepEqual(live.problems, []);
  assert.deepEqual(live.doNotContact, [1]);
  assert.equal(live.ok, true);
  assert.ok(!sentMail().some((m) => JSON.stringify(m).includes('lina@firm.example.com')));
  assert.ok(!fs.readFileSync(path.join(STAGE, 'queue', 'sent-log.csv'), 'utf8').includes('lina@firm.example.com'));
});

test('marks that cannot be read in the middle of a wake: nothing goes out, and the event is set aside for the founder, never closed as handled', async () => {
  writeMode('live');
  addEvent(ev('e-0000d701'));
  addEvent(ev('e-0000d702', { from: 'tariq@open.example.com', name: 'Tariq Open' }));
  act.seams.readThread = async () => [sentTo('sami@org.example.com'), msg({})];
  write('broken.csv', 'person,email,status\n"Open Quote,x@y-com.example.com,emailed\n');
  await asWake(['e-0000d701', 'e-0000d702'], async () => {
    await assert.rejects(act.replyToEvent('e-0000d701', TEXT), { code: 'cannot_read' });
    assert.equal(act.eventDone('e-0000d701', 'answered').state, 'skipped');
    // The same when only the calendar was tried.
    await assert.rejects(act.calendarBook('e-0000d702', '2026-12-28 16:00'), { code: 'cannot_read' });
    assert.equal(act.eventDone('e-0000d702', 'booked').state, 'skipped');
  });
  assert.equal(sentMail().length, 0);
  assert.deepEqual(drafts(), []);
  assert.equal(notes().filter((n) => /refused and not sent \(broken\.csv has a broken quote/.test(n)).length, 2, notes().join('\n'));
});

// ---- More cases ----

const H = 'person,organisation,email,result,note\n';

test('a blocked person copied in at an address the files do not list is recognised by the name shown on the message', async () => {
  write('email-sent-day1.csv', `${SENT_HEAD}1,Karim Blocked,Org,karim@org.example.com,do_not_contact,2026-12-20 10:00,\n2,Sami Fine,Org,sami@org.example.com,emailed,2026-12-20 10:01,\n`);
  writeMode('live');
  addEvent(ev('e-0000e101'));
  const shown = shownNames({ cc: [{ address: 'karim@home.example.com', name: 'Karim Blocked' }, { address: 'third@org.example.com', name: 'Third Person' }] });
  act.seams.readThread = async () => [sentTo('sami@org.example.com'), msg({ cc: ['karim@home.example.com', 'third@org.example.com'], names: shown })];
  const r = await asWake(['e-0000e101'], () => act.replyToEvent('e-0000e101', TEXT));
  assert.equal(r.sent, false);
  assert.equal(r.drafted, true);
  assert.deepEqual(r.cc, ['third@org.example.com', KFUPM]);
  assert.match(r.held ?? '', /^Karim Blocked \(karim@org\.example\.com\) is on that thread and is marked "do not contact"/);
  assert.equal(sentMail().length, 0);
  assert.ok(!(fs.readFileSync(r.draftFile as string, 'utf8').split('\n\n')[0] ?? '').includes('karim@home.example.com'));

  // Named only on an older message of the thread, in To: still left out of the answer.
  addEvent(ev('e-0000e102'));
  act.seams.readThread = async () => [sentTo('sami@org.example.com'), msg({ uid: 1, to: ['farah.example@gmail.com', 'k.b@other-net.example.com'], names: { 'k.b@other-net.example.com': ['Blocked, Karim (Org)'] }, date: '2026-12-20T09:00:00.000Z', messageId: '<in-0@org.example.com>' }), msg({ uid: 2, cc: ['k.b@other-net.example.com'] })];
  const r2 = await asWake(['e-0000e102'], () => act.replyToEvent('e-0000e102', TEXT));
  assert.equal(r2.sent, false);
  assert.deepEqual(r2.cc, [KFUPM]);

  // The blocked person writes last from the unlisted address: the answer would go to them, so none is written.
  addEvent(ev('e-0000e103'));
  act.seams.readThread = async () => [sentTo('sami@org.example.com'), msg({}), msg({ uid: 2, fromAddress: 'karim@home.example.com', fromName: 'Blocked, Karim', date: '2026-12-21T09:00:00.000Z', messageId: '<in-2@org.example.com>' })];
  await assert.rejects(asWake(['e-0000e103'], () => act.replyToEvent('e-0000e103', TEXT)), { code: 'do_not_contact' });
  assert.equal(findEvent('e-0000e103').state, 'skipped');
  assert.equal(sentMail().length, 0);
  assert.equal(drafts().length, 2);
});

test('two marked people who share one address are both blocked by name, and so is one whose note cites another address', async () => {
  write('a.csv', `${H}Omar Haddad,Lab,info@lab.example.com,do_not_contact,\nLina Saleh,Lab,info@lab.example.com,do_not_contact,\nNadia Karim,Lab,,do_not_contact,"colleague of omar.h@lab.example.com"\n`);
  const blocked = doNotContact();
  assert.deepEqual(blocked.people.map((p) => p.name).sort(), ['Lina Saleh', 'Nadia Karim', 'Omar Haddad']);
  for (const name of ['Omar Haddad', 'Lina Saleh', 'Nadia Karim']) assert.ok(blocked.match('other@elsewhere.example.com', name), name);
  assert.deepEqual(blocked.unusable, []);
  writeMode('live');
  write('queue/send-queue.csv', QUEUE_HEAD + queueRow(1, 'Omar Haddad', 'omar@lab.example.com') + queueRow(2, 'Lina Saleh', 'lina@lab.example.com') + queueRow(3, 'Nadia Karim', 'nadia@lab.example.com') + queueRow(4, 'Tariq Open', 'tariq@open.example.com'));
  const r = await sendQueue({ ranges: [[1, 4]], max: 10, gap: [0, 0] });
  assert.deepEqual(r.doNotContact, [1, 2, 3]);
  assert.deepEqual(sentMail().map((m) => m.to), ['tariq@open.example.com']);
});

test('the same name spelled another usual way is the same person, and a different person stays free', () => {
  write('a.csv', `${H}"Abdulrahman Al-Shehri",O,x1@one.example.com,do_not_contact,\n"Nabil Al-Mustafa",O,x2@one.example.com,do_not_contact,\n"Mohammed Saleh",O,x3@one.example.com,do_not_contact,\n"Sean O'Brien",O,x4@one.example.com,do_not_contact,\n"Abdul Aziz Khan",O,x5@one.example.com,do_not_contact,\n`);
  const blocked = doNotContact();
  for (const name of ['Abdul Rahman Alshehri', 'Abdel-Rahman Shehri', 'Nabil Mustafa', 'Nabel Almustafa', 'Al Mustafa, Nabeel K.', 'Mohamed Saleh', 'Muhammad Salih', 'Sean OBrien', 'Abdulaziz Khan', 'Eng. Abdulaziz Khan, PMP']) {
    assert.ok(blocked.match('work@other.example.com', name), name);
  }
  for (const name of ['Nabil Ali', 'Mohammed', 'Sean Smith', 'Abdullah Khan', 'Saleh Omar', 'Nabil']) assert.equal(blocked.match('work@other.example.com', name), null, name);
  assert.deepEqual(nameWords('Almustafa, Nabil K.'), nameWords('Dr. Nabeel Al-Mustafa'));
});

test('a job title on a marked row blocks that row only, and a name found at many organisations is not used as a name', () => {
  write('a.csv', `${H}Managing Director,One Co,md@one.example.com,do_not_contact,\nSupply Chain,Two Co,,do_not_contact,\n`);
  write('b.csv', 'person,organisation,email,result\nManaging Director,Three Co,md@three.example.com,emailed\nSupply Chain Department,Four Co,sc@four.example.com,emailed\nInvestor Relations,Five Co,ir@five.example.com,emailed\n');
  let blocked = doNotContact();
  assert.ok(blocked.match('md@one.example.com'));
  for (const [a, name] of [['md@three.example.com', 'Managing Director'], ['sc@four.example.com', 'Supply Chain Department'], ['ir@five.example.com', 'Investor Relations']] as const) assert.equal(blocked.match(a, name), null, name);
  assert.deepEqual(blocked.unusable, ['a.csv row 3'], 'the desk with no address names nobody, and that is reported');

  // One marked "Mohammed Ali"; the tables list that name at four more organisations: it may be one man with five
  // addresses or five men. The listed addresses are blocked, the name is not used for others, and the founder can see it.
  write('a.csv', `${H}Mohammed Ali,One Co,m.ali@one.example.com,do_not_contact,\n`);
  write('b.csv', `person,organisation,email,result\n${['two', 'three', 'four', 'five'].map((d) => `Mohammed Ali,${d},mali@${d}.example.com,emailed`).join('\n')}\n`);
  blocked = doNotContact();
  assert.ok(blocked.match('m.ali@one.example.com'));
  assert.ok(blocked.match('mali@two.example.com', 'Mohammed Ali'));
  assert.equal(blocked.match('new@else.example.com', 'Mohammed Ali'), null);
  assert.deepEqual(blocked.people.map((p) => [p.name, p.nameUsed, p.addresses.length]), [['Mohammed Ali', false, 5]]);
  assert.match(blocked.notices.join(' '), /"Mohammed Ali" is on rows of 5 organisations/);
  // At more than twelve it is surely not one person: the marked row's own address only.
  write('b.csv', `person,organisation,email,result\n${'abcdefghijklm'.split('').map((d) => `Mohammed Ali,${d},mali@${d}-co.example.com,emailed`).join('\n')}\n`);
  blocked = doNotContact();
  assert.ok(blocked.match('m.ali@one.example.com'));
  assert.equal(blocked.match('mali@a-co.example.com', 'Mohammed Ali'), null);
  assert.match(blocked.notices.join(' '), /too many for one person/);
  // The same name at one other organisation is taken for the same person.
  write('b.csv', 'person,organisation,email,result\nMohammed Ali,Two,mali@two.example.com,emailed\n');
  blocked = doNotContact();
  assert.ok(blocked.match('mali@two.example.com'));
  assert.ok(blocked.match('new@else.example.com', 'Mohamed Ali'));
  assert.equal(blocked.people[0]?.nameUsed, true);
});

test("the witness's address on a marked row never blocks the witness", () => {
  write('bookings.csv', 'person,organisation,official_email,notes\nGone Person,O,gone@org.example.com,"No recording: witness witness@example.org was added. Asked to stop: DO NOT CONTACT"\n');
  const blocked = doNotContact();
  assert.ok(blocked.match('gone@org.example.com'));
  assert.equal(blocked.match('witness@example.org'), null);
  assert.deepEqual(blocked.people.flatMap((p) => p.addresses), ['gone@org.example.com']);
});

test('marks that cannot be read while replies wait: the founder gets one note, not only a log line, and the status says so', async () => {
  addEvent(ev('e-0000e501'));
  write('broken.csv', 'a,b\n"x"y,1\n');
  const first = await runWake();
  assert.equal(first.ran, false);
  assert.match(first.skipped ?? '', /^held: broken\.csv has a broken quote/);
  await runWake();
  await runWake();
  const told = notes().filter((n) => n.startsWith('Relay cannot check your "do not contact" marks'));
  assert.equal(told.length, 1, notes().join('\n'));
  assert.match(told[0] ?? '', /broken\.csv has a broken quote near line 2/);
  assert.match(act.status().doNotContact, /^NOT READABLE, so every send is refused: broken\.csv/);
  assert.equal(findEvent('e-0000e501').state, 'new', 'the reply keeps waiting');
  // Another fault is told too; the same one is not repeated.
  fs.rmSync(path.join(STAGE, 'broken.csv'));
  write('other.csv', 'a,b\n"open,1\n');
  await runWake();
  await runWake();
  assert.equal(notes().filter((n) => n.startsWith('Relay cannot check your "do not contact" marks')).length, 2, notes().join('\n'));
  fs.rmSync(path.join(STAGE, 'other.csv'));
  assert.equal(act.status().doNotContact, '0 people blocked');
});

test('a wake that closes an event already set aside for the founder leaves it set aside', async () => {
  write('email-sent-day1.csv', `${SENT_HEAD}1,Karim Blocked,Org,karim@org.example.com,do_not_contact,2026-12-20 10:00,\n`);
  writeMode('live');
  addEvent(ev('e-0000e801'));
  act.seams.readThread = async () => [sentTo('sami@org.example.com'), msg({ fromAddress: 'karim@org.example.com', fromName: 'Karim Blocked' })];
  await asWake(['e-0000e801'], async () => {
    await assert.rejects(act.replyToEvent('e-0000e801', TEXT), { code: 'do_not_contact' });
    assert.equal(act.eventDone('e-0000e801', 'answered him').state, 'skipped');
  });
  assert.equal(findEvent('e-0000e801').state, 'skipped');
  assert.match(findEvent('e-0000e801').note ?? '', /marked do not contact/);
  // The founder's own session can still close it once it is dealt with.
  assert.equal(act.eventDone('e-0000e801', 'Farah dealt with it').state, 'handled');
});

test('notes files: a heading or a bare line of the words opens a list, every name on a line counts, and a line that names nobody is reported', () => {
  write('prospects.csv', 'person,organisation,email,status\nHana Listed,Examco Corporation,hana@examco.example.com,emailed\n');
  write(
    'state.md',
    `${[
      '# Standing facts',
      '- Do not contact Nabil Almustafa, Omar Haddad and Dr. Lina M. Saleh.',
      '- Tariq Open: DO NOT CONTACT',
      '- 12 Nov 2026: do not contact Mona Dated',
      '- Called twice; do not contact Nadia Clause (nadia@x.example.com)',
      '- "Do not contact" Quoted Person',
      '- [x] 20 Dec: wrote to asked@x.example.com, who said do not contact before January.',
      '- Do not contact Examco Corporation',
      '',
      '## Do not contact',
      'These people asked us to stop.',
      '- Under Heading',
      '- sami.list@x.example.com',
      '- someone from the lab',
      '',
      '## Other',
      '- Free Person',
      'Do not contact:',
      '- Bare List',
      '* Second Item (second@x.example.com)',
      'A sentence ends the list.',
      '- Not Blocked',
      'Never contact:',
    ].join('\n')}\n`,
  );
  const blocked = doNotContact();
  for (const name of ['Nabil Almustafa', 'Omar Haddad', 'Lina Saleh', 'Tariq Open', 'Mona Dated', 'Nadia Clause', 'Quoted Person', 'Under Heading', 'Bare List', 'Second Item']) {
    assert.ok(blocked.match('someone@else.example.com', name), name);
  }
  for (const a of ['nadia@x.example.com', 'sami.list@x.example.com', 'second@x.example.com', 'tariq@open.example.com', 'asked@x.example.com']) assert.ok(blocked.match(a), a);
  for (const [a, name] of [['free@org3.example.com', 'Free Person'], ['x@y-com.example.com', 'Not Blocked'], ['hana@examco.example.com', 'Hana Listed']] as const) assert.equal(blocked.match(a, name), null, `${a} ${name}`);
  assert.deepEqual(blocked.unusable, [
    'state.md line 8 ("Examco Corporation" is an organisation in your tables: Relay blocks people, so mark each person\'s row)',
    'state.md line 14',
    'state.md line 23 (no person is listed under it)',
  ]);
});

test('a description is not a mark, a lifted mark no longer blocks, and a request not to be contacted does', () => {
  const free = ['could not be contacted on LinkedIn', "said they don't contact restaurants directly", 'we do not contact suppliers ourselves', 'cannot be contacted', 'has not been contacted yet', 'ok to write again (no longer do not contact)', 'contact not found; do contact later'];
  const stop = ['asked us not to contact him again', 'does not want to be contacted', "doesn't wish to be contacted", 'not to be contacted before Sunday', 'Farah said do not contact him', 'He left; never contact', 'must not be contacted'];
  write('a.csv', `person,email,note\n${free.map((n, i) => `Free ${'abcdefgh'[i]}x Person,f${i}@x.example.com,"${n}"`).join('\n')}\n${stop.map((n, i) => `Stop ${'abcdefgh'[i]}x Person,s${i}@x.example.com,"${n}"`).join('\n')}\n`);
  const blocked = doNotContact();
  free.forEach((n, i) => assert.equal(blocked.match(`f${i}@x.example.com`), null, n));
  stop.forEach((n, i) => assert.ok(blocked.match(`s${i}@x.example.com`), n));
});

test('a column called do_not_contact, first and last name columns, headers with spaces, and a linked table are all read', () => {
  write('col.csv', 'Full Name,E-mail,Do Not Contact\nCol Yes,c1@x.example.com,yes\nCol No,c2@x.example.com,no\nCol Empty,c3@x.example.com,\nCol Dated,c4@x.example.com,Farah 12 Nov\n');
  write('fl.csv', 'First Name,Last Name,Status\nOmar,Haddad,do not contact\n');
  fs.writeFileSync(path.join(ROOT, 'outside.csv'), 'person,email,status\nLink One,link1@x.example.com,do_not_contact\n');
  fs.symlinkSync(path.join(ROOT, 'outside.csv'), path.join(STAGE, 'linked.csv'));
  const blocked = doNotContact();
  for (const a of ['c1@x.example.com', 'c4@x.example.com', 'link1@x.example.com']) assert.ok(blocked.match(a), a);
  for (const a of ['c2@x.example.com', 'c3@x.example.com']) assert.equal(blocked.match(a), null, a);
  assert.ok(blocked.match('any@where.example.com', 'Haddad, Omar'));
  assert.ok(blocked.match('any@where.example.com', 'Col Yes'), 'the name under a "Full Name" header is read');
  assert.deepEqual(blocked.unusable, []);
  // A link to a table that is not there cannot be read: that stops the send, like any unreadable table.
  fs.symlinkSync(path.join(ROOT, 'no-such.csv'), path.join(STAGE, 'gone.csv'));
  assert.throws(() => doNotContact(), { code: 'cannot_read' });
});

test('a mark that names nobody is shown to whoever plans a queue run', () => {
  write('a.csv', `${H}Lina,O,,do_not_contact,\n`);
  const plan = act.queuePlan('1-3');
  assert.match(plan.warning ?? '', /^1 "do not contact" mark names nobody Relay can recognise, so it blocks nobody yet: a\.csv row 2\./);
  assert.equal(act.status().doNotContact, '0 people blocked; 1 mark names nobody and blocks nobody yet (relay blocked)');
  write('a.csv', `${H}Lina Marked,O,,do_not_contact,\n`);
  assert.equal(act.queuePlan('1-3').warning, undefined);
});

// ---- More cases ----

/** Blocks nobody but Nabil Almustafa, whose own address the tables do not hold. */
const nabilBy = (line: string): boolean => {
  write('state.md', `${line}\n`);
  return doNotContact().match('new@else.example.com', 'Nabil Almustafa') !== null;
};

test('a notes line blocks the person however the words, the date and the name are set apart', () => {
  write('prospects.csv', 'person,organisation,email,status\nSara Lee,Examco Corporation,sara@examco.example.com,emailed\n');
  for (const line of [
    'Do not contact: Nabil Almustafa',
    '- **Do not contact:** Nabil Almustafa',
    'Do not contact — Nabil Almustafa!',
    'DO NOT CONTACT (Farah 12 Nov 2026): Nabil Almustafa',
    '2026-11-12 DNC Nabil Almustafa',
    '12 Nov: DNC Nabil Almustafa',
    '-DNC Nabil Almustafa',
    'Nabil Almustafa: DNC',
    'Nabil Almustafa is marked do not contact',
    'Examco Corporation: do not contact Nabil Almustafa',
    'Asked that we do not contact Nabil Almustafa',
    'do not contact nabil almustafa',
    '- Do not contact [Nabil Almustafa](https://example.com/n)',
    '| Nabil Almustafa | Examco | do not contact |',
    '## Do not contact: Nabil Almustafa',
    '## ⛔ Do not contact\n- Nabil Almustafa',
    '## People marked do not contact\n- Nabil Almustafa',
    '## Do not contact\n- Omar Haddad\n### Examco\n- Nabil Almustafa',
    '## Do not contact\n- Omar Haddad\n\n| Name | Company |\n|---|---|\n| Nabil Almustafa | Examco |',
    '## Do not contact\n- Omar Haddad\nNabil Almustafa (Examco) asked us to stop',
    'Do not contact:\nNabil Almustafa',
  ]) {
    assert.equal(nabilBy(line), true, line);
    assert.deepEqual(doNotContact().unusable, [], line);
  }
  // Blocked, and told that a whole organisation cannot be: only when the line names no person.
  assert.equal(nabilBy('Do not contact Nabil Almustafa, Examco Corporation'), true);
  assert.deepEqual(doNotContact().unusable, []);
  nabilBy('Do not contact Examco Corporation');
  assert.match(doNotContact().unusable.join(), /"Examco Corporation" is an organisation/);
});

test('a notes line that blocks nobody is never passed over in silence, and a list ends where its section ends', () => {
  nabilBy('Do not contact him again');
  assert.deepEqual(doNotContact().unusable, ['state.md line 1']);
  // A rule for everybody is no alarm, and it is shown.
  nabilBy('Do not contact anyone on Fridays');
  assert.deepEqual(doNotContact().unusable, []);
  assert.match(doNotContact().notices.join(), /state\.md line 1: read as a rule for everybody/);
  for (const end of ['## Calls', '---', '**Calls this week**']) {
    nabilBy(`## Do not contact\n- Nabil Almustafa\n${end}\nLina Saleh, Thursday\n- Omar Free`);
    const blocked = doNotContact();
    assert.ok(blocked.match('', 'Nabil Almustafa'), end);
    assert.equal(blocked.match('', 'Lina Saleh'), null, end);
    assert.equal(blocked.match('', 'Omar Free'), null, end);
  }
  nabilBy('## Do not contact\n- Nabil Almustafa\nThese people asked us to stop.');
  assert.match(doNotContact().notices.join(), /line 3: passed over/);
});

test('a request is a mark whoever words it, and only a habit or a lifted mark is not', () => {
  const stop = ['asked that we do not contact him again', "requested we don't contact her", 'removed - do not contact', 'Removed (do not contact)', 'His reply was "do not contact me again"', 'his answer was do not contact me', 'asked to not be contacted', 'was do_not_contact until 3 Dec', 'may not be contacted', 'asked us to not contact him', 'do not re-contact', 'Do‑not‑contact', 'We do not contact him any more (Farah)', "shouldn't be contacted"];
  const free = ["they don't contact restaurants directly", "said they don't contact restaurants directly", 'we do not contact suppliers ourselves', 'could not be contacted', 'no longer do not contact'];
  write('a.csv', `person,email,note\n${stop.map((n, i) => `Stop ${'abcdefghijklm'[i]}x,s${i}@x.example.com,"${n.replaceAll('"', '""')}"`).join('\n')}\n${free.map((n, i) => `Free ${'abcdefghijklm'[i]}x,f${i}@x.example.com,"${n}"`).join('\n')}\n`);
  let blocked = doNotContact();
  stop.forEach((n, i) => assert.ok(blocked.match(`s${i}@x.example.com`), n));
  free.forEach((n, i) => assert.equal(blocked.match(`f${i}@x.example.com`), null, n));
  const lifted = ['No.', 'lifted', 'ok to contact', '', 'false', '-'];
  write('a.csv', `person,email,do_not_contact\n${lifted.map((v, i) => `Free ${'abcdef'[i]}x,f${i}@x.example.com,${v}`).join('\n')}\nStop Gx,g@x.example.com,yes\n`);
  blocked = doNotContact();
  assert.deepEqual(blocked.people.map((p) => p.addresses), [['g@x.example.com']]);
});

test("a marked person's own name always matches itself, in either script, and a different first name does not", () => {
  const same: [string, string][] = [
    ['Ali Al-Ali', 'Ali Al-Ali'],
    ['Nasser Al-Nasser', 'Al-Nasser, Nasser'],
    ['Abdul Karim', 'Abdul Karim'],
    ['John Carey', 'John Carey'],
    ['Robert Plant', 'Plant, Robert'],
    ['Wei Yin', 'Wei Yin'],
    ['Zia ul Haq', 'Zia Haq'],
    ['Fahd Khan', 'Fahed Khan'],
    ['Nabil Almustafa', 'Nabil Mustafa'],
    ['Nabil Almustafa', 'نبيل المصطفى'],
    ['Mohammed Al-Qahtani', 'محمد القحطاني'],
    ['Abdulrahman Al-Shehri', 'عبد الرحمن الشهري'],
    ['خالد الشمري', 'Khalid Alshammari'],
  ];
  const other: [string, string][] = [
    ['Allen Wang', 'Lin Wang'],
    ['Allen Wang', 'Ellen Wang'],
    ['Nasser Al-Nasser', 'Nasser Ahmed'],
    ['Abdul Rahman', 'Abdulrahman Khan'],
    ['Robert Plant', 'Robert Smith'],
    ['Nabil Almustafa', 'نبيل القحطاني'],
    ['Nabil Almustafa', 'محمد المصطفى'],
    ['Hassan Ali', 'Hussein Ali'],
  ];
  for (const [marked, shown] of same) {
    write('a.csv', `${H}"${marked}",Org,x@one.example.com,do_not_contact,\n`);
    assert.ok(doNotContact().match('y@two.example.com', shown), `${marked} = ${shown}`);
  }
  for (const [marked, shown] of other) {
    write('a.csv', `${H}"${marked}",Org,x@one.example.com,do_not_contact,\n`);
    assert.equal(doNotContact().match('y@two.example.com', shown), null, `${marked} is not ${shown}`);
  }
});

test('a person listed at four organisations is blocked at every one of them, and whoever plans a queue run is told', () => {
  write('a.csv', `${H}Hamad Karim,One,hamad@one.example.com,do_not_contact,\n`);
  write('b.csv', `person,organisation,email,result\n${['two', 'three', 'four'].map((d) => `Hamad Karim,${d},hamad@${d}.example.com,emailed`).join('\n')}\n`);
  write('queue/send-queue.csv', QUEUE_HEAD + queueRow(1, 'Hamad Karim', 'hamad@three.example.com'));
  const plan = act.queuePlan('1');
  assert.equal(plan.toSend, 0);
  assert.equal(plan.doNotContact, 1);
  assert.match(String(plan.doNotContactNotices), /"Hamad Karim" is on rows of 4 organisations/);
  // Addresses that are only cited in the mark's own row do not count as organisations of that person.
  write('b.csv', 'person,organisation,email,result\nHamad Karim,Two,hamad@two.example.com,emailed\n');
  write('a.csv', `${H}Hamad Karim,One,hamad@one.example.com,do_not_contact,"see x@five.example.com, y@six.example.com and z@seven.example.com"\n`);
  assert.equal(doNotContact().people[0]?.nameUsed, true);
  assert.ok(doNotContact().match('hamad@two.example.com'));
});

test('the founder and the witness are never blocked, and a mark on them is reported', () => {
  write('a.csv', `${H}Walid Witness,Example Hub,witness@example.org,do_not_contact,\nFarah Example,KFUPM,farah.example@gmail.com,do_not_contact,\n`);
  const blocked = doNotContact();
  assert.deepEqual(blocked.people, []);
  assert.equal(blocked.match('witness@example.org', 'Walid Witness'), null);
  assert.deepEqual(blocked.unusable, ['a.csv row 2 (it names you or your recording witness, whom Relay never blocks)', 'a.csv row 3 (it names you or your recording witness, whom Relay never blocks)']);
});

test('every name an address is shown under is used: two names, Reply-To, and Gmail dots', () => {
  const names = shownNames(
    { from: [{ address: 'x@org.example.com', name: 'Office of Procurement' }], to: [{ address: 'n.mustafa.example@gmail.com', name: 'N. A.' }], cc: [{ address: 'nmustafaexample@gmail.com', name: 'Almustafa, Nabil' }, { name: 'undisclosed' }], replyTo: [{ address: 'reply@org.example.com', name: 'Nabil Almustafa' }] },
    { address: 'X@org.example.com', name: 'Procurement' },
  );
  assert.deepEqual(names, { 'x@org.example.com': ['Procurement', 'Office of Procurement'], 'nmustafaexample@gmail.com': ['N. A.', 'Almustafa, Nabil'], 'reply@org.example.com': ['Nabil Almustafa'] });
  const messages = [msg({ names }), msg({ uid: 2, fromAddress: 'nm.ustafaexample@gmail.com', fromName: 'NA' })];
  assert.deepEqual(namesOf(messages, 'n.m.ustafaexample@googlemail.com'), ['NA', 'N. A.', 'Almustafa, Nabil']);
  assert.deepEqual(namesOf(messages, 'nobody@org.example.com'), []);
});

test('two faults that take turns give one note each, and a repaired file that breaks again later is a new note', () => {
  const told = path.join(HOME_DIR, 'do-not-contact-unreadable.json');
  const run = (text: string) => {
    write('a.csv', text);
    try {
      act.setAsideDoNotContact();
    } catch {
      // The wake waits.
    }
  };
  const broken = ['person,email\n"x"y,1\n', 'person,email\nfine,1\nfine,2\n"x"y,3\n'];
  for (let i = 0; i < 6; i++) run(broken[i % 2] as string);
  assert.equal(notes().length, 2);
  run(H); // repaired
  run(broken[0] as string); // half a minute later the file is caught half-written again: not worth a second note
  assert.equal(notes().length, 2);
  run(H);
  const ago = JSON.parse(fs.readFileSync(told, 'utf8')) as Record<string, { at: number }>;
  for (const t of Object.values(ago)) t.at -= 40 * 60_000;
  fs.writeFileSync(told, JSON.stringify(ago));
  run(broken[0] as string);
  assert.equal(notes().length, 3);
});

test('the wordings: who is a mark, who is not', () => {
  const stop = [
    'result was do_not_contact last time; leave him out', 'emailed 20 Dec; DNC', 'asked to stop - DNC', 'called, angry DNC.', 'we do not contact the professor any more', 'we never contact nabil again',
    'no further contact', 'no more contact please', 'no longer contact him', 'do not follow up with him', "don't email him", 'طلب عدم الاتصال', 'لا تتصل به', 'they must never contact employees again', 'asked that they do not contact staff again', 'not relevant\nDo not contact',
  ];
  const free = ['never contacted', 'never contacted before; good lead', 'we have never contacted him', 'BOUNCED (address rejected) - do not follow up by email', 'there was no further contact after the call', "said they don't contact restaurants directly", 'we do not contact suppliers ourselves', 'works at DNC Group'];
  write('a.csv', `person,email,note\n${stop.map((n, i) => `Stop ${'abcdefghijklmnopqrs'[i]}x,s${i}@x.example.com,"${n}"`).join('\n')}\n${free.map((n, i) => `Free ${'abcdefghijklm'[i]}x,f${i}@x.example.com,"${n}"`).join('\n')}\n`);
  write('col.csv', 'person,email,never_contacted,do_not_contact\nCol One,c1@x.example.com,yes,\nCol Two,c2@x.example.com,,removed\n');
  const blocked = doNotContact();
  stop.forEach((n, i) => assert.ok(blocked.match(`s${i}@x.example.com`), n));
  free.forEach((n, i) => assert.equal(blocked.match(`f${i}@x.example.com`), null, n));
  assert.equal(blocked.match('c1@x.example.com'), null);
  assert.ok(blocked.match('c2@x.example.com'), '"removed" may mean removed from the list of people to write to');
});

test('a name alone before the words is blocked whatever follows them, and so is the name after an organisation', () => {
  const name = 'Nabil Almustafa';
  for (const line of [
    `${name}: do not contact because he complained`, `${name}: do not contact during Ramadan`, `${name}: do not contact owing to a complaint`, `${name.toUpperCase()}: DO NOT CONTACT ANY MORE`, `${name.toUpperCase()} - DO NOT CONTACT UNTIL FURTHER NOTICE`,
    `${name} and Omar Haddad: do not contact`, `Omar Haddad, ${name}: do not contact him`, `## Do not contact\n- Examco Corporation: ${name}`, `## Do not contact\n- 12 Nov: ${name}`, `Do not contact: Examco Corporation - ${name}`, `- ${name} DNC`,
    `Do not contact ${name}'s team`, `## DO NOT CONTACT ANY MORE\n- ${name}`, `## Do not contact\n- Omar Haddad\n\n**Professors**\n- ${name}`,
  ]) {
    for (const table of ['', `${name},Examco Corporation,n@one.example.com,\nSara Lee,Examco Corporation,s@one.example.com,\n`]) {
      write('a.csv', `person,organisation,email,note\n${table}`);
      write('s.md', `${line}\n`);
      const blocked = doNotContact();
      assert.ok(blocked.match('new@address.example.com', name), line);
      if (line.includes('Omar')) assert.ok(blocked.match('new@address.example.com', 'Omar Haddad'), line);
      assert.equal(blocked.match('s@one.example.com', 'Sara Lee'), null, line);
      assert.deepEqual(blocked.unusable, [], line);
    }
  }
  // What was only taken for a name is shown to the founder; a first name alone is an alarm; a rule for everybody is neither.
  write('a.csv', 'person,organisation,email,note\n');
  write('s.md', 'Do not contact lina saleh\n');
  assert.match(doNotContact().notices.join(' '), /"lina saleh" was taken for a name/);
  write('s.md', 'Do not contact nabil\nReminder: do not contact anyone on Fridays\n');
  assert.deepEqual(doNotContact().unusable, ['s.md line 1']);
  assert.match(doNotContact().notices.join(' '), /line 2: read as a rule for everybody/);
});

test('a job title blocks only its own organisation, and another list after the marked one is left alone', () => {
  for (const title of ['Restaurant Manager', 'Clinic Manager', 'Pharmacy Department', 'Hiring Manager', 'Clinic Pharmacist', 'Purchasing Team']) {
    write('a.csv', `person,organisation,email,note\n${title},One,x@one.example.com,do_not_contact\n${title},Two,a@two.example.com,\n`);
    const blocked = doNotContact();
    assert.ok(blocked.match('x@one.example.com', title), title);
    assert.equal(blocked.match('a@two.example.com', title), null, title);
  }
  // With a first name in it, it tells one person within the organisation.
  write('a.csv', 'person,organisation,email,note\n"Sara, Restaurant Manager",One,x@one.example.com,do_not_contact\n"Sara, Restaurant Manager",One,y@one.example.com,\n"Sara, Restaurant Manager",Two,a@two.example.com,\n');
  let sara = doNotContact();
  for (const a of ['x@one.example.com', 'y@one.example.com', 'new@one.example.com']) assert.ok(sara.match(a, 'Sara Restaurant Manager'), a);
  assert.equal(sara.match('a@two.example.com', 'Sara Restaurant Manager'), null);
  write('a.csv', 'person,organisation,email,note\nRestaurant Manager,One,,do_not_contact\n"Sara, Restaurant Manager",One,,do_not_contact\n');
  sara = doNotContact();
  assert.equal(sara.unusable.length, 2);
  assert.match(sara.unusable.join(' '), /row 3 .*is a job or an organisation without an address/);
  write('a.csv', 'person,organisation,email,note\nLina Saleh,Org,l@one.example.com,\nNabil Almustafa,Examco,n@one.example.com,\n');
  for (const next of ['**Booked Calls**\n- Lina Saleh', 'Booked calls:\n- Lina Saleh', '**Already contacted:**\n- Lina Saleh', 'Fine to contact: Lina Saleh']) {
    write('s.md', `## Do not contact\n- Nabil Almustafa\n\n${next}\n`);
    const blocked = doNotContact();
    assert.ok(blocked.match('n@one.example.com'), next);
    assert.equal(blocked.match('l@one.example.com', 'Lina Saleh'), null, next);
    assert.equal(blocked.notices.length, 1, next);
  }
});

test('names in Arabic letters match the same name in Latin letters, not a similar one', () => {
  const pairs: [string, string, boolean][] = [
    ['حسين علي', 'Hussein Ali', true], ['حسين علي', 'Hassan Ali', false], ['أحمد علي', 'Ahmed Ali', true], ['أحمد علي', 'Hamad Ali', false],
    ['سعود الحربي', 'Saud Alharbi', true], ['سعد الحربي', 'Saad Al-Harbi', true], ['يوسف العتيبي', 'Yousef Alotaibi', true], ['نورة القحطاني', 'Noura Al-Qahtani', true], ['عمر حداد', 'Omar Haddad', true], ['وليد خان', 'Waleed Khan', true],
    ['نبيل المصطفى', 'نبيل المصطفي', true], ['فاطمة الزهراني', 'فاطمه الزهراني', true],
    ['نبيل المصطفى', 'Nabil Almustafa, Branch Manager, Examco Jeddah, Saudi Arabia', true],
  ];
  for (const [arabic, latin, same] of pairs) {
    write('a.csv', `person,email,note\n${arabic},m@x.example.com,do not contact\n`);
    assert.equal(doNotContact().match('new@address.example.com', latin) !== null, same, `${arabic} / ${latin}`);
  }
});

test('a very long unbroken cell on a marked row is read at once', () => {
  write('a.csv', `person,email,status,note\nP One,p@x.example.com,do_not_contact,${'a1'.repeat(50_000)}\n`);
  const from = performance.now();
  assert.ok(doNotContact().match('p@x.example.com'));
  assert.ok(performance.now() - from < 1500);
});

test('names that hold a job word, final letters in Arabic, who a line is about, and what is no mark', () => {
  const name = 'Nabil Almustafa';
  for (const person of ['Riyadh Al-Shehri', 'Anna Head', 'Juan Sales', 'Peter Plant']) {
    write('a.csv', `person,email,note\n${person},m@x.example.com,do not contact\n`);
    assert.ok(doNotContact().match('private@home.example.com', person), person);
  }
  for (const [latin, arabic] of [['Mustafa Khan', 'مصطفى خان'], ['Huda Saleh', 'هدى صالح'], ['Mona Alharbi', 'منى الحربي'], ['Musa Alharbi', 'موسى الحربي']] as const) {
    write('a.csv', `person,email,note\n${latin},m@x.example.com,do not contact\n`);
    assert.ok(doNotContact().match('private@home.example.com', arabic), latin);
  }
  // Lina is in a table, Nabil is not. She is free in each of these, he is blocked.
  write('a.csv', 'person,organisation,email,note\nLina Saleh,Org,l@one.example.com,\n');
  for (const line of [
    `${name} from Examco: do not contact as Lina Saleh asked`, `${name} from Examco: DO NOT CONTACT VERY ANGRY`, `Do not contact ${name}. Lina Saleh is the contact now`, `Do not contact ${name} - Lina Saleh handles Examco`, `## Do not contact\n- ${name}. Lina Saleh took over`,
    `## Do not contact\n\nContacted and refused:\n- ${name}`, `## Do not contact\n\n**Replied and asked to stop**\n- ${name}`, `Never contact the Examco team again: ${name}`, `Do not contact before Ramadan: ${name}`, `${name} at Examco asked: do not contact Examco Catering again`,
  ]) {
    write('s.md', `${line}\n`);
    const blocked = doNotContact();
    assert.ok(blocked.match('new@address.example.com', name), line);
    assert.equal(blocked.match('l@one.example.com', 'Lina Saleh'), null, line);
  }
  // A name further on in a line that was not taken for a marked person is shown.
  write('s.md', `Do not contact ${name} - Omar Haddad handles Examco\n`);
  assert.match(doNotContact().notices.join(' '), /"Omar Haddad" stands further on/);
  fs.rmSync(path.join(STAGE, 's.md'));
  const stop = ['his answer was no further contact please', 'decision is no more contact', 'we do not contact the boss', 'we never contact idris', 'do not follow up', 'do not email'];
  const free = ['no further contact details found', 'no more contact info on the site', 'no further contact since 20 Dec', 'he is no longer contact person', 'supplies CNC, DNC machines'];
  write('a.csv', `person,email,note\n${stop.map((n, i) => `Stop ${'abcdefgh'[i]}x,s${i}@x.example.com,"${n}"`).join('\n')}\n${free.map((n, i) => `Free ${'abcdefgh'[i]}x,f${i}@x.example.com,"${n}"`).join('\n')}\n`);
  const blocked = doNotContact();
  stop.forEach((n, i) => assert.ok(blocked.match(`s${i}@x.example.com`), n));
  free.forEach((n, i) => assert.equal(blocked.match(`f${i}@x.example.com`), null, n));
});

test('short forms with a reason, what people ask for themselves, and notes that only look like marks', () => {
  const stop = [
    'emailed 20 Dec; DNC per Farah', 'called; DNC 12 Nov', 'no further contact with him', 'no further contact at his request', 'no further contact as he asked', 'no further contact until he replies', 'no follow-up at all', 'do not email again',
    'do not follow up with him', 'do not follow up. He is angry', 'opted out', 'opted out of all emails', 'unsubscribed', 'asked to be removed from the list', 'wrote: remove me from your list',
  ];
  const free = [
    'do not follow up, call booked for Thursday', 'do not follow up: he already replied', 'do not email: bounced', 'do not follow up until January', 'do not follow up by email; bounced', 'no further contact with them since the call', 'no further contact with him since 20 Dec',
    'opted out of the recording', 'opted out of being recorded', 'has not opted out', 'there was no follow-up at all', 'supplies CNC, DNC machines',
  ];
  write('a.csv', `person,email,note\n${stop.map((n, i) => `Stop ${'abcdefghijklmnop'[i]}x,s${i}@x.example.com,"${n}"`).join('\n')}\n${free.map((n, i) => `Free ${'abcdefghijklmnop'[i]}x,f${i}@x.example.com,"${n}"`).join('\n')}\n`);
  const blocked = doNotContact();
  stop.forEach((n, i) => assert.ok(blocked.match(`s${i}@x.example.com`), n));
  free.forEach((n, i) => assert.equal(blocked.match(`f${i}@x.example.com`), null, n));
  // Passed over, and shown. The outreach's own note on a dead address is not even shown.
  assert.equal(blocked.notices.filter((n) => n.includes('goes on with something else')).length, 4);
  for (const line of ['Nabil Almustafa, DNC per Farah', 'Nabil Almustafa: no further contact with him', 'Nabil Almustafa opted out', 'Nabil Almustafa asked to be removed']) {
    write('s.md', `${line}\n`);
    assert.ok(doNotContact().match('new@address.example.com', 'Nabil Almustafa'), line);
  }
  // Somebody named further on, after a name Relay takes for the marked one: the founder gets one note about it.
  write('s.md', 'Do not contact Globex Initech: Nabil Almustafa asked to stop\n');
  assert.match(doNotContact().unsure.join(' '), /"Nabil Almustafa" stands further on/);
  const told = () => notes().filter((n) => n.includes('names someone further on')).length;
  const before = told();
  act.setAsideDoNotContact();
  act.setAsideDoNotContact();
  assert.equal(told(), before + 1);
  fs.rmSync(path.join(STAGE, 's.md'));
});

test('a reason after a comma or bracket is a mark, and lists, silence, recordings and machines are not', () => {
  const stop = [
    'do not follow up (Farah 12 Nov)', 'do not follow up; asked to stop', 'do not follow up - Farah', 'do not follow up, he complained', 'do not email; he complained', 'do not follow up on Nabil', 'asked to be removed from the mailing list', 'remove him from outreach', 'opted out of further emails',
    'called; DNC 2026-11-12', 'called; DNC by Farah',
  ];
  const free = [
    'remove him from the queue: duplicate row', 'remove them from Cc', 'take him off the Tuesday slot', 'asked to be removed from the group photo', 'no further contact from him', 'no further contact from them; chase next week', 'no follow-up with him yet', 'opted out of the sample test',
    'unsubscribed from their mailing list', 'supplies CNC, DNC 5000 machines', 'CNC, DNC by Siemens', 'do not follow up on Friday', 'do not follow up on LinkedIn',
  ];
  write('a.csv', `person,email,recording,note\n${stop.map((n, i) => `Stop ${'abcdefghijklmnop'[i]}x,s${i}@x.example.com,,"${n}"`).join('\n')}\n${free.map((n, i) => `Free ${'abcdefghijklmnop'[i]}x,f${i}@x.example.com,opted out,"${n}"`).join('\n')}\nLast Row,last@x.example.com,opted out; do not contact,\n`);
  const blocked = doNotContact();
  stop.forEach((n, i) => assert.ok(blocked.match(`s${i}@x.example.com`), n));
  free.forEach((n, i) => assert.equal(blocked.match(`f${i}@x.example.com`), null, n));
  assert.ok(blocked.match('last@x.example.com'), 'another mark in the recording column counts');
  for (const line of ['Nabil Almustafa: do not follow up, asked to stop', 'Nabil Almustafa: do not follow up (Farah)', 'Nabil Almustafa: do not email; he complained']) {
    write('s.md', `${line}\n`);
    assert.ok(doNotContact().match('new@address.example.com', 'Nabil Almustafa'), line);
  }
  write('s.md', 'Nabil Almustafa: do not follow up: call booked for Thursday\nRemove him from the queue: Nabil Almustafa, duplicate\n');
  assert.equal(doNotContact().match('new@address.example.com', 'Nabil Almustafa'), null);
  assert.match(doNotContact().notices.join(' '), /s\.md line 1: .*goes on with something else/);
  fs.rmSync(path.join(STAGE, 's.md'));
  // A cell with a hundred thousand spaces takes no time.
  write('a.csv', `person,email,note\nA B,a@x.example.com,"do not email${' '.repeat(100_000)}x"\n`);
  const t = Date.now();
  doNotContact();
  assert.ok(Date.now() - t < 1000, `${Date.now() - t} ms`);
});

test('dates after an opt-out, bounces that begin with "per", and a request for something else', () => {
  const stop = ['opted out on 12 Nov', 'opted out 12 Nov', 'opted out by email', 'asked to be removed on 12 Nov', 'remove him from the list', 'do not follow up (12 Nov)', 'do not follow up (2026-11-12)', 'do not follow up, told us to stop', 'do not email, he said no', 'do not follow up on Nabil', 'do not follow up; per Farah'];
  const free = [
    'do not email, permanent bounce', 'do not email: permanent failure', 'do not follow up, personal address bounced', 'do not follow up, he asked for a call on Thursday', 'do not email, asked for WhatsApp instead', 'do not follow up - told us he is free Sunday', 'do not email (550 user unknown)',
    'do not follow up; he said he is not free Sunday', 'remove him from the list of speakers', 'do not follow up (2 emails sent already)', 'opted out - recording', 'do not follow up on pricing', 'do not follow up on the request',
  ];
  write('a.csv', `person,email,note\n${stop.map((n, i) => `Stop ${'abcdefghijklmnop'[i]}x,s${i}@x.example.com,"${n}"`).join('\n')}\n${free.map((n, i) => `Free ${'abcdefghijklmnop'[i]}x,f${i}@x.example.com,"${n}"`).join('\n')}\n`);
  const blocked = doNotContact();
  stop.forEach((n, i) => assert.ok(blocked.match(`s${i}@x.example.com`), n));
  free.forEach((n, i) => assert.equal(blocked.match(`f${i}@x.example.com`), null, n));
});
