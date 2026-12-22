// One email that reaches both of the founder's mailboxes is answered once.
import './env.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import * as act from '../src/actions.ts';
import { addEvent, findEvent, type RelayEvent } from '../src/events.ts';
import { saveSnapshot } from '../src/outlook/thread.ts';
import { RUNNING, setControl } from './env.ts';
import { runWake } from '../src/wake.ts';

const LONG = 'Thank you for your message. Wednesday the 4th at 11:00 works for me, please send the link.';
let n = 0;
const threads = new Map<string, { messageId: string; text: string }[]>();
act.seams.readThread = (async (id: string) => threads.get(id) ?? Promise.reject(new Error('no thread'))) as never;

function pair(o: { text?: string; other?: string; shown?: string | null; received?: string; seen?: string; full?: boolean; from?: string; kfupm?: Partial<RelayEvent>; gmail?: Partial<RelayEvent> } = {}) {
  const i = ++n;
  const from = o.from ?? `p${i}@org.example.com`;
  const base = { kind: 'reply' as const, name: 'P', subject: 'Re: call', uid: 0, reason: '', inThread: true, state: 'new' as const };
  const at = o.seen ?? '2027-03-14T06:51:00.000Z';
  const g: RelayEvent = { ...base, id: `e-0000a${String(i).padStart(3, '0')}`, at: '2027-03-14T06:50:20.000Z', channel: 'gmail', from: `p${i}@org.example.com`, threadId: `t${i}`, messageId: `<m${i}@x>`, receivedAt: o.received ?? '2027-03-14T06:50:00.000Z', ...o.gmail };
  const k: RelayEvent = { ...base, id: `e-0000b${String(i).padStart(3, '0')}`, at, channel: 'kfupm', from, threadId: `c${i}`, messageId: null, receivedAt: at, shownAt: o.shown === undefined ? '2027-03-14T06:50' : o.shown, ...o.kfupm };
  addEvent(g);
  addEvent(k);
  threads.set(`t${i}`, [{ messageId: '<earlier@x>', text: o.text ?? LONG }, { messageId: `<m${i}@x>`, text: o.other ?? o.text ?? LONG }]);
  saveSnapshot({ event: k.id, convId: k.threadId as string, savedAt: at, from, name: 'P', subject: 'Re: call', receivedAt: at, to: '', cc: '', text: o.text ?? LONG, full: o.full ?? true });
  return { g: () => findEvent(g.id).state, k: () => findEvent(k.id).state };
}

test('the KFUPM copy of a reply that is in Gmail too is set aside, whatever zone Outlook shows', async () => {
  const same = pair();
  const riyadh = pair({ shown: '2027-03-14T09:50' });
  const short = pair({ text: 'Yes.', other: 'yes' });
  const preview = pair({ text: LONG.slice(0, 60), other: LONG, full: false });
  // Gmail's text gives a signature's link twice, Outlook's once.
  const link = pair({ text: `${LONG}\nDr. P\nwww.kfupm.edu.sa`, other: `${LONG}\nDr. P\nwww.kfupm.edu.sa <http://www.kfupm.edu.sa> [cid:image001.png@01DC]` });
  const call = pair({ text: `${LONG} https://zoom.us/j/111.`, other: `${LONG} zoom.us/j/111 <https://zoom.us/j/111>` });
  assert.equal(await act.setAsideCopies(), 6);
  assert.deepEqual([call.g(), call.k()], ['new', 'skipped']);
  const answered = pair({ gmail: { state: 'handled' } });
  // The Mac had slept, or KFUPM could not be read: Relay saw the copy almost three hours later.
  const outage = pair({ seen: '2027-03-14T09:30:00.000Z' });
  assert.equal(await act.setAsideCopies(), 2);
  assert.deepEqual([outage.g(), outage.k()], ['new', 'skipped']);
  for (const p of [same, riyadh, short, preview, link]) assert.deepEqual([p.g(), p.k()], ['new', 'skipped']);
  assert.deepEqual([answered.g(), answered.k()], ['handled', 'skipped']);
  assert.equal(await act.setAsideCopies(), 0);
});

test('an outreach that began in KFUPM only is answered there', async () => {
  const p = pair({ gmail: { inThread: false } });
  assert.equal(await act.setAsideCopies(), 1);
  assert.deepEqual([p.g(), p.k()], ['skipped', 'new']);
  assert.equal(await act.setAsideCopies(), 0);
  assert.equal(p.k(), 'new', 'one of the two always stays');
  const late = pair({ gmail: { inThread: false, state: 'drafted' } });
  assert.equal(await act.setAsideCopies(), 1);
  assert.deepEqual([late.g(), late.k()], ['drafted', 'skipped']);
});

test('two different emails are never taken for one', async () => {
  const kept = [
    pair({ other: 'Another text altogether, about the visit that we could plan for you in spring if that helps.' }),
    pair({ text: 'Yes', other: 'Yes, but call me on Monday' }),
    pair({ shown: '2027-03-14T06:57' }), // seven minutes apart is no time zone
    pair({ received: '2027-03-13T06:50:00.000Z' }), // the same words a day earlier
    pair({ from: 'someone@else.example.com' }),
    pair({ gmail: { messageId: '<gone@x>' } }), // the message is not in the thread
    pair({ gmail: { threadId: 'missing' } }), // the thread cannot be read
    pair({ gmail: { kind: 'auto_reply' } }),
    // The Gmail one was set aside, so nobody answers there.
    pair({ gmail: { state: 'skipped' } }),
    pair({ gmail: { backfill: true } }),
    // The same short word three hours later, to KFUPM only.
    pair({ text: 'Yes', shown: '2027-03-14T09:50', seen: '2027-03-14T09:51:00.000Z' }),
    // Outlook set to Riyadh time: this "Yes" came three hours before the one in Gmail.
    pair({ text: 'Yes', shown: '2027-03-14T06:50', seen: '2027-03-14T03:51:00.000Z' }),
    // The same words with another link to the call.
    pair({ text: 'Please use this link for our call: https://zoom.us/j/222', other: 'Please use this link for our call: https://zoom.us/j/111' }),
    pair({ text: 'Please use this link for our call', other: 'Please use this link for our call <https://meet.google.com/abc-defg-hij>' }),
    // It repeats the first email and adds a correction.
    pair({ text: `Sorry, I meant Monday, not Wednesday. ${LONG}`, other: LONG }),
    pair({ text: `${LONG} Correction: please make it Monday at 10:00 instead.`, other: LONG }),
    pair({ text: LONG, other: `${LONG} Correction: please make it Monday at 10:00 instead.` }),
  ];
  assert.equal(await act.setAsideCopies(), 0);
  for (const p of kept) assert.equal(p.k(), 'new');
});

test('a wake looks for copies before anything is started', async () => {
  setControl(RUNNING);
  // Just arrived: in watch mode a reply older than two hours is set aside for another reason.
  const at = new Date(Date.now() - 5 * 60_000).toISOString();
  const p = pair({ received: at, seen: at, shown: at.slice(0, 16) });
  const lines: string[] = [];
  await runWake((l) => lines.push(l));
  assert.equal(p.k(), 'skipped');
  assert.ok(lines.some((l) => l.includes('the same email is in the other mailbox')));
});
