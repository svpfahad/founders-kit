// Shared by the tests of answering from KFUPM Outlook: a fake inbox with old mail in it, live mode with sending
// switched on, and one new person per test (Relay writes at most three answers to one person in 24 hours).
import './env.ts';
import { AGENT_NOTE } from '../src/gmail/send.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import * as browser from '../src/browser.ts';
import { FILES } from '../src/config.ts';
import { writeMode } from '../src/control.ts';
import { describe } from '../src/errors.ts';
import { findEvent } from '../src/events.ts';
import { waiting } from '../src/outlook/post.ts';
import { pollOnce } from '../src/outlook/watch.ts';
import { GMAIL, ME, refresh, server, strays, useFakeOutlook, type Mail, type Person } from './fake-outlook.ts';
import { RUNNING, sentMail, setControl, setKfupm, write } from './env.ts';

const PEOPLE: Person[] = Array.from({ length: 12 }, (_, i) => ({ name: `Dr Noor ${'ABCDEFGHIJKL'[i]}lami`, address: `noor${i}@uni.example.com` }));
export const SAMI: Person = { name: 'Sami Omar Idris', address: 'sami.idris@uni.example.com', directory: true };

export const TEXT = `Dear Dr Noor,

That's great, thank you. Would "Tuesday" at 5 pm work, Riyadh time?

Here is the link: https://meet.google.com/abc-defg-hij.

Thanks,
Farah Example, Civil Engineering, KFUPM`;
/** As it leaves: the text, and the line Relay adds under it. */
export const LINES = [...TEXT.split('\n').filter(Boolean), AGENT_NOTE];

/** The person of the test that runs now. */
export const now = { person: PEOPLE[0] as Person };
export const notes: string[] = [];
export const log: string[] = [];

let n = 0;
/** A new message in the inbox, one minute after the one before. */
export function arrives(o: Partial<Mail> = {}): Mail {
  n++;
  const mail: Mail = { conv: `conv-${n}`, time: `Tue 12/22/2026 8:${String(n).padStart(2, '0')} AM`, from: now.person, to: [ME], cc: [GMAIL], subject: 'RE: KFUPM student research', body: `Dear Farah, happy to talk. Does Tuesday work? This is message ${n}.\n\nNoor`, unread: true, tab: 'Focused', ...o };
  server.inbox.unshift(mail);
  return mail;
}

/** Lets the watcher see the message, and returns its event. */
export async function eventOf(mail: Mail): Promise<string> {
  await refresh();
  const r = await pollOnce();
  assert.equal(r.events.length, 1, 'the message became one event');
  assert.equal(findEvent(r.events[0]!.id).threadId, mail.conv);
  return r.events[0]!.id;
}

/** Asks for an answer and lets the watcher look once: how a real answer goes out. */
export async function answers(work: Promise<unknown>): Promise<{ value?: any; code?: string; message?: string }> {
  let over = false;
  const outcome = work.then((value) => ({ value }), (e) => describe(e)).finally(() => (over = true));
  for (let i = 0; !over && !waiting() && i < 500; i++) await new Promise((r) => setTimeout(r, 10));
  if (!over) {
    await refresh();
    await pollOnce({ serve: true, note: (t) => notes.push(t), log: (l) => log.push(l) });
  }
  return outcome as never;
}

/** Runs `work` the way a wake that was started for this event does. */
export async function inWake<T>(id: string, work: () => Promise<T>): Promise<T> {
  Object.assign(process.env, { RELAY_WAKE: '1', RELAY_WAKE_EVENTS: id });
  try {
    return await work();
  } finally {
    delete process.env.RELAY_WAKE;
    delete process.env.RELAY_WAKE_EVENTS;
  }
}

export const sentLines = () => (fs.existsSync(FILES.sent) ? fs.readFileSync(FILES.sent, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>) : []);

/** The scene for one test file. */
export function scene(): void {
  const rows = [...PEOPLE, SAMI].map((p, i) => ({ p, i }));
  write('queue/send-queue.csv', `qno,organisation,person,email,segment,subject,body,source_file\n${rows.map(({ p, i }) => `${i + 1},Uni,${p.name},${p.address},A,KFUPM student research,"Dear Dr, a short question.",list.csv`).join('\n')}\n`);
  write('queue/sent-log.csv', `qno,email,result,time_riyadh,note\n${rows.map(({ p, i }) => `${i + 1},${p.address},sent,2026-12-20 12:00,"sent from KFUPM Outlook, Cc Gmail"`).join('\n')}\n`);
  setControl(RUNNING);
  useFakeOutlook();
  let next = 0;
  test.before(async () => {
    fs.mkdirSync(FILES.logs, { recursive: true });
    fs.writeFileSync(FILES.outlookHealth, JSON.stringify({ state: 'ok', writtenAt: new Date(Date.now() + 600_000).toISOString() }));
    // Old mail, on both tabs, that the bookmark covers.
    for (let i = 0; i < 40; i++) server.inbox.push({ conv: `old-${i}`, time: `Mon 12/21/2026 ${11 - Math.floor(i / 10)}:${String(59 - (i % 10)).padStart(2, '0')} AM`, from: { name: 'News', address: 'news@example.com' }, to: [ME], cc: [], subject: `Old ${i}`, body: 'old', unread: false, tab: i % 2 ? 'Focused' : 'Other' });
    server.sent.push({ conv: 'old-sent', time: 'Mon 12/21/2026 3:56 PM', to: [], cc: [], subject: '', lines: [], links: [], html: '' });
    const first = await pollOnce();
    assert.equal(first.baseline, 40, JSON.stringify(first));
    writeMode('live');
    // Far above the kit's 5 a day: one file sends more answers than that.
    setKfupm({ send: true, emailsPer24h: 40 });
  });
  test.beforeEach(() => {
    now.person = PEOPLE[next++ % PEOPLE.length] as Person;
    Object.assign(server, { send: 'ok', pressed: 0, clicked: 0, drafts: [], lingers: false, noDiscard: false });
    notes.length = 0;
    log.length = 0;
  });
  test.after(async () => {
    await browser.closeReader();
    assert.deepEqual(strays, [], 'the page asked for nothing outside the fake');
    assert.equal(sentMail().filter((m) => !/^Relay test/.test(String(m.subject))).length, 0, 'nothing went out through Gmail');
  });
}
