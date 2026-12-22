// One test for each rule that is easy to break.
import './env.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import * as act from '../src/actions.ts';
import { FILES, HOME_DIR } from '../src/config.ts';
import { writeMode } from '../src/control.ts';
import { addEvent, findEvent, pendingForWake, readEvents, type RelayEvent } from '../src/events.ts';
import type { ThreadMessage } from '../src/gmail/thread.ts';
import { processNew } from '../src/gmail/watch.ts';
import { isLocked, tryLock, unlock } from '../src/lock.ts';
import { planQueue } from '../src/queue.ts';
import { loadSentIndex } from '../src/gmail/imap.ts';
import { RUNNING, sentMail, setControl, write, STAGE } from './env.ts';

const KFUPM = 's200000000@kfupm.edu.sa';
const LOG_HEAD = 'qno,email,result,time_riyadh,note\n';

write('queue/send-queue.csv', 'qno,organisation,person,email,segment,subject,body,source_file\n1,Company,Ali Khan,ali@company.example.com,A,KFUPM student research,"Dear Ali, a short question about how you store water.",list.csv\n2,Company,Khalid Ali,khali@company.example.com,A,KFUPM student research,"Dear Khalid, a short question about how you store water.",list.csv\n3,Rival,Sara Other,sara@rival.example.com,A,KFUPM student research,"Dear Sara, a short question about how you store water.",list.csv\n');
write('queue/sent-log.csv', LOG_HEAD + '9,outlook-only@partner.example.com,sent,2026-12-20 12:00,"sent from KFUPM Outlook, Cc Gmail"\n');
write('email-sent-day1.csv', 'no,person,organisation,email,result,time_riyadh,note\n1,Dana Daily,Daily Co,dana@daily.example.com,sent,2026-12-20 10:00,\n');
write('whatsapp-log.csv', 'person,organisation,phone,status,note\nSara Other,Rival,+000500000000,sent,first message sent\n');
setControl(RUNNING);

const ev = (id: string, o: Partial<RelayEvent> = {}): RelayEvent => ({
  id,
  at: new Date().toISOString(),
  channel: 'gmail',
  kind: 'reply',
  from: 'ali@company.example.com',
  name: 'Ali Khan',
  subject: 'Re: KFUPM student research',
  threadId: '1800000000000000001',
  uid: 10,
  messageId: '<in-1@company.example.com>',
  receivedAt: new Date().toISOString(),
  reason: 'test',
  inThread: true,
  state: 'new',
  ...o,
});

const msg = (o: Partial<ThreadMessage>): ThreadMessage => ({
  uid: 1,
  direction: 'in',
  fromName: 'Ali Khan',
  fromAddress: 'ali@company.example.com',
  replyTo: null,
  to: ['farah.example@gmail.com'],
  cc: [],
  date: '2026-12-21T08:00:00.000Z',
  subject: 'Re: KFUPM student research',
  messageId: '<in-1@company.example.com>',
  references: ['<out-1@gmail.com>'],
  text: 'Sure, happy to talk.',
  automatic: false,
  ...o,
});
const out1 = msg({ uid: 0, direction: 'out', fromName: 'Farah Example', fromAddress: 'farah.example@gmail.com', to: ['ali@company.example.com'], cc: [KFUPM], date: '2026-12-20T08:00:00.000Z', subject: 'KFUPM student research', messageId: '<out-1@gmail.com>', references: [], text: 'Dear Ali' });
const REPLY = 'Thanks Ali, that works for me. I will send a Google Meet link for Tuesday.\n\nBest,\nFarah Example, Civil Engineering, KFUPM';

function inWakeFor(ids: string[], fn: () => Promise<void> | void): Promise<void> {
  process.env.RELAY_WAKE = '1';
  process.env.RELAY_WAKE_EVENTS = ids.join(',');
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      delete process.env.RELAY_WAKE;
      delete process.env.RELAY_WAKE_EVENTS;
    });
}

// --- 1. the watcher sees mail that arrives after it connected ---------------------------------------------------

test('mail that arrives after connecting is picked up, although the library does not move uidNext', async () => {
  const inbox: Record<string, unknown>[] = [{ uid: 100, envelope: { subject: 'old', from: [{ address: 'x@y-co.example.com' }] } }];
  const asked: string[] = [];
  const client = {
    mailbox: { uidValidity: 7n, uidNext: 101 }, // never changes below, exactly as imapflow behaves on new mail
    async fetchAll(range: string) {
      asked.push(range);
      const from = Number(range.split(':')[0]);
      const hit = inbox.filter((m) => (m.uid as number) >= from);
      return hit.length ? hit : inbox.slice(-1); // "N:*" always returns the newest message
    },
  };
  await processNew(client as never, {}); // first run: only sets the bookmark
  assert.equal(readEvents().length, 0);

  inbox.push({ uid: 101, threadId: '1800000000000000077', internalDate: new Date(), envelope: { subject: 'Re: KFUPM student research', messageId: '<new-1@company.example.com>', from: [{ name: 'Ali Khan', address: 'ali@company.example.com' }] }, headers: Buffer.from('') });
  const woken: string[] = [];
  await processNew(client as never, { onWakeEvent: (e) => woken.push(e.id) });
  assert.deepEqual(asked, ['101:*']);
  assert.equal(readEvents().length, 1);
  assert.equal(woken.length, 1);
  assert.equal(readEvents()[0]?.inThread, false); // known address, but not in a thread sent from Gmail

  await processNew(client as never, { onWakeEvent: (e) => woken.push(e.id) }); // nothing new: no duplicate
  assert.equal(readEvents().length, 1);
  assert.equal(woken.length, 1);
  assert.equal((JSON.parse(fs.readFileSync(FILES.state, 'utf8')) as { gmail: { lastUid: number } }).gmail.lastUid, 101);
});

// --- 2. and 3. an incoming email cannot steer who gets mail or what the run can see ------------------------------

test('a wake can touch only the events it was started for', async () => {
  addEvent(ev('e-000000a1'));
  addEvent(ev('e-000000a2', { from: 'sara@rival.example.com', name: 'Sara Other', threadId: '1800000000000000002' }));
  act.seams.readThread = async () => [out1, msg({})];
  await inWakeFor(['e-000000a1'], async () => {
    assert.deepEqual(act.listEvents().map((e) => e.id), ['e-000000a1']);
    assert.equal(act.listEvents()[0]?.from, '', 'no name or subject of a stranger in the list');
    await assert.rejects(act.threadText('e-000000a2'), /not one of the events this run was started for/);
    await assert.rejects(act.replyToEvent('e-000000a2', REPLY), /not one of the events/);
    assert.throws(() => act.eventDone('e-000000a2', 'closing someone else'), /not one of the events/);
    assert.throws(() => act.noteForFounder('a note about another event', 'e-000000a2'), /not one of the events/);
    assert.throws(() => act.noteForFounder('a note about nothing'), /give the event id/);
    assert.throws(() => act.lookupForEvent('e-000000a2'), /not one of the events/);
    assert.throws(() => act.prospectLookup('sara'), /by event id/);
    assert.match(await act.threadText('e-000000a1'), /Ali Khan <ali@company.example.com>/);
  });
  assert.equal(findEvent('e-000000a2').state, 'new');
});

test('a wake\'s lookup shows only rows of the people on the thread, matched by exact address', async () => {
  // The sender names itself "sent" and "Rival" to widen the search: the name is not used at all.
  addEvent(ev('e-000000b1', { name: 'sent Rival Sara' }));
  act.seams.readThread = async () => [out1, msg({ fromName: 'sent Rival Sara' })];
  await inWakeFor(['e-000000b1'], async () => {
    await act.threadText('e-000000b1');
    const lines = act.lookupForEvent('e-000000b1');
    assert.ok(lines.length >= 1);
    assert.ok(lines.every((l) => /(^|[^a-z])ali@company\.example\.com/.test(l)), lines.join('\n'));
    const all = lines.join('\n');
    assert.ok(!all.includes('khali@company.example.com'), 'a longer address that ends the same is another person');
    assert.ok(!all.includes('sara@rival.example.com') && !all.includes('+000500000000'));
  });
});

test('in live mode a reply in a real outreach thread goes to the thread\'s people, once', async () => {
  writeMode('live');
  addEvent(ev('e-000000c1'));
  act.seams.readThread = async () => [out1, msg({ to: ['farah.example@gmail.com', 'boss@company.example.com'], replyTo: 'victim@elsewhere.example.com' })];
  const n = sentMail().length;
  await inWakeFor(['e-000000c1'], async () => {
    const r = await act.replyToEvent('e-000000c1', REPLY);
    assert.equal(r.sent, true);
    await assert.rejects(act.replyToEvent('e-000000c1', REPLY), /already handled/);
  });
  const mail = sentMail().slice(n) as { to: string; cc: string[]; inReplyTo: string; text: string }[];
  assert.equal(mail.length, 1);
  assert.equal(mail[0]?.to, 'ali@company.example.com', 'the unknown Reply-To address is not used');
  assert.deepEqual(mail[0]?.cc, ['boss@company.example.com', KFUPM]);
  assert.equal(mail[0]?.inReplyTo, '<in-1@company.example.com>');
  assert.match(mail[0]?.text ?? '', /Farah Example, Civil Engineering, KFUPM\n\nNote: My AI agent sent this email automatically on my behalf\.\n\nOn .* Ali Khan <ali@company.example.com> wrote:\n> Sure, happy to talk\./);
  assert.equal(findEvent('e-000000c1').state, 'handled');
  writeMode('watch');
});

test('a reply to mail that is not in a thread sent from Gmail is written but held for the founder', async () => {
  writeMode('live');
  addEvent(ev('e-000000d1', { inThread: false, from: 'stranger@elsewhere.example.com', name: 'A Stranger' }));
  act.seams.readThread = async () => [msg({ fromAddress: 'stranger@elsewhere.example.com', fromName: 'A Stranger', references: [] })];
  const n = sentMail().length;
  await inWakeFor(['e-000000d1'], async () => {
    const r = await act.replyToEvent('e-000000d1', REPLY);
    assert.equal(r.sent, false);
    assert.equal(r.drafted, true);
    assert.match(r.held ?? '', /not in a thread/);
  });
  assert.equal(sentMail().length, n);
  assert.equal(findEvent('e-000000d1').state, 'drafted');
  assert.match(act.readNotes().at(-1)?.text ?? '', /written but not sent/);
  writeMode('watch');
});

test('a reply whose message carries many other addresses is held', async () => {
  writeMode('live');
  addEvent(ev('e-000000e1'));
  const crowd = Array.from({ length: 80 }, (_, i) => `v${i}@victims.example.com`);
  act.seams.readThread = async () => [out1, msg({ cc: crowd })];
  const n = sentMail().length;
  const r = await act.replyToEvent('e-000000e1', REPLY);
  assert.equal(r.sent, false);
  assert.match(r.held ?? '', /80 other addresses/);
  assert.equal(sentMail().length, n);
  writeMode('watch');
});

test('after 3 answers in one thread in 24 hours the next one is refused and the founder is told', async () => {
  writeMode('live');
  const thread = '1800000000000000555';
  const n = sentMail().length;
  for (let i = 1; i <= 4; i++) {
    const id = `e-0000f00${i}`;
    addEvent(ev(id, { threadId: thread, from: `robot${i}@loop.example.com`, messageId: `<loop-${i}@loop.example.com>` }));
    act.seams.readThread = async () => [out1, msg({ fromAddress: `robot${i}@loop.example.com`, messageId: `<loop-${i}@loop.example.com>` })];
    if (i <= 3) assert.equal((await act.replyToEvent(id, REPLY)).sent, true);
    else await assert.rejects(act.replyToEvent(id, REPLY), /already got 3 answers/);
  }
  assert.equal(sentMail().length, n + 3);
  assert.equal(findEvent('e-0000f004').state, 'skipped');
  assert.match(act.readNotes().at(-1)?.text ?? '', /3 answers/);
  writeMode('watch');
});

// ---- More cases ----

test('a reply keeps a subject that the other side\'s mail system tagged, such as [EXTERNAL]', async () => {
  writeMode('live');
  addEvent(ev('e-000000aa', { from: 'tagged@corp.example.com', threadId: '1800000000000000901' }));
  act.seams.readThread = async () => [out1, msg({ fromAddress: 'tagged@corp.example.com', subject: 'RE: [EXTERNAL] KFUPM student research' })];
  const n = sentMail().length;
  const r = await act.replyToEvent('e-000000aa', REPLY);
  assert.equal(r.sent, true);
  assert.equal((sentMail().slice(n)[0] as { subject: string }).subject, 'RE: [EXTERNAL] KFUPM student research');
  // The founder's own new subjects are still checked.
  await assert.rejects(act.sendNew({ to: 'x@newfirm.example.com', subject: 'Question for [company]', text: 'A message that is long enough to pass the checks.' }), /placeholder/);
  writeMode('watch');
});

test('in a wake, a reply that cannot be sent right now is kept as a draft and the founder is told', async () => {
  writeMode('live');
  // People the founder emailed: an answer by itself is only for those on a list or in a sent log.
  fs.appendFileSync(path.join(STAGE, 'queue/sent-log.csv'), ['later', 'refused', 'reworded'].map((who, i) => `${30 + i},${who}@corp.example.com,sent,2026-12-20 12:00,x\n`).join(''));
  addEvent(ev('e-000000ab', { from: 'later@corp.example.com', threadId: '1800000000000000902' }));
  act.seams.readThread = async () => [out1, msg({ fromAddress: 'later@corp.example.com' })];
  setControl(RUNNING.replace('- Email: ON', '- Email: OFF'));
  const n = sentMail().length;
  await inWakeFor(['e-000000ab'], async () => {
    const r = await act.replyToEvent('e-000000ab', REPLY);
    assert.equal(r.sent, false);
    assert.equal(r.drafted, true);
    assert.match(r.held ?? '', /could not be sent: the email channel is switched off/);
    assert.match(fs.readFileSync(r.draftFile as string, 'utf8'), /^To: later@corp\.example\.com\n[\s\S]*Thanks Ali, that works for me/);
    assert.equal(act.eventDone('e-000000ab', 'draft kept, email is off').state, 'drafted');
  });
  setControl(RUNNING);
  assert.equal(sentMail().length, n);
  assert.equal(findEvent('e-000000ab').state, 'drafted');
  assert.match(act.readNotes().at(-1)?.text ?? '', /written but not sent, because it could not be sent/);
  writeMode('watch');
});

test('in a wake, a refused reply that is then "closed" is set aside with a note, not marked handled', async () => {
  writeMode('live');
  addEvent(ev('e-000000ac', { from: 'refused@corp.example.com', threadId: '1800000000000000903' }));
  act.seams.readThread = async () => [out1, msg({ fromAddress: 'refused@corp.example.com' })];
  await inWakeFor(['e-000000ac'], async () => {
    await assert.rejects(act.replyToEvent('e-000000ac', 'Happy to have a quick phone call on Tuesday if that suits you.\n\nFarah Example'), /Google Meet only/);
    assert.equal(findEvent('e-000000ac').state, 'new', 'still open, so a reworded reply can go out');
    assert.equal(act.eventDone('e-000000ac', 'could not send').state, 'skipped');
  });
  assert.match(act.readNotes().at(-1)?.text ?? '', /written but refused and not sent/);

  // A refusal followed by a reworded reply that goes out is a normal, handled event.
  addEvent(ev('e-000000ad', { from: 'reworded@corp.example.com', threadId: '1800000000000000904' }));
  act.seams.readThread = async () => [out1, msg({ fromAddress: 'reworded@corp.example.com' })];
  await inWakeFor(['e-000000ad'], async () => {
    await assert.rejects(act.replyToEvent('e-000000ad', 'I can ring you on your mobile on Tuesday if that suits you.\n\nFarah Example'), /Google Meet only/);
    assert.equal((await act.replyToEvent('e-000000ad', REPLY)).sent, true);
    assert.equal(act.eventDone('e-000000ad', 'offered Meet').state, 'handled');
  });
  writeMode('watch');
});

// --- 4. first-contact emails never go twice ------------------------------------------------------------------------

test('a new email is refused for an address the project logs know, even if Gmail never sent to it', async () => {
  await assert.rejects(act.sendNew({ to: 'Outlook-Only@partner.example.com', subject: 'KFUPM student research', text: 'A message that is long enough to pass the checks.' }), /in the project's sent logs/);
  await assert.rejects(act.sendNew({ to: 'dana@daily.example.com', subject: 'KFUPM student research', text: 'A message that is long enough to pass the checks.' }), /in the project's sent logs/);
  const r = await act.sendNew({ to: 'fresh@newfirm.example.com', subject: 'KFUPM student research', text: 'A message that is long enough to pass the checks.' });
  assert.equal(r.drafted, true);
});

test('the queue plan skips an address that a daily send file already holds', () => {
  write('queue/send-queue.csv', 'qno,organisation,person,email,segment,subject,body,source_file\n20,Daily Co,Dana Daily,dana@daily.example.com,A,KFUPM student research,"Dear Dana, a short question about how you store water.",list.csv\n21,New,New Person,new@person.example.com,A,KFUPM student research,"Dear New, a short question about how you store water.",list.csv\n');
  const plan = planQueue([[20, 21]], loadSentIndex());
  assert.deepEqual(plan.next.map((r) => r.qno), [21]);
  assert.deepEqual(plan.duplicateAddress, [20]);
});

// --- 9. locks ----------------------------------------------------------------------------------------------------

test('a lock is taken by one process at a time, and a dead owner\'s lock is taken over', () => {
  const file = path.join(HOME_DIR, 'locks', 'test.lock');
  assert.equal(tryLock(file), true);
  assert.equal(isLocked(file), true);
  fs.writeFileSync(file, '1'); // held by another live process (pid 1 always runs)
  assert.equal(tryLock(file), false);
  unlock(file); // not ours: stays
  assert.equal(fs.existsSync(file), true);
  fs.writeFileSync(file, '999999'); // an owner that no longer runs
  assert.equal(tryLock(file), true);
  unlock(file);
  assert.equal(fs.existsSync(file), false);
});

test('an event that another process is answering right now is refused', async () => {
  addEvent(ev('e-000000a9'));
  const lock = path.join(HOME_DIR, 'locks', 'e-000000a9.lock');
  fs.mkdirSync(path.dirname(lock), { recursive: true });
  fs.writeFileSync(lock, '1');
  await assert.rejects(act.replyToEvent('e-000000a9', REPLY), /being answered by another process/);
  fs.rmSync(lock);
  assert.ok(pendingForWake().some((e) => e.id === 'e-000000a9'));
});
