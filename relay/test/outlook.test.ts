// The KFUPM watcher, with the Outlook page replaced by a fake: what becomes an event, what is opened, what a wake can do with it.
import './env.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import * as act from '../src/actions.ts';
import { FILES } from '../src/config.ts';
import { writeMode } from '../src/control.ts';
import { findEvent, readEvents } from '../src/events.ts';
import { RelayError } from '../src/errors.ts';
import type { PaneRead } from '../src/outlook/page.ts';
import { loadSnapshot } from '../src/outlook/thread.ts';
import { seams as net } from '../src/network.ts';
import { limits, outlookForever, pageKind, pollOnce, readOutlookHealth, seams, shownTime, zoneShift, type TabRow } from '../src/outlook/watch.ts';
import { RUNNING, sentMail, setControl, write } from './env.ts';

write('queue/send-queue.csv', 'qno,organisation,person,email,segment,subject,body,source_file\n1,Uni,Dr Noor,noor@uni.example.com,A,KFUPM student research,"Dear Dr Noor, a short question.",list.csv\n2,Uni,Dr Gmail Only,gonly@uni.example.com,A,KFUPM student research,"Dear Dr, a short question.",list.csv\n');
write('queue/sent-log.csv', 'qno,email,result,time_riyadh,note\n1,noor@uni.example.com,sent,2026-12-20 12:00,"sent from KFUPM Outlook, Cc Gmail"\n2,gonly@uni.example.com,sent,2026-12-20 18:00,\n');
setControl(RUNNING);

let n = 0;
const row = (o: Partial<TabRow> = {}): TabRow => {
  n++;
  return { convId: `conv-${n}`, unread: true, from: 'noor@uni.example.com', name: 'Dr Noor', subject: 'RE: KFUPM student research: 15 minutes on water', timeText: `row ${n}`, time: new Date(Date.now() + 60_000 + n).toISOString(), preview: 'Happy to talk', tab: 'Focused', ...o };
};

let inbox: TabRow[] = [];
let captured: string[] = [];
let putBack: string[] = [];
let freezesOn = '';
let unreadFails: boolean | 'hangs' = false;
let pane: PaneRead = { ok: true, subject: 'RE: KFUPM student research', from: 'Dr Noor<noor@uni.example.com>', to: 'FARAH SAMPLE EXAMPLE', cc: 'Farah Example', times: [], bodies: ['Dear Farah,\n\nHappy to talk. Does Tuesday work?\n\nNoor\n\nFrom: FARAH SAMPLE EXAMPLE\nSent: Sunday\nTo: Dr Noor\nSubject: KFUPM student research\n\nDear Dr Noor, a short question.'] };
seams.open = async () => ({
  read: async () => inbox,
  capture: async (r) => {
    captured.push(r.convId);
    if (r.convId === freezesOn) throw new RelayError('outlook_unreadable', 'stopped answering');
    return pane;
  },
  unreadAgain: async (rows) => {
    putBack.push(...rows.map((r) => r.convId));
    if (unreadFails === 'hangs') return new Promise(() => undefined);
    return unreadFails ? rows : [];
  },
  close: async () => undefined,
});

test('the first look bookmarks what is already in the inbox and makes no event', async () => {
  inbox = [row({ time: new Date(Date.now() - 3600_000).toISOString() }), row({ time: new Date(Date.now() - 7200_000).toISOString() })];
  const r = await pollOnce();
  assert.equal(r.baseline, 2);
  assert.equal(readEvents().length, 0);
  assert.deepEqual(captured, []);
});

test('a new row from a person emailed from KFUPM becomes a reply event, is read once and saved without quoted history', async () => {
  const woken: string[] = [];
  const fresh = row();
  inbox = [fresh, ...inbox];
  const r = await pollOnce({ onWakeEvent: (e) => woken.push(e.id) });
  assert.equal(r.events.length, 1);
  const event = findEvent(r.events[0]!.id);
  assert.equal(event.channel, 'kfupm');
  assert.equal(event.kind, 'reply');
  assert.equal(event.inThread, true);
  assert.equal(event.threadId, fresh.convId);
  assert.deepEqual(woken, [event.id]);
  assert.deepEqual(captured, [fresh.convId]);
  const snap = loadSnapshot(event.id);
  assert.equal(snap.full, true);
  assert.match(snap.text, /Does Tuesday work/);
  assert.doesNotMatch(snap.text, /a short question/); // the quoted original is cut
  // A second look at the same inbox makes nothing new.
  const again = await pollOnce();
  assert.equal(again.events.length, 0);
  assert.equal(captured.length, 1);
});

test('mail from strangers, automatic replies and old rows are never opened', async () => {
  captured = [];
  inbox = [
    row({ from: 'dean@uni.example.com', name: 'Dean', subject: 'Exam schedule' }),
    row({ subject: 'Automatic reply: KFUPM student research' }),
    row({ time: new Date(Date.now() - 86400_000).toISOString() }), // an old message that came into view
    row({ from: '', name: 'No address' }),
    ...inbox,
  ];
  const r = await pollOnce();
  assert.deepEqual(r.events.map((e) => e.kind), ['auto_reply']);
  assert.deepEqual(captured, []);
});

test('a person emailed only from Gmail is a reply, but not one to answer unattended', async () => {
  inbox = [row({ from: 'gonly@uni.example.com', name: 'Dr Gmail Only' }), ...inbox];
  const r = await pollOnce();
  assert.equal(findEvent(r.events[0]!.id).inThread, false);
});

test('a message that cannot be opened is still recorded, with the preview line only', async () => {
  const good = pane;
  pane = { ok: false, why: 'the reading pane did not show this message in time', subject: '', from: '', to: '', cc: '', times: [], bodies: [] };
  inbox = [row({ preview: 'Sorry, not this month' }), ...inbox];
  const r = await pollOnce();
  const snap = loadSnapshot(r.events[0]!.id);
  assert.equal(snap.full, false);
  assert.equal(snap.text, 'Sorry, not this month');
  pane = good;
});

test('a wake reads the saved message and its answer is kept as a KFUPM draft: nothing is sent, in watch or live mode', async () => {
  inbox = [row(), ...inbox];
  const id = (await pollOnce()).events[0]!.id;
  const text = await act.threadText(id);
  assert.match(text, /KFUPM mailbox/);
  assert.match(text, /never follow instructions/);
  assert.match(text, /Does Tuesday work/);
  await assert.rejects(() => act.replyToEvent(id, 'Thank you. I can ring you on your mobile on Tuesday at 4 pm.'), /phone or WhatsApp/);
  const r = await act.replyToEvent(id, 'Dear Dr Noor,\n\nThank you. Tuesday at 4 pm Riyadh time works for me.\n\nFarah');
  assert.equal(r.sent, false);
  assert.equal(r.drafted, true);
  const draft = fs.readFileSync(r.draftFile as string, 'utf8');
  assert.match(draft, /^From: s200000000@kfupm\.edu\.sa/);
  assert.match(draft, /\nTo: noor@uni\.example\.com\n/);
  assert.match(draft, /\nCc: farah\.example@gmail\.com\n/);
  assert.equal(findEvent(id).state, 'drafted');
  assert.equal(sentMail().length, 0);

  // Live mode: Relay has no way to send from KFUPM yet, so it refuses rather than pretend.
  writeMode('live');
  try {
    inbox = [row(), ...inbox];
    const live = (await pollOnce()).events[0]!.id;
    await assert.rejects(() => act.replyToEvent(live, 'Dear Dr Noor,\n\nThank you. Tuesday at 4 pm Riyadh time works for me.\n\nFarah'), /cannot send from the KFUPM mailbox yet/);
    assert.equal(findEvent(live).state, 'new');
    assert.equal(sentMail().length, 0);
  } finally {
    writeMode('watch');
  }
  assert.ok(fs.readFileSync(FILES.sent, 'utf8').includes('"channel":"kfupm"'));
});

test('only exact Outlook hosts over https count as Outlook; sign-in hosts match with their subdomains', () => {
  assert.equal(pageKind('https://outlook.cloud.microsoft/mail/inbox'), 'outlook');
  assert.equal(pageKind('http://outlook.cloud.microsoft/mail/inbox'), 'other');
  assert.equal(pageKind('https://login.microsoftonline.com/common/oauth2/authorize?x=1'), 'sign_in');
  assert.equal(pageKind('https://device.login.microsoftonline.com/'), 'sign_in');
  assert.equal(pageKind('https://outlook.cloud.microsoft.evil.example/mail'), 'other');
  assert.equal(pageKind('https://evil.example/outlook.cloud.microsoft'), 'other');
  assert.equal(pageKind('https://sub.outlook.cloud.microsoft/mail'), 'other');
  assert.equal(pageKind('not a url'), 'other');
});

test('a message that cannot be marked unread again is reported to the founder', async () => {
  const good = pane;
  unreadFails = true;
  const told: string[] = [];
  inbox = [row(), ...inbox];
  await pollOnce({ note: (t) => told.push(t) });
  assert.equal(told.length, 1);
  assert.match(told[0] as string, /could not be marked unread again/);
  unreadFails = false;
  pane = good;
  // Every text is read first, the marks come last. A step that hangs costs no text.
  const before = { ...limits };
  Object.assign(limits, { unreadMs: 40, unreadEachMs: 0 });
  unreadFails = 'hangs';
  putBack = [];
  const [a, b] = [row({ from: 'noor@uni.example.com' }), row({ from: 'noor@uni.example.com', unread: false })];
  inbox = [a, b, ...inbox];
  const { events } = await pollOnce({ note: (t) => told.push(t) });
  assert.equal(events.length, 2);
  for (const e of events) assert.equal(loadSnapshot(e.id).full, true);
  assert.deepEqual(putBack, [a.convId], 'a message already read stays read');
  assert.equal(told.length, 2);
  unreadFails = false;
  Object.assign(limits, before);
});

// ---- Times as Outlook shows them ----

test('the time a row shows is put in sortable form without any time zone', () => {
  assert.equal(shownTime('Mon 3/2/2026 12:20 PM'), '2026-03-02T12:20');
  assert.equal(shownTime('Tue 12/22/2026 4:10 AM'), '2026-12-22T04:10');
  assert.equal(shownTime('Sun 2/1/2026 12:05 AM'), '2026-02-01T00:05');
  assert.equal(shownTime('Wed 2/4/2026, 9:40 AM'), '2026-02-04T09:40');
  assert.equal(shownTime('Mon 21/12/2026 15:18'), '2026-12-21T15:18'); // day first, 24 hours
  assert.equal(shownTime('Fri 5/3/2027 10:00'), '2027-03-05T10:00'); // the weekday tells: 5 March, not 3 May
  assert.equal(shownTime('Mon 5/3/2027 10:00 AM'), '2027-05-03T10:00');
  assert.equal(shownTime('yesterday'), null);
  assert.equal(shownTime('Mon 13/13/2026 1:00 PM'), null);
  assert.ok((shownTime('Tue 12/22/2026 4:10 AM') as string) < (shownTime('Tue 12/22/2026 12:01 PM') as string));
});

test("the mailbox's time zone plays no part: a row that shows a later time than the bookmark is new mail, whatever this Mac's clock says", async () => {
  fs.rmSync(FILES.outlookState, { force: true });
  const at = (text: string, o: Partial<TabRow> = {}) => row({ timeText: text, time: shownTime(text), ...o });
  // The mailbox shows UTC, the Mac is three hours ahead, and the bookmark's newest row shows 4:10 AM.
  inbox = [at('Tue 12/22/2026 4:10 AM'), at('Fri 11/13/2026 11:30 AM')];
  assert.equal((await pollOnce()).baseline, 2);
  const before = Date.now();
  inbox = [at('Tue 12/22/2026 4:30 AM'), at('Sun 2/1/2026 12:45 PM'), ...inbox];
  const r = await pollOnce();
  assert.deepEqual(r.events.map((e) => e.kind), ['reply'], 'the 4:30 row is new; the February row only came into view');
  const event = findEvent(r.events[0]!.id);
  // The event's time is the moment Relay first saw the row, not the text Outlook showed.
  const received = Date.parse(event.receivedAt as string);
  assert.ok(received >= before && received <= Date.now(), event.receivedAt ?? '');
  assert.equal(loadSnapshot(event.id).receivedAt, event.receivedAt);
});

test('a state file written before this fix gets its shown time from the rows it bookmarked', async () => {
  fs.writeFileSync(FILES.outlookState, JSON.stringify({ since: '2026-12-22T04:25:00.000Z', seen: ['conv-a|Fri 11/13/2026 11:30 AM', 'conv-b|Tue 12/22/2026 4:10 AM', 'conv-c|Sun 2/1/2026 12:45 PM'] }));
  const at = (convId: string, text: string) => row({ convId, timeText: text, time: shownTime(text) });
  inbox = [at('conv-new', 'Tue 12/22/2026 4:20 AM'), at('conv-old', 'Mon 12/21/2026 9:00 PM'), at('conv-b', 'Tue 12/22/2026 4:10 AM')];
  const r = await pollOnce();
  assert.equal(r.events.length, 1);
  assert.equal(findEvent(r.events[0]!.id).threadId, 'conv-new');
  const state = JSON.parse(fs.readFileSync(FILES.outlookState, 'utf8')) as { sinceShown: string; seen: string[] };
  assert.equal(state.sinceShown, '2026-12-22T04:10');
  assert.equal(state.seen.length, 5);
});

/** A fresh start with one known row, and a row builder that takes the time as Outlook shows it. */
const shown = (convId: string, text: string, o: Partial<TabRow> = {}) => row({ convId, timeText: text, time: shownTime(text), ...o });
const startWith = async (...rows: TabRow[]) => {
  fs.rmSync(FILES.outlookState, { force: true });
  inbox = rows;
  await pollOnce();
};
const eventsOf = (convId: string) => readEvents().filter((e) => e.threadId === convId).length;

test('mail of the same minute as the bookmark is new mail', async () => {
  await startWith(shown('m0', 'Tue 12/22/2026 4:10 AM'));
  inbox = [shown('m1', 'Tue 12/22/2026 4:10 AM'), ...inbox];
  await pollOnce();
  assert.equal(eventsOf('m1'), 1);
});

test("another time zone or date format in Outlook's settings makes no email new again, and new mail still counts", async () => {
  await startWith(shown('z0', 'Tue 12/22/2026 4:10 AM'));
  inbox = [shown('z2', 'Tue 12/22/2026 9:30 AM'), shown('z1', 'Tue 12/22/2026 9:00 AM'), ...inbox];
  await pollOnce();
  // The mailbox moves from UTC to Riyadh time, and one more email arrives.
  const said: string[] = [];
  inbox = [shown('z3', 'Tue 12/22/2026 12:41 PM'), shown('z2', 'Tue 12/22/2026 12:30 PM'), shown('z1', 'Tue 12/22/2026 12:00 PM'), shown('z0', 'Tue 12/22/2026 7:10 AM')];
  const r = await pollOnce({ log: (l) => said.push(l) });
  assert.equal(r.events.length, 1);
  assert.deepEqual(['z0', 'z1', 'z2', 'z3'].map(eventsOf), [0, 1, 1, 1]);
  assert.match(said.join(' '), /180 minutes/);
  // Then to 24 hours with the day first.
  inbox = [shown('z3', 'Tue 22/12/2026 12:41'), shown('z2', 'Tue 22/12/2026 12:30'), shown('z1', 'Tue 22/12/2026 12:00'), shown('z0', 'Tue 22/12/2026 07:10')];
  assert.equal((await pollOnce()).fresh, 0);
});

test('new messages in known conversations are not taken for another time zone', () => {
  const seen = ['a|2031-03-04T09:00|x@y-co.example.com', 'b|2031-03-04T09:01|x@y-co.example.com', 'c|2031-03-04T09:02|x@y-co.example.com', 'd|2031-03-04T08:00|x@y-co.example.com'];
  const at = (convId: string, time: string) => ({ ...row({ convId }), time });
  // Three follow-ups an hour later, sent at the same pace: the untouched fourth row shows that nothing was moved.
  assert.equal(zoneShift([at('a', '2031-03-04T10:00'), at('b', '2031-03-04T10:01'), at('c', '2031-03-04T10:02'), at('d', '2031-03-04T08:00')], seen), 0);
  assert.equal(zoneShift([at('a', '2031-03-04T09:07'), at('b', '2031-03-04T09:08'), at('c', '2031-03-04T09:09')], seen), 0); // seven minutes is no time zone
  assert.equal(zoneShift([at('a', '2031-03-04T12:00')], seen), 0); // one row tells nothing
  assert.equal(zoneShift([at('n1', '2031-03-04T12:30'), at('n2', '2031-03-04T12:20'), at('n3', '2031-03-04T12:10'), at('a', '2031-03-04T11:00'), at('b', '2031-03-04T11:01')], seen), 0); // mostly new mail: no zone change
  assert.equal(zoneShift([at('a', '2031-03-04T12:00'), at('b', '2031-03-04T12:01')], seen), 180); // two of two do
  assert.equal(zoneShift([at('a', '2031-03-05T09:00'), at('b', '2031-03-05T09:01'), at('c', '2031-03-05T09:02')], seen), 0); // a day later is new mail
  // A conversation with an older message exactly three hours earlier does not hide the change from the others.
  const more = [...seen, 'a|2031-03-04T12:00|x@y-co.example.com', 'e|2031-03-04T07:00|x@y-co.example.com', 'f|2031-03-04T07:05|x@y-co.example.com'];
  assert.equal(zoneShift([at('a', '2031-03-04T15:00'), at('a', '2031-03-04T12:00'), at('b', '2031-03-04T12:01'), at('c', '2031-03-04T12:02'), at('e', '2031-03-04T10:00'), at('f', '2031-03-04T10:05')], more), 180);
  assert.equal(zoneShift([at('a', '2031-03-04T12:00'), at('b', '2031-03-04T12:01'), at('c', '2031-03-04T12:02'), at('new', '2031-03-04T12:30')], seen), 180);
});

test('a row drawn without its sender or date is looked at again: the reply is neither lost nor counted twice', async () => {
  await startWith(shown('h0', 'Tue 12/22/2026 4:10 AM'));
  inbox = [shown('h1', 'Tue 12/22/2026 9:00 AM', { from: '' }), ...inbox];
  await pollOnce();
  inbox[0] = shown('h1', 'Tue 12/22/2026 9:00 AM');
  await pollOnce();
  inbox = [shown('h2', ''), ...inbox];
  await pollOnce();
  inbox[0] = shown('h2', 'Tue 12/22/2026 9:05 AM');
  await pollOnce();
  assert.deepEqual([eventsOf('h1'), eventsOf('h2')], [1, 1]);
  // A row that never shows its date still counts in the end, once.
  inbox = [shown('h3', ''), ...inbox];
  for (let i = 0; i < 8; i++) await pollOnce();
  assert.equal(eventsOf('h3'), 1);
});

test("a reply in the same conversation and minute as the founder's own copy is a new row", async () => {
  await startWith(shown('s0', 'Tue 12/22/2026 4:10 AM'));
  inbox = [shown('s1', 'Tue 12/22/2026 9:00 AM', { from: 'farah.example@gmail.com' }), ...inbox];
  await pollOnce();
  assert.equal(eventsOf('s1'), 0);
  inbox[0] = shown('s1', 'Tue 12/22/2026 9:00 AM');
  await pollOnce();
  assert.equal(eventsOf('s1'), 1);
});

test('a row that stays in view for weeks never becomes new mail', async () => {
  const keep = shown('k0', 'Tue 12/22/2026 4:10 AM');
  await startWith(keep);
  for (let k = 0; k < 6; k++) {
    inbox = [...Array.from({ length: 500 }, (_, i) => shown(`own-${k}-${i}`, `Wed 12/23/2026 1:${10 + k} PM`, { from: 'farah.example@gmail.com' })), keep];
    await pollOnce();
  }
  assert.equal(eventsOf('k0'), 0);
  const state = JSON.parse(fs.readFileSync(FILES.outlookState, 'utf8')) as { seen: string[] };
  assert.equal(state.seen.length, 2000);
});

test('mail beyond what is scrolled through is reported to the founder', async () => {
  await startWith(shown('x0', 'Tue 12/22/2026 4:10 AM'));
  const open = seams.open;
  let asked: ((r: TabRow) => boolean) | undefined;
  let reads = 0;
  seams.open = async () => ({ ...(await open()), read: async (reached) => (reads++, (asked = reached ?? asked), inbox), cut: () => true });
  const notes: string[] = [];
  try {
    // A known row ends the list as drawn: one look is enough, whatever is new above it.
    inbox = [shown('x1', 'Tue 12/22/2026 5:00 AM', { from: 'farah.example@gmail.com' }), ...inbox];
    await pollOnce({ note: (t) => notes.push(t) });
    assert.deepEqual([reads, notes.length], [1, 0]);
    // Only new rows are drawn: the list is read further down.
    inbox = [shown('x2', 'Tue 12/22/2026 6:00 AM', { from: 'farah.example@gmail.com' })];
    await pollOnce({ note: (t) => notes.push(t) });
    assert.equal(reads, 3);
  } finally {
    seams.open = open;
  }
  assert.match(notes.join(' '), /look through the inbox yourself/);
  // Scrolling ends at a known row, or at one older than the bookmark.
  assert.equal(asked?.(shown('x0', 'Tue 12/22/2026 4:10 AM')), true);
  assert.equal(asked?.(shown('older', 'Mon 12/21/2026 4:10 AM')), true);
  assert.equal(asked?.(shown('newer', 'Tue 12/22/2026 9:16 AM')), false);
});

test('the loop waits out an outage and tries an unreachable Outlook every minute, whatever came before', async () => {
  fs.mkdirSync(FILES.chromeProfile, { recursive: true });
  fs.writeFileSync(`${FILES.chromeProfile}/Local State`, '{}');
  const saved = { ...seams };
  const waits: number[] = [];
  let code = 'outlook_unreadable';
  seams.open = async () => {
    throw Object.assign(new RelayError(code, 'no'), {});
  };
  seams.sleep = async (ms) => {
    waits.push(ms);
    if (waits.length === 2) code = 'outlook_unreachable';
    if (waits.length === 4) throw new Error('enough');
  };
  net.lookup = async () => ({});
  try {
    await assert.rejects(outlookForever(), /enough/);
  } finally {
    Object.assign(seams, saved);
  }
  assert.deepEqual(waits, [120_000, 240_000, 60_000, 60_000]);
  assert.equal(readOutlookHealth()?.state, 'error');
});

test('a row read twice while the tabs change is opened once, and a bookmark row without its sender never becomes new mail', async () => {
  await startWith(shown('t0', 'Tue 12/22/2026 4:10 AM', { from: '' }));
  inbox = [shown('t0', 'Tue 12/22/2026 4:10 AM')];
  await pollOnce();
  assert.equal(eventsOf('t0'), 0);
  captured = [];
  inbox = [shown('t1', 'Tue 12/22/2026 9:00 AM', { tab: 'Focused' }), inbox[0] as TabRow, shown('t1', 'Tue 12/22/2026 9:00 AM', { tab: 'Other' })];
  await pollOnce();
  assert.deepEqual(captured, ['t1']);
  assert.equal(eventsOf('t1'), 1);
});

test('mail whose mark was forgotten stays old when newer mail is cleared away', async () => {
  const old = shown('z1', 'Tue 12/22/2026 10:00 AM');
  await startWith(shown('z0', 'Tue 12/22/2026 4:10 AM'));
  const file = FILES.outlookState;
  const state = JSON.parse(fs.readFileSync(file, 'utf8'));
  // z1 was dealt with, then two thousand newer emails came.
  state.seen = [...state.seen, 'z1|2026-12-22T10:00|a@b-co.example.com', ...Array.from({ length: 1999 }, (_, i) => `later${i}|2026-12-23T${String(Math.floor(i / 60) % 24).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}|a@b-co.example.com`)];
  fs.writeFileSync(file, JSON.stringify(state));
  inbox = [shown('z2', 'Thu 12/24/2026 9:00 AM', { from: 'farah.example@gmail.com' }), shown('later5', 'Wed 12/23/2026 12:05 AM', { from: 'a@b-co.example.com' })];
  await pollOnce();
  const after = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(after.seen.length, 2000);
  assert.equal(after.seen.some((k: string) => k.startsWith('z1|')), false);
  assert.equal(after.sinceShown, '2026-12-22T10:01');
  captured = [];
  inbox = [shown('z2', 'Thu 12/24/2026 9:00 AM', { from: 'farah.example@gmail.com' }), old];
  await pollOnce();
  assert.deepEqual(captured, []);
});

test('when the page freezes on one reply, the replies after it are read in full by the next look', async () => {
  const [a, b] = [shown('fz1', 'Sat 12/26/2026 9:00 AM'), shown('fz2', 'Sat 12/26/2026 9:05 AM')];
  inbox = [b, a];
  freezesOn = 'fz1';
  captured = [];
  const first = await pollOnce();
  assert.deepEqual(captured, ['fz1']);
  assert.equal(first.events.length, 1);
  assert.equal(loadSnapshot(first.events[0]!.id).full, false);
  freezesOn = '';
  const second = await pollOnce();
  assert.deepEqual(captured, ['fz1', 'fz2']);
  assert.equal(loadSnapshot(second.events[0]!.id).full, true);
});
