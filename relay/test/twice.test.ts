// One email gets one answer: whichever of the founder's two mailboxes it is in, also when Relay saw it hours late, when its
// own list of sent emails is damaged, or when the run that wrote the answer ends first.
import './env.ts';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import * as act from '../src/actions.ts';
import { FILES, HOME_DIR, ensureHome } from '../src/config.ts';
import { writeMode } from '../src/control.ts';
import { describe } from '../src/errors.ts';
import { addEvent, arrivedAt, findEvent, pendingForWake, setEventState, type RelayEvent } from '../src/events.ts';
import type { ThreadMessage } from '../src/gmail/thread.ts';
import { seams as net } from '../src/network.ts';
import { longestMs, recover, refuseAll, sentLast24h, serve, times, waiting, type Bench } from '../src/outlook/post.ts';
import { sendViaOutlook } from '../src/outlook/send.ts';
import { saveSnapshot } from '../src/outlook/thread.ts';
import { limits, napStep, outlookForever, seams } from '../src/outlook/watch.ts';
import { addSentLine, sentLines } from '../src/sentlog.ts';
import { soundsLikeMany } from '../src/text.ts';
import { runLimit, runWake } from '../src/wake.ts';
import { ROOT, RUNNING, STAGE, fakeClaude, sentMail, setControl, setKfupm, write } from './env.ts';

const TEXT = 'Thanks a lot, Tuesday at 5 pm works, Riyadh time.\n\nBest,\nFarah Example, Civil Engineering, KFUPM';
const THEIRS = 'Dear Farah, happy to talk about our water supply. Does Tuesday at 5 pm work for you?';
const HOUR = 3600_000;

write('queue/send-queue.csv', 'qno,organisation,person,email,segment,subject,body,source_file\n');
write('queue/sent-log.csv', 'qno,email,result,time_riyadh,note\n');
net.lookup = async () => ({});
Object.assign(times, { everyMs: 5 });
napStep.ms = 5;
ensureHome();

let n = 0;
/** The same person writes to both mailboxes: one event for each. `ago`: how long ago the email came. */
function both(o: { ago?: number; seen?: number; kfupmText?: string } = {}) {
  const i = String(++n).padStart(3, '0');
  const from = `sara${i}@uni.example.com`;
  const came = new Date(Date.now() - (o.ago ?? HOUR));
  const base = { kind: 'reply' as const, from, name: 'Dr Sara', subject: 'RE: KFUPM student research', uid: 0, reason: '', inThread: true, state: 'new' as const };
  const gmail: RelayEvent = { ...base, id: `e-0000c${i}`, at: came.toISOString(), channel: 'gmail', threadId: `18${i}`, messageId: `<g${i}@uni>`, receivedAt: came.toISOString() };
  const seen = new Date(Date.now() - (o.seen ?? 0)).toISOString();
  const kfupm: RelayEvent = { ...base, id: `e-0000d${i}`, at: seen, channel: 'kfupm', threadId: `conv${i}`, messageId: null, receivedAt: seen, shownAt: came.toISOString().slice(0, 16) };
  addEvent(gmail);
  addEvent(kfupm);
  // The founder emailed this person: an answer by itself is only for people on a list or in a sent log.
  fs.appendFileSync(path.join(STAGE, 'queue/sent-log.csv'), `${n},${from},sent,2026-12-20 12:00,x\n`);
  saveSnapshot({ event: kfupm.id, convId: kfupm.threadId!, savedAt: seen, from, name: base.name, subject: base.subject, receivedAt: seen, to: 'FARAH SAMPLE EXAMPLE', cc: '', text: o.kfupmText ?? THEIRS, full: true });
  const message: ThreadMessage = { uid: 1, direction: 'in', fromName: base.name, fromAddress: from, replyTo: null, to: ['farah.example@gmail.com'], cc: ['s200000000@kfupm.edu.sa'], date: came.toISOString(), subject: base.subject, messageId: gmail.messageId, references: [], text: THEIRS, automatic: false };
  act.seams.readThread = async () => [message];
  return { from, gmail, kfupm, message, came };
}
const answer = (id: string, o: { force?: boolean } = {}) => act.replyToEvent(id, TEXT, o).then((value) => ({ code: '', message: '', ...value }), (e) => ({ sent: false, held: undefined, ...describe(e) }));
/** An answer that left the KFUPM mailbox so long ago. */
const left = (to: string, eventId: string, ago: number, o: Record<string, unknown> = {}) =>
  fs.appendFileSync(FILES.sent, JSON.stringify({ at: new Date(Date.now() - ago).toISOString(), kind: 'reply', channel: 'kfupm', to, cc: [], subject: 'x', eventId, thread: 't', ...o }) + '\n');
const lastFromGmail = (to: string, ago: number) =>
  fs.writeFileSync(FILES.sentIndex, JSON.stringify({ uidValidity: '1', lastUid: 1, updatedAt: new Date().toISOString(), threads: {}, sentTo: { [to]: new Date(Date.now() - ago).toISOString() }, recent: [] }));
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (what: () => boolean) => {
  for (let i = 0; !what(); i++) {
    if (i > 2000) throw new Error('it did not happen in time');
    await new Promise((r) => setTimeout(r, 2));
  }
};
const inWakeFor = async (ids: string[], work: () => Promise<void>) => {
  Object.assign(process.env, { RELAY_WAKE: '1', RELAY_WAKE_EVENTS: ids.join(',') });
  try {
    await work();
  } finally {
    delete process.env.RELAY_WAKE;
    delete process.env.RELAY_WAKE_EVENTS;
  }
};

test.beforeEach(() => {
  setControl(RUNNING);
  writeMode('live');
  setKfupm({ send: true, emailsPer24h: 40 });
  fs.rmSync(FILES.sent, { force: true });
  fs.rmSync(FILES.sentIndex, { force: true });
  fs.writeFileSync(FILES.outlookHealth, JSON.stringify({ state: 'ok', writtenAt: new Date().toISOString() }));
});

test('an answer that left the KFUPM mailbox is not given again from Gmail', async () => {
  for (const o of [{}, { unsure: true }]) {
    const same = both();
    left(same.from, same.kfupm.id, 10 * 60_000, o);
    const before = sentMail().length;
    const r = await answer(same.gmail.id);
    assert.equal(r.code, 'already_answered');
    assert.match(r.message, /reached the KFUPM mailbox and was answered from there/);
    assert.equal(sentMail().length, before);
    assert.equal(findEvent(same.gmail.id).state, 'new');
  }
  // Another email of the same person: nobody can tell whether that answer covers this one too, so the founder looks.
  const other = both({ kfupmText: 'A different question altogether.' });
  left(other.from, other.kfupm.id, 10 * 60_000);
  const before = sentMail().length;
  const held = await answer(other.gmail.id);
  assert.match(held.held ?? '', /left the KFUPM mailbox at .* may be answered already/);
  assert.equal(findEvent(other.gmail.id).state, 'drafted');
  assert.equal(sentMail().length, before);
  // The sender's clock runs three hours ahead: the time Gmail received it counts.
  const ahead = both();
  ahead.message.date = new Date(Date.now() + 2 * HOUR).toISOString();
  left(ahead.from, ahead.kfupm.id, 10 * 60_000);
  assert.equal((await answer(ahead.gmail.id)).code, 'already_answered');
});

test('what was no answer to this email does not stop it', async () => {
  const cases: [string, (b: ReturnType<typeof both>) => void][] = [
    ['an answer before it came', (b) => left(b.from, b.kfupm.id, 2 * HOUR)],
    ['a draft', (b) => left(b.from, b.kfupm.id, 60_000, { drafted: true })],
    ['an answer to somebody else', (b) => left('omar@uni.example.com', b.kfupm.id, 60_000)],
    ['an answer from Gmail', (b) => left(b.from, b.kfupm.id, 60_000, { channel: undefined })],
  ];
  for (const [what, set] of cases) {
    const b = both();
    set(b);
    assert.equal((await answer(b.gmail.id)).sent, true, what);
  }
  const forced = both();
  left(forced.from, forced.kfupm.id, 60_000);
  assert.equal((await answer(forced.gmail.id, { force: true })).sent, true);
});

test('two answers to one person never go out side by side, and one that gave way is not closed as handled', async () => {
  const b = both();
  const first = answer(b.kfupm.id);
  await until(waiting); // it is with the watcher now
  const before = sentMail().length;
  await inWakeFor([b.gmail.id], async () => {
    const second = await answer(b.gmail.id);
    assert.equal(second.code, 'busy');
    assert.equal(sentMail().length, before);
    assert.equal(act.eventDone(b.gmail.id, 'gave up').state, 'skipped');
    assert.match(act.readNotes().at(-1)!.text, /written but refused and not sent \(Another answer to/);
  });
  refuseAll('the end of the test');
  assert.equal((await first).code, 'outlook_not_sent');
  // The way is free again. An "already answered" that follows a "busy" is a good end, not a refused answer.
  const c = both();
  const going = answer(c.kfupm.id);
  await until(waiting);
  await inWakeFor([c.gmail.id], async () => {
    assert.equal((await answer(c.gmail.id)).code, 'busy');
    refuseAll('the end of the test');
    await going;
    left(c.from, c.kfupm.id, 0);
    assert.equal((await answer(c.gmail.id)).code, 'already_answered');
    assert.equal(act.eventDone(c.gmail.id, 'answered from KFUPM').state, 'handled');
  });
});

test('an answer that failed for a passing reason is not closed as handled either', async () => {
  const b = both();
  act.seams.readThread = async () => {
    throw new Error('the connection was lost');
  };
  await inWakeFor([b.gmail.id], async () => {
    assert.match((await answer(b.gmail.id)).message, /connection was lost/);
    assert.equal(act.eventDone(b.gmail.id, 'could not read it').state, 'skipped');
  });
});

test('an answer the founder gave from Gmail counts from the moment their message came, not from when Relay saw it', async () => {
  // The Mac slept for ten hours. Their message came first, the founder answered an hour later from a phone.
  const slept = both({ ago: 10 * HOUR, seen: 0 });
  lastFromGmail(slept.from, 9 * HOUR);
  const send = (b: ReturnType<typeof both>) => sendViaOutlook({ event: b.kfupm, snapshot: { event: b.kfupm.id, convId: b.kfupm.threadId!, savedAt: '', from: b.from, name: '', subject: b.kfupm.subject, receivedAt: null, to: '', cc: '', text: THEIRS, full: true }, text: TEXT }).then(() => '', (e) => describe(e).message);
  assert.match(await send(slept), /from Gmail after this message had arrived, so it may be answered already/);
  assert.equal(waiting(), false);
  // An email of the founder from before their message is what they answered: it goes on to the watcher.
  lastFromGmail(slept.from, 11 * HOUR);
  const asked = send(slept);
  await until(waiting);
  refuseAll('the end of the test');
  assert.equal(await asked, 'Not sent: the end of the test');
});

test('when their message came is read from the time Outlook shows, whatever zone Outlook is set to', () => {
  const ev = (id: string, at: string, shownAt: string | null): RelayEvent => ({ id, at, shownAt, channel: 'kfupm', kind: 'reply', from: 'a@b-sa.example.com', name: '', subject: '', threadId: 't', uid: 0, messageId: null, receivedAt: at, reason: '', inThread: true, state: 'new' });
  const iso = (e: RelayEvent) => new Date(arrivedAt(e)).toISOString().slice(0, 16);
  assert.equal(iso(ev('e-00000e01', '2026-12-22T09:30:00Z', '2026-12-22T00:10')), '2026-12-22T00:10');
  assert.equal(iso(ev('e-00000e02', '2026-12-22T09:30:00Z', null)), '2026-12-22T09:30');
  assert.equal(iso(ev('e-00000e03', '2026-12-22T09:30:00Z', 'soon')), '2026-12-22T09:30');
  assert.equal(iso(ev('e-00000e04', '2026-12-22T09:30:00Z', '2026-12-22T12:29')), '2026-12-22T09:30'); // never later than it was seen
  // Set to Riyadh time: a message seen within the minute shows a time three hours ahead, and that is taken off.
  addEvent(ev('e-00000e05', '2026-12-22T09:30:00Z', '2026-12-22T12:29'));
  assert.equal(iso(ev('e-00000e06', '2026-12-22T15:00:00Z', '2026-12-22T10:00')), '2026-12-22T07:00');
});

test('a line that was cut off hides no other: the limits still count every answer', async () => {
  for (let i = 0; i < 45; i++) left(`p${i}@b-sa.example.com`, 'e-x', 60_000);
  assert.equal(sentLast24h(), 45);
  fs.appendFileSync(FILES.sent, '{"at":"2026-12-22T0'); // the Mac went down while it was written
  assert.equal(sentLast24h(), 45);
  addSentLine({ kind: 'reply', channel: 'kfupm', to: 'next@b-sa.example.com' });
  assert.equal(sentLast24h(), 46);
  assert.equal(sentLines().at(-1)!.to, 'next@b-sa.example.com');
  left('nobody@b-sa.example.com', 'e-x', 60_000, { drafted: true });
  left('nobody@b-sa.example.com', 'e-x', 60_000, { failed: '550' });
  left('old@b-sa.example.com', 'e-x', 25 * HOUR);
  assert.equal(sentLast24h(), 46);
  left('undated@b-sa.example.com', 'e-x', 0, { at: 'soon' });
  assert.equal(sentLast24h(), 47, 'one whose time cannot be read counts');
  // "Three answers a day to one person" holds across a torn line too.
  const b = both();
  for (let i = 0; i < 3; i++) left(b.from, 'e-x', 2 * HOUR);
  fs.appendFileSync(FILES.sent, '{"at":\n');
  assert.equal((await answer(b.gmail.id)).code, 'reply_loop');
});

test('while another process has the page, an answer that waits leaves the watcher time for everything else', async () => {
  fs.mkdirSync(FILES.chromeProfile, { recursive: true });
  fs.writeFileSync(path.join(FILES.chromeProfile, 'Local State'), '{}');
  const row = { convId: 'old', unread: false, from: 'n@e.example.com', name: 'N', subject: 'Old', timeText: 'x', time: '2026-12-21T09:00', preview: '', tab: null };
  seams.open = async () => ({ read: async () => [row], capture: async () => { throw new Error('nothing to open'); }, unreadAgain: async () => [], answer: async () => { throw new Error('nothing to answer'); }, close: async () => undefined });
  limits.openMs = 60_000;
  napStep.ms = 100; // a second and a half in real life
  const stopped = new Error('stop');
  const realSleep = seams.sleep;
  let end = false;
  seams.sleep = async (ms) => {
    // The real wait, cut to six seconds so that nothing of it is left running for long after the test.
    if (!end) await Promise.race([realSleep(Math.min(ms, 6_000)), until(() => end)]).catch(() => undefined);
    if (end) throw stopped;
  };
  const loop = outlookForever({}).catch((e) => e);
  await pause(100); // the first look is over
  const other = spawn('/bin/sleep', ['30']);
  const lock = path.join(HOME_DIR, 'locks', 'outlook-page.lock');
  const request = path.join(HOME_DIR, 'kfupm-out', 'a-1.ask');
  // Should the watcher freeze, this process could not even end the test: another one takes the request away.
  const helper = spawn(process.execPath, ['-e', `setTimeout(() => require('fs').rmSync(${JSON.stringify(request)}, { force: true }), 4000)`]);
  try {
    fs.writeFileSync(lock, String(other.pid));
    fs.writeFileSync(request, JSON.stringify({ id: 'a-1', at: new Date().toISOString(), pid: other.pid, event: '', subject: 's', text: 't', test: 'rehearse' }));
    let ticks = 0;
    const clock = setInterval(() => ticks++, 10);
    const started = Date.now();
    await pause(500);
    clearInterval(clock);
    // Frozen, it would stay so until the helper comes after four seconds, without a single tick.
    assert.ok(Date.now() - started < 3000, `half a second took ${Date.now() - started} ms`);
    assert.ok(ticks > 2, `${ticks} ticks`);
  } finally {
    end = true;
    helper.kill();
    other.kill();
    for (const f of [request, lock]) fs.rmSync(f, { force: true });
  }
  assert.equal(await loop, stopped);
  seams.sleep = realSleep;
});

test('a run has time for every answer from KFUPM, and its events are judged only once those are through', async () => {
  const [a, b] = [both(), both({ kfupmText: 'A question of its own, in the KFUPM mailbox only.' })];
  assert.equal(runLimit([a.gmail]), 10 * 60_000);
  assert.equal(runLimit([a.gmail, a.kfupm, b.kfupm]), 10 * 60_000 + 2 * 3 * longestMs()); // two looks and the send, each
  setKfupm({ send: false });
  assert.equal(runLimit([a.kfupm]), 10 * 60_000);
  setKfupm({ send: true });

  // A run that ends at once while the watcher still sends its answer. Only this one event waits.
  for (const e of pendingForWake()) if (e.id !== b.kfupm.id) setEventState(e.id, 'handled', 'not part of this');
  fakeClaude(`if [ "$1 $2" = "auth status" ]; then echo '{"loggedIn": true}'; else echo '{"is_error":false,"num_turns":1,"result":"done"}'; fi`);
  const pressed = path.join(HOME_DIR, 'kfupm-out', 'a-2.pressed');
  fs.mkdirSync(path.dirname(pressed), { recursive: true });
  fs.writeFileSync(pressed, JSON.stringify({ id: 'a-2', event: b.kfupm.id }));
  const notes = act.readNotes(500).length;
  try {
    for (const round of [1, 2]) {
      const log: string[] = [];
      const run = runWake((l) => log.push(l));
      await until(() => log.some((l) => l.startsWith('wake finished')));
      await pause(100);
      if (round === 2) setEventState(b.kfupm.id, 'handled', 'the watcher saw it leave');
      fs.rmSync(pressed);
      assert.equal((await run).ok, true);
      if (round === 1) fs.writeFileSync(pressed, JSON.stringify({ id: 'a-2', event: b.kfupm.id }));
    }
    assert.equal(findEvent(b.kfupm.id).state, 'handled', 'not set aside after a second run that did not finish it');
    assert.deepEqual(act.readNotes(500).slice(notes), []);
  } finally {
    fakeClaude(`echo '{"loggedIn": false}'; exit 1`);
    fs.rmSync(pressed, { force: true });
  }
});

// ---- More cases ----

test('Gmail took the email and nothing could be written down: it counts as sent, and the founder is told', async () => {
  const b = both();
  fs.writeFileSync(FILES.sent, '');
  fs.chmodSync(FILES.sent, 0o400);
  const before = sentMail().length;
  try {
    await inWakeFor([b.gmail.id], async () => {
      const r = await answer(b.gmail.id);
      assert.deepEqual([r.code, r.sent], ['', true]);
      assert.match((r as { unrecorded?: string }).unrecorded!, /the list of sent emails/);
      assert.equal(findEvent(b.gmail.id).state, 'handled');
      assert.match(act.readNotes().at(-1)!.text, /left Gmail, and Relay could not write down the list of sent emails/);
      assert.equal(act.eventDone(b.gmail.id, 'answered').state, 'handled');
    });
    // Not even the event's state can be written: this process still never answers it again.
    const c = both();
    fs.chmodSync(FILES.events, 0o400);
    const first = await answer(c.gmail.id);
    assert.equal(first.sent, true);
    assert.equal((await answer(c.gmail.id)).code, 'already_handled');
    assert.equal(sentMail().length, before + 2);
  } finally {
    fs.chmodSync(FILES.sent, 0o600);
    fs.chmodSync(FILES.events, 0o600);
  }
});

const requests = path.join(HOME_DIR, 'kfupm-out');
/** What a run leaves behind when it is killed in the middle: its request, at some step, and its lock on the person. */
function killed(event: RelayEvent, stage: 'ask' | 'work' | 'pressed'): () => void {
  const pid = spawnSync('/usr/bin/true').pid;
  fs.mkdirSync(requests, { recursive: true });
  const file = path.join(requests, `a-9.${stage}`);
  fs.writeFileSync(file, JSON.stringify({ id: 'a-9', at: new Date().toISOString(), pid, event: event.id, subject: 's', text: TEXT }));
  fs.mkdirSync(path.join(HOME_DIR, 'locks'), { recursive: true });
  fs.writeFileSync(path.join(HOME_DIR, 'locks', `to-${crypto.createHash('sha256').update(event.from).digest('hex').slice(0, 16)}.lock`), String(pid));
  return () => fs.rmSync(file, { force: true });
}

test('a run that dies while its answer leaves KFUPM: nobody else answers that person until it is over', async () => {
  for (const stage of ['work', 'pressed'] as const) {
    const b = both();
    const over = killed(b.kfupm, stage);
    const before = sentMail().length;
    const r = await answer(b.gmail.id);
    assert.equal(r.code, 'busy');
    assert.match(r.message, /leaving the KFUPM mailbox/);
    assert.equal(sentMail().length, before);
    over();
    assert.equal((await answer(b.gmail.id)).sent, true); // it did not go out after all: now it can
  }
  // A request that nobody had taken yet dies with its writer: it holds nobody up.
  const b = both();
  const over = killed(b.kfupm, 'ask');
  assert.equal((await answer(b.gmail.id)).sent, true);
  over();
});

test('an event cannot be closed while its answer is on its way', async () => {
  const b = both();
  await inWakeFor([b.kfupm.id], async () => {
    const going = answer(b.kfupm.id);
    await until(waiting);
    assert.throws(() => act.eventDone(b.kfupm.id, 'answered'), (e) => describe(e).code === 'busy');
    assert.equal(findEvent(b.kfupm.id).state, 'new');
    refuseAll('the page is gone');
    const r = await going;
    assert.equal(r.sent, false);
    assert.match(r.held!, /the page is gone/); // kept as a draft, not lost
    assert.equal(act.eventDone(b.kfupm.id, 'draft kept').state, 'drafted');
  });
  // The run is gone, and the watcher still works on its answer.
  const c = both();
  const over = killed(c.kfupm, 'work');
  assert.throws(() => act.eventDone(c.kfupm.id, 'x'), (e) => describe(e).code === 'busy');
  over();
  assert.equal(act.eventDone(c.kfupm.id, 'x').state, 'handled');
});

test('"Yes." twice within the hour is two emails: the second is not closed as answered', async () => {
  const b = both({ kfupmText: 'Yes' });
  // KFUPM: "Yes" to one question, 100 minutes ago. Gmail: "Yes." to another, an hour ago.
  const old = new Date(Date.now() - 100 * 60_000).toISOString();
  b.message.text = 'Yes.';
  const lines = fs.readFileSync(FILES.events, 'utf8').split('\n');
  fs.writeFileSync(FILES.events, lines.map((l) => (l.includes(b.kfupm.id) ? JSON.stringify({ ...JSON.parse(l), at: old, receivedAt: old, shownAt: old.slice(0, 16) }) : l)).join('\n'));
  left(b.from, b.kfupm.id, 30 * 60_000);
  const before = sentMail().length;
  await inWakeFor([b.gmail.id], async () => {
    const r = await answer(b.gmail.id);
    assert.equal(r.sent, false);
    assert.match(r.held!, /left the KFUPM mailbox/);
  });
  assert.equal(findEvent(b.gmail.id).state, 'drafted');
  assert.equal(sentMail().length, before);
});

test('a mailing list on a Gmail thread: the answer waits as a draft that leaves it out', async () => {
  const b = both();
  b.message.cc = ['s200000000@kfupm.edu.sa', 'sara.friend@uni.example.com', 'all-staff@uni.example.com'];
  const before = sentMail().length;
  const r = await answer(b.gmail.id);
  assert.match(r.held!, /all-staff@uni.example.com is on that thread and sounds like a mailing list/);
  assert.deepEqual((r as unknown as { cc: string[] }).cc.toSorted(), ['s200000000@kfupm.edu.sa', 'sara.friend@uni.example.com']);
  assert.equal(sentMail().length, before);
});

test('what sounds like many people, and what does not', () => {
  for (const [address, name] of [['all@x.co', ''], ['arts-faculty@x.edu', ''], ['students_2026@x.edu', ''], ['sales.team@x.co', ''], ['x1@x.edu', 'All Students (KFUPM)'], ['x1@x.edu', 'منسوبي الجامعة'], ['x1@x.edu', 'KFUPM Staff'], ['allstudents@x.edu', ''], ['labemployees@x.edu', ''], ['x1@x.edu', 'KFUPM Announcements'], ['x1@x.edu', 'طلبة الهندسة'], ['x1@x.edu', 'الموظفين والطلاب']]) assert.equal(soundsLikeMany(address!, name!), true, `${address} ${name}`);
  for (const [address, name] of [['ali.hassan@x.co', 'Ali Al-Hassan'], ['s200000004@kfupm.edu.sa', 'OMAR ALI'], ['allan@x.co', 'Allan Stafford'], ['m.grouped@x.co', 'Mona (Example Group)'], ['liston@x.co', 'Sonny Liston'], ['classen@x.co', 'Prof. Classen'], ['info@x.co', 'Al Example'], ['x1@x.co', 'محمد جميعان'], ['x1@x.co', 'سمير بوطلاب'], ['arts.dept@x.edu', 'Fine Arts Department']]) assert.equal(soundsLikeMany(address!, name!), false, `${address} ${name}`);
});

test('an answer left KFUPM and its state cannot be written: it is not reported as unsent', async () => {
  const b = both();
  await inWakeFor([b.kfupm.id], async () => {
    const work = answer(b.kfupm.id);
    await until(waiting);
    const id = fs.readdirSync(requests).find((f) => f.endsWith('.ask'))!.replace('.ask', '');
    fs.chmodSync(FILES.events, 0o400);
    try {
      fs.writeFileSync(path.join(requests, `${id}.done`), JSON.stringify({ sent: 'yes', to: b.from, cc: [] }));
      const r = await work;
      assert.deepEqual([r.code, r.sent], ['', true]);
    } finally {
      fs.chmodSync(FILES.events, 0o600);
      fs.rmSync(path.join(requests, `${id}.ask`), { force: true });
    }
  });
});

test('the watcher never says how it went: it counts as sent, and the founder is told', async () => {
  const b = both();
  const old = { ...times };
  Object.assign(times, { claimMs: 40, doneMs: 60, proofMs: 40 });
  try {
    const work = answer(b.kfupm.id);
    await until(waiting);
    const id = fs.readdirSync(requests).find((f) => f.endsWith('.ask'))!.replace('.ask', '');
    fs.renameSync(path.join(requests, `${id}.ask`), path.join(requests, `${id}.pressed`));
    const r = await work;
    assert.equal(r.sent, true);
    assert.match(act.readNotes().at(-1)!.text, /never learned how it went/);
    assert.equal(findEvent(b.kfupm.id).state, 'handled');
    fs.rmSync(path.join(requests, `${id}.pressed`));
  } finally {
    Object.assign(times, old);
  }
});

test('an outcome that cannot be written keeps nobody "busy"', async () => {
  const b = both();
  const row = { convId: b.kfupm.threadId!, unread: false, from: b.from, name: 'Dr Sara', subject: b.kfupm.subject, timeText: 'x', time: b.kfupm.shownAt!, preview: '', tab: null };
  fs.mkdirSync(requests, { recursive: true });
  fs.writeFileSync(path.join(requests, 'a-7.ask'), JSON.stringify({ id: 'a-7', at: new Date().toISOString(), pid: process.pid, event: b.kfupm.id, subject: b.kfupm.subject, text: TEXT }));
  fs.mkdirSync(path.join(requests, `a-7.done.${process.pid}.tmp`)); // stands for a full disk: this one write fails
  const old = { ...row, convId: 'old', time: '2026-01-01T00:00' };
  const form = { forms: 1, from: '', to: [], cc: [], bcc: [], subject: '', lines: [], links: [], quoteFrom: '', quoteText: '', send: true };
  const bench = {
    ...{ rows: [row, old], read: async () => [row, old], opens: () => undefined, idOf: (r: { convId: string }) => (r.convId === row.convId ? b.kfupm.id : '') },
    ...{ limited: (_: number, w: Promise<unknown>) => w, note: () => undefined, log: () => undefined },
    answer: async (job: { arm: () => void }) => (job.arm(), { sent: 'yes', form }),
  } as unknown as Bench;
  await serve(bench);
  fs.rmSync(path.join(requests, `a-7.done.${process.pid}.tmp`), { recursive: true });
  assert.deepEqual(fs.readdirSync(requests), []);
  assert.equal(sentLines().length, 1);
  assert.equal(findEvent(b.kfupm.id).state, 'handled');
});

test('at the watcher\'s start one bad old request does not keep the others', () => {
  const b = both();
  fs.mkdirSync(requests, { recursive: true });
  const pid = spawnSync('/usr/bin/true').pid; // whoever asked has ended
  for (const [id, event] of [['a-1', 'e-deadbeef'], ['a-2', b.kfupm.id]]) fs.writeFileSync(path.join(requests, `${id}.pressed`), JSON.stringify({ id, at: '', pid, event, subject: '', text: '' }));
  fs.writeFileSync(path.join(requests, 'a-3.pressed'), '{ half a li');
  const notes: string[] = [];
  recover({ note: (t) => void notes.push(t) });
  assert.deepEqual(fs.readdirSync(requests), []);
  assert.equal(findEvent(b.kfupm.id).state, 'handled');
  assert.ok(notes.some((t) => t.includes(b.from)));
});
