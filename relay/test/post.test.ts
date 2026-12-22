// Handing an answer to the watcher, without a browser: every way it can be interrupted, and that an answer never
// leaves twice. The page's part is replaced by a fake that walks through the same steps.
import './env.ts';
import { AGENT_NOTE } from '../src/gmail/send.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { FILES, HOME_DIR, config } from '../src/config.ts';
import { writeMode } from '../src/control.ts';
import { RelayError, describe } from '../src/errors.ts';
import { addEvent, eventId, findEvent, setEventState, type RelayEvent } from '../src/events.ts';
import { seams as net } from '../src/network.ts';
import type { AnswerJob, Answered } from '../src/outlook/answer.ts';
import type { FormRead } from '../src/outlook/compose.ts';
import type { PaneRead } from '../src/outlook/page.ts';
import { DRAFT_LEFT } from '../src/outlook/answer.ts';
import { askWatcher, inProgress, judgeForm, peopleOn, recover, refuseAll, serve, times, waiting, type Bench } from '../src/outlook/post.ts';
import { saveSnapshot } from '../src/outlook/thread.ts';
import { limits, napStep, outlookForever, seams, type TabRow } from '../src/outlook/watch.ts';
import { RUNNING, setControl, setKfupm, write } from './env.ts';

const DIR = path.join(HOME_DIR, 'kfupm-out');
const GMAIL = 'farah.example@gmail.com';
const ME = 's200000000@kfupm.edu.sa';
const TEXT = 'Dear Dr Noor,\n\nTuesday at 5 pm works, Riyadh time.\n\nThanks,\nFarah Example, Civil Engineering, KFUPM';
const MESSAGE = 'Dear Farah, happy to talk. Does Tuesday work for you?';

write('queue/send-queue.csv', 'qno,organisation,person,email,segment,subject,body,source_file\n');
write('queue/sent-log.csv', 'qno,email,result,time_riyadh,note\n');
setControl(RUNNING);
net.lookup = async () => ({});
Object.assign(times, { everyMs: 5 });
const standard = { ...times };
fs.mkdirSync(FILES.chromeProfile, { recursive: true });
fs.writeFileSync(path.join(FILES.chromeProfile, 'Local State'), '{}');

const old: TabRow = { convId: 'old', unread: false, from: 'news@example.com', name: 'News', subject: 'Old', timeText: 'x', time: '2026-12-21T09:00', preview: '', tab: null };
let n = 0;
/** A reply that waits, its row in the inbox and its saved message. */
function reply(): { event: RelayEvent; row: TabRow } {
  n++;
  const from = `noor${n}@uni.example.com`;
  const time = `2026-12-22T08:${String(n).padStart(2, '0')}`;
  const id = eventId('kfupm', `conv-${n}|${time}|${from}`); // as the watcher names it
  const event: RelayEvent = { id, at: new Date().toISOString(), channel: 'kfupm', kind: 'reply', from, name: 'Dr Noor', subject: 'RE: KFUPM student research', threadId: `conv-${n}`, uid: 0, messageId: null, receivedAt: new Date().toISOString(), shownAt: time, reason: 'test', inThread: true, state: 'new' };
  addEvent(event);
  saveSnapshot({ event: id, convId: event.threadId!, savedAt: event.at, from, name: 'Dr Noor', subject: event.subject, receivedAt: event.at, to: 'FARAH SAMPLE EXAMPLE', cc: '', text: MESSAGE, full: true });
  return { event, row: { convId: event.threadId!, unread: true, from, name: 'Dr Noor', subject: event.subject, timeText: time, time, preview: '', tab: null } };
}

const pane: PaneRead = { ok: true, subject: 'RE: KFUPM student research', from: '', to: '', cc: '', times: [], bodies: [MESSAGE] };
const formFor = (to: string, o: Partial<FormRead> = {}): FormRead => ({ forms: 1, from: ME, to: [{ name: 'Dr Noor', address: to }], cc: [{ name: '', address: GMAIL }], bcc: [], subject: 'Re: KFUPM student research', lines: [...TEXT.split('\n').filter(Boolean), AGENT_NOTE], links: [], quoteFrom: to, quoteText: MESSAGE, send: true, ...o });

/** The page's part: the same steps in the same order as answerLive, with places to interfere. */
function page(o: { form?: Partial<FormRead>; filled?: () => void; pressed?: () => void; end?: () => Promise<Answered> } = {}) {
  const seen = { pressed: 0 };
  const answer = async (job: AnswerJob): Promise<Answered> => {
    const form = formFor(job.row.from, o.form);
    job.before([], []);
    const not = job.opened(pane) ?? job.judge(form, pane);
    if (not) throw new RelayError('outlook_not_sent', `Not sent: ${not}.`);
    o.filled?.();
    if (!job.send) return { sent: 'no', form };
    job.lastCheck(form);
    job.arm();
    seen.pressed++;
    o.pressed?.();
    return o.end ? o.end() : { sent: 'yes', form };
  };
  return { answer, seen };
}

const notes: string[] = [];
const opened: string[] = [];
const bench = (rows: TabRow[], answer: Bench['answer'], o: Partial<Bench> = {}): Bench => ({ rows: [...rows, old], read: async () => [...rows, old], opens: (r) => opened.push(r.convId), answer, idOf: (r) => eventId('kfupm', `${r.convId}|${r.time}|${r.from}`), limited: (_, work) => work, note: (t) => notes.push(t), ...o });
const ask = (event: RelayEvent) => askWatcher({ event: event.id, subject: event.subject, text: TEXT }).then((value) => ({ value, code: '', message: '' }), (e) => ({ value: null, ...describe(e) }));
const until = async (what: () => boolean) => {
  for (let i = 0; !what(); i++) {
    if (i > 2500) throw new Error('it did not happen in time');
    await new Promise((r) => setTimeout(r, 2));
  }
};
const files = () => (fs.existsSync(DIR) ? fs.readdirSync(DIR) : []);
const sent = (id: string) => (fs.existsSync(FILES.sent) ? fs.readFileSync(FILES.sent, 'utf8') : '').split('\n').filter((l) => l.includes(id)).map((l) => JSON.parse(l) as Record<string, unknown>);

test.beforeEach(() => {
  writeMode('live');
  setKfupm({ send: true, emailsPer24h: 40 });
  setControl(RUNNING);
  notes.length = 0;
  opened.length = 0;
  Object.assign(times, standard);
});
test.afterEach(() => assert.deepEqual(files(), [], 'no request is left behind'));

test('an answer is sent once, written down by the watcher, and its message is given back as unread', async () => {
  const { event, row } = reply();
  const p = page();
  const outcome = ask(event);
  await until(waiting);
  await serve(bench([row], p.answer));
  assert.equal((await outcome).value!.sent, 'yes');
  assert.equal(p.seen.pressed, 1);
  assert.equal(findEvent(event.id).state, 'handled');
  assert.equal(sent(event.id).length, 1);
  assert.deepEqual(opened, [row.convId]);
  await serve(bench([row], p.answer)); // nothing waits any more
  assert.equal(p.seen.pressed, 1);
});

test('what changes while the form is filled still stops it: the dashboard, a new mark, the mode, the switch, another answer', async () => {
  const cases: [string, (event: RelayEvent) => void, string][] = [
    ['the dashboard', () => setControl(RUNNING.replace('RUNNING', 'PAUSED')), 'blocked'],
    ['the email channel', () => setControl(RUNNING.replace('Email: ON', 'Email: OFF')), 'blocked'],
    ['a mark', (e) => write('contacts.csv', `name,email,status\nx,${e.from},DO NOT CONTACT\n`), 'do_not_contact'],
    ['a table that cannot be read', () => write('contacts.csv', 'name,email,status\n"broken,a@b-co.example.com,x\n'), 'do_not_contact_unreadable'],
    ['the mode', () => writeMode('watch'), 'outlook_send_not_ready'],
    ['the switch, in the settings file', () => setKfupm({ send: false }), 'outlook_send_not_ready'],
    ['another answer', (e) => setEventState(e.id, 'handled', 'answered by someone else'), 'already_handled'],
    ['the limit', () => setKfupm({ emailsPer24h: 0 }), 'daily_limit'],
    ['the list of sent emails cannot be read', () => { fs.writeFileSync(FILES.sent, '', { flag: 'a' }); fs.chmodSync(FILES.sent, 0o000); }, 'sent_list_unreadable'],
  ];
  for (const [what, change, code] of cases) {
    const { event, row } = reply();
    const p = page({ filled: () => change(event) });
    const outcome = ask(event);
    await until(waiting);
    await serve(bench([row], p.answer));
    const r = await outcome;
    assert.ok(r.message, what);
    if (code !== 'do_not_contact_unreadable') assert.equal(r.code, code, what);
    assert.equal(p.seen.pressed, 0, what);
    if (fs.existsSync(FILES.sent)) fs.chmodSync(FILES.sent, 0o600);
    assert.equal(sent(event.id).length, 0, what);
    setControl(RUNNING);
    write('contacts.csv', 'name,email,status\n');
    writeMode('live');
    setKfupm({ send: true, emailsPer24h: 40 });
  }
});

test('a request whose writer is gone, or that is old, is not sent', async () => {
  for (const change of [{ pid: 99_999_999 }, { at: new Date(Date.now() - 10 * 60_000).toISOString() }]) {
    const { event, row } = reply();
    const p = page();
    fs.mkdirSync(DIR, { recursive: true });
    fs.writeFileSync(path.join(DIR, 'a-000000000001.ask'), JSON.stringify({ id: 'a-000000000001', at: new Date().toISOString(), pid: process.pid, event: event.id, subject: event.subject, text: TEXT, ...change }));
    await serve(bench([row], p.answer));
    assert.equal(p.seen.pressed, 0);
    assert.equal(findEvent(event.id).state, 'new');
    fs.rmSync(path.join(DIR, 'a-000000000001.done'), { force: true });
  }
});

test('a request nobody takes is taken back, and one that takes too long cannot be pressed any more', async () => {
  const first = reply();
  times.claimMs = 30;
  assert.equal((await ask(first.event)).code, 'outlook_busy');
  assert.equal(waiting(), false);
  // Taken by the watcher, but the page is slow: the writer gives up, and the click that comes later is refused.
  const { event, row } = reply();
  times.claimMs = 100_000;
  times.doneMs = 40;
  let filled = () => undefined as void;
  const slow = new Promise<void>((r) => (filled = r));
  const p = page();
  const outcome = ask(event);
  await until(waiting);
  const work = serve(bench([row], async (job) => {
    await slow;
    return p.answer(job);
  }));
  assert.equal((await outcome).code, 'outlook_busy');
  filled();
  await work;
  assert.equal(p.seen.pressed, 0);
  assert.equal(findEvent(event.id).state, 'new');
  fs.readdirSync(DIR).forEach((f) => fs.rmSync(path.join(DIR, f)));
});

test('the page breaks: before Send nothing was sent, after Send it counts as sent and the founder is told', async () => {
  const a = reply();
  const frozen = () => Promise.reject(new RelayError('outlook_unreadable', 'Outlook\'s page stopped answering.'));
  const before = page({ filled: () => { throw new RelayError('outlook_unreadable', 'Outlook\'s page stopped answering.'); } });
  let outcome = ask(a.event);
  await until(waiting);
  await assert.rejects(serve(bench([a.row], before.answer)), /stopped answering/); // the watcher starts the page again
  const r = await outcome;
  assert.equal(r.code, 'outlook_unreadable');
  assert.match(r.message, /may be left in Outlook's Drafts/);
  assert.equal(findEvent(a.event.id).state, 'new');
  assert.deepEqual(opened, [a.row.convId]); // still to be marked unread

  const b = reply();
  const after = page({ end: frozen });
  outcome = ask(b.event);
  await until(waiting);
  await serve(bench([b.row], after.answer));
  assert.equal((await outcome).value!.sent, 'unsure');
  assert.equal(findEvent(b.event.id).state, 'handled');
  assert.equal(sent(b.event.id)[0]!.unsure, true);
  assert.match(notes[0]!, /It will not send it again/);
});

test('the watcher stops in the middle: after the click it counts as sent, before it nothing was sent', async () => {
  for (const [stage, state] of [['work', 'new'], ['pressed', 'handled']] as const) {
    const { event } = reply();
    const outcome = ask(event);
    await until(waiting);
    const [name] = files();
    fs.renameSync(path.join(DIR, name!), path.join(DIR, name!.replace(/ask$/, stage)));
    recover({ note: (t) => notes.push(t) }); // the next watcher starts
    const r = await outcome;
    if (stage === 'work') assert.equal(r.code, 'outlook_not_sent');
    else assert.equal(r.value!.sent, 'unsure');
    assert.equal(findEvent(event.id).state, state);
    assert.equal(sent(event.id).length, stage === 'pressed' ? 1 : 0);
  }
  assert.equal(notes.length, 1);
});

test('a draft that could not be thrown away is told to the founder, whatever the reason it was not sent', async () => {
  const { event, row } = reply();
  const p = page({ filled: () => { throw new RelayError('do_not_contact', `Not sent: a new mark. ${DRAFT_LEFT}`); } });
  const outcome = ask(event);
  await until(waiting);
  await serve(bench([row], p.answer));
  assert.equal((await outcome).code, 'do_not_contact');
  assert.equal(notes.length, 1);
  assert.match(notes[0]!, new RegExp(`answer to ${event.from} [\\s\\S]*Delete it from Drafts`));
});

test('an answer that is on its way is known by its event, at every step', async () => {
  const { event, row } = reply();
  const seen: boolean[] = [];
  const p = page({ filled: () => { seen.push(inProgress(event.id)); }, pressed: () => { seen.push(inProgress(event.id)); } });
  const outcome = ask(event);
  await until(waiting);
  seen.push(inProgress(event.id), inProgress('e-00000000'));
  await serve(bench([row], p.answer));
  assert.deepEqual(seen, [true, false, true, true]);
  await outcome;
  assert.equal(inProgress(event.id), false);
});

test('what could not be written down after Send is told to the founder, and never looks like an answer that was not sent', async () => {
  const { event, row } = reply();
  const p = page({ pressed: () => { fs.chmodSync(FILES.sent, 0o400); } });
  const outcome = ask(event);
  await until(waiting);
  await serve(bench([row], p.answer));
  fs.chmodSync(FILES.sent, 0o600);
  assert.equal((await outcome).value!.sent, 'yes');
  assert.equal(findEvent(event.id).state, 'handled');
  assert.match(notes[0]!, /could not write down the list of sent emails/);
});

test('the form has to be right in every part', () => {
  const to = 'noor@uni.example.com';
  // The message shows Sara with an address, and Omar with his name alone.
  const people = peopleOn({ to: 'FARAH SAMPLE EXAMPLE; Sara Ali', cc: 'Omar Said', people: [{ name: 'FARAH SAMPLE EXAMPLE', address: ME }, { name: 'Sara Ali', address: 'sara@uni.example.com' }] });
  assert.deepEqual(people.at(-1), { name: 'Omar Said', address: '' });
  assert.equal(people.length, 3);
  const want = { to, copy: GMAIL, subject: 'RE: KFUPM student research', lines: [...TEXT.split('\n'), '', AGENT_NOTE], message: MESSAGE, people };
  assert.equal(judgeForm(formFor(to), want), null);
  assert.equal(judgeForm(formFor(to, { cc: [{ name: '', address: GMAIL }, { name: 'S. Ali', address: 'sara@uni.example.com' }, { name: 'Omar Said', address: 'omar@uni.example.com' }] }), want), null);
  assert.equal(judgeForm(formFor(to, { to: [{ name: '', address: to }, { name: '', address: GMAIL }], cc: [] }), want), null);
  const wrong: [Partial<FormRead>, RegExp][] = [
    [{ forms: 2 }, /2 answer forms/],
    [{ send: false }, /no Send button/],
    [{ from: 'other@uni.example.com' }, /sends from other@/],
    [{ from: '' }, /cannot be read/],
    [{ bcc: [{ name: '', address: 'x@y-co.example.com' }] }, /Bcc/],
    [{ to: [{ name: 'Dr Noor', address: '' }] }, /no address, or more than one, for Dr Noor/],
    [{ cc: [{ name: '', address: GMAIL }, { name: 'Dr Noor', address: 'stranger@evil.example' }] }, /stranger@evil.example is on the form but is not shown on their message/],
    [{ cc: [{ name: '', address: GMAIL }, { name: 'Sara Ali', address: 'other@else-org.example.com' }] }, /other@else-org.example.com is on the form but is not shown/],
    [{ to: [{ name: '', address: 'someone@else-org.example.com' }] }, /not addressed to noor@uni/],
    [{ to: [] }, /to nobody/],
    [{ cc: [] }, /both of your addresses/],
    [{ subject: 'RE: Another thing' }, /subject is/],
    [{ lines: ['Dear Dr Noor,'] }, /not the answer/],
    [{ lines: [...formFor(to).lines, 'FARAH SAMPLE EXAMPLE'] }, /not the answer/],
    [{ lines: TEXT.split('\n').filter(Boolean) }, /not the answer/],
    [{ links: ['https://evil.example/x'] }, /somewhere else/],
    [{ quoteFrom: 'other@uni.example.com' }, /answers a message from other@/],
    [{ quoteText: 'Another message altogether.' }, /quotes another message/],
  ];
  for (const [change, why] of wrong) assert.match(judgeForm(formFor(to, change), want) ?? 'nothing wrong', why);
  assert.match(judgeForm(formFor(to), { ...want, message: '' }) ?? '', /no text/);
});

test('a test email goes to the founder\'s own two addresses only, and never to an event', async () => {
  const gmailRow: TabRow = { ...old, convId: 'own', from: GMAIL, subject: 'Relay test 1', time: '2026-12-22T09:00', unread: false };
  const own = { to: [{ name: '', address: GMAIL }], cc: [{ name: '', address: ME }], subject: 'Re: Relay test 1', quoteFrom: GMAIL };
  const run = async (o: Parameters<typeof askWatcher>[0], form: Partial<FormRead>) => {
    const p = page({ form });
    const outcome = askWatcher(o).then((value) => ({ value, message: '' }), (e) => ({ value: null, message: describe(e).message }));
    await until(waiting);
    await serve(bench([gmailRow], p.answer));
    return { ...(await outcome), pressed: p.seen.pressed };
  };
  writeMode('watch'); // a test may be sent in watch mode
  const ok = await run({ event: '', subject: 'Relay test 1', text: TEXT, test: 'send' }, own);
  assert.deepEqual([ok.value?.sent, ok.pressed], ['yes', 1]);
  const stranger = await run({ event: '', subject: 'Relay test 1', text: TEXT, test: 'send' }, { ...own, cc: [...own.cc, { name: '', address: 'noor@uni.example.com' }] });
  assert.match(stranger.message, /own two addresses only/);
  const other = await run({ event: '', subject: 'Relay test 2', text: TEXT, test: 'send' }, own);
  assert.match(other.message, /not in the KFUPM inbox yet/);
  const { event } = reply();
  const real = await run({ event: event.id, subject: event.subject, text: TEXT, test: 'send' }, {});
  assert.match(real.message, /own addresses only/);
  assert.equal(stranger.pressed + other.pressed + real.pressed, 0);
});

test('the watcher sends right after a look, ends its wait for an answer, and refuses at once while Outlook is signed out', async () => {
  const { event, row } = reply();
  const p = page();
  let signedOut = false;
  let rows: TabRow[] = [old];
  seams.open = async () => {
    if (signedOut) throw new RelayError('outlook_sign_in', 'Outlook asks for a sign-in.');
    return { read: async () => rows, capture: async () => pane, unreadAgain: async () => [], answer: p.answer, close: async () => undefined };
  };
  limits.openMs = 60_000;
  napStep.ms = 5;
  const realSleep = seams.sleep;
  const stopped = new Error('stop');
  let end = false;
  seams.sleep = async (ms) => {
    if (end) throw stopped;
    // The real wait, which ends by itself when an answer waits. Cut from a minute to six seconds, so that nothing of
    // it is left running for long after the test; an answer that had to wait for its end would still be seen below.
    await Promise.race([realSleep(Math.min(ms, 6_000)), until(() => end)]).catch(() => undefined);
    if (end) throw stopped;
  };
  config().kfupm!.pollSeconds = 60;
  const loop = outlookForever({ note: (t) => notes.push(t) }).catch((e) => e);
  try {
    await new Promise((r) => setTimeout(r, 50)); // the first look is over; the next one is a minute away
    rows = [row, old];
    const started = Date.now();
    assert.equal((await ask(event)).value?.sent, 'yes');
    assert.ok(Date.now() - started < 5_000, 'it did not wait for the minute to pass');
    signedOut = true;
    const refusedAt = Date.now();
    const refused = await ask(reply().event);
    assert.match(refused.message, /needs your sign-in/);
    const later = await ask(reply().event); // the loop is in its wait now
    assert.match(later.message, /needs your sign-in/);
    assert.ok(Date.now() - refusedAt < 5_000);
    assert.equal(p.seen.pressed, 1);
  } finally {
    end = true;
    refuseAll('the end of the test');
  }
  assert.equal(await loop, stopped);
  seams.sleep = realSleep;
});
