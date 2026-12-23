import { HOME_COPY } from './helpers/env-copy.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { before, describe, it } from 'node:test';
import type { ApiError, Badge, Call, CallForm, HomeData, OutreachData } from '../../shared/types.ts';
import { controlText, idsIn, installControls, STAGE02_DIR, writeAck } from './helpers/control.ts';
import { writeFeed } from './helpers/feed.ts';

writeFeed(HOME_COPY);

const { createApp } = await import('../src/app.ts');
const { Hub } = await import('../src/events.ts');
const { recentAudit } = await import('../src/db.ts');
const { pad, riyadhClock, riyadhDate } = await import('../src/lib/time.ts');
const { must } = await import('./helpers/util.ts');

const TOKEN = 'a'.repeat(64);
const app = createApp({ token: TOKEN, hub: new Hub(), chatsCan: () => ({ run: false, reason: 'x' }) });
const TRACKER = path.join(STAGE02_DIR, 'interview-tracker.csv');
const BOOKINGS = path.join(STAGE02_DIR, 'bookings.csv');
const OLD = new Date(Date.now() - 60_000);

/** A call that started ten minutes ago, and one tomorrow at the same time. */
const START = new Date(Math.floor((Date.now() - 10 * 60_000) / 60_000) * 60_000);
const DAY = riyadhDate(START);
const NEXT = new Date(START.getTime() + 86_400_000);
const NAME = 'Dr. Ingrid Solberg';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "Wed 23 Dec 10:00", as the autopilot writes it. */
const spoken = (at: Date) => `Wed ${Number(riyadhDate(at).slice(8))} ${MONTHS[Number(riyadhDate(at).slice(5, 7)) - 1]} ${riyadhClock(at)}`;
const minute = (d = new Date()) => `${riyadhDate(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;

function write(file: string, text: string): void {
  fs.writeFileSync(file, text);
  fs.utimesSync(file, OLD, new Date(OLD.getTime() + Math.floor(Math.random() * 20_000)));
}

/** Row 11 of the tracker. An empty date: the autopilot has logged that the call did not happen. */
function tracker(cells: { name?: string; date?: string; audio?: string; portal?: string } = {}): void {
  const lines = fs.readFileSync(TRACKER, 'utf8').split('\n').filter((line) => line !== '' && !line.startsWith('11,'));
  const row = ['11', cells.name ?? NAME, 'Fjord Metals', '', 'B', 'yes', cells.date ?? DAY, 'online', '', 'solberg@example.com', '', cells.audio ? `"${cells.audio}"` : '', '', '', cells.portal ?? '', ''].join(',');
  write(TRACKER, [...lines, row, ''].join('\n'));
}

const HEAD = 'person,organisation,segment,date_riyadh,time_riyadh,their_timezone,meeting_link,official_email,booked_on,notes';
function bookings(notes = '', at = START): void {
  write(BOOKINGS, `${HEAD}\n${NAME},Fjord Metals,B,${riyadhDate(at)},${riyadhClock(at)},,https://meet.google.com/abc-defg-hij,solberg@example.com,2026-12-20,"${notes}"\nMr. Ravi Menon,Dune Belt Metals,B,${riyadhDate(NEXT)},${riyadhClock(NEXT)},,https://meet.google.com/xyz-abcd-efg,,2026-12-20,\n`);
}

async function call(pathname: string, body?: unknown): Promise<Response> {
  const headers = { host: '127.0.0.1:47821', authorization: `Bearer ${TOKEN}`, ...(body === undefined ? {} : { 'x-hq': '1', 'content-type': 'application/json' }) };
  return await app.request(pathname, { method: body === undefined ? 'GET' : 'POST', headers, body: body === undefined ? undefined : JSON.stringify(body) });
}
const home = async () => (await (await call('/api/home')).json()) as HomeData;
const badge = async () => (await (await call('/api/badge')).json()) as Badge;
const booked = async (): Promise<Call> => must(((await (await call('/api/outreach')).json()) as OutreachData).calls.find((c) => c.person === NAME));
const row = async (): Promise<CallForm | undefined> => (await home()).forms.find((f) => f.no === '11');
let who = '';
const post = (kind: 'form' | 'missed', send: boolean, change: Record<string, unknown> = {}) => call(`/api/interviews/11/${kind}`, { date: DAY, who, send, ...change });
const code = async (res: Response) => [res.status, ((await res.json()) as ApiError).error.code];

before(() => {
  tracker();
  bookings();
});

// Row 11 must be a call of today: around midnight in Riyadh it would not be one.
describe('POST /api/interviews/:id/missed', { skip: riyadhDate(new Date()) !== DAY || riyadhDate(new Date(Date.now() + 3600_000)) !== DAY }, () => {
  it('offers nothing and does nothing while the instructions of the autopilot do not know the button', async () => {
    installControls({ forms: true, misses: false });
    const shown = must(await row());
    who = shown.who;
    assert.deepEqual([shown.offers, shown.callId], [['form'], (await home()).nextUp?.id]);
    assert.deepEqual(await code(await post('missed', true)), [404, 'no_form']);
    assert.deepEqual(idsIn(controlText(), 'm'), []);
  });

  it('is offered for the call at the top once it has started, beside "Send the form"', async () => {
    installControls();
    const now = await home();
    assert.equal(now.nextUp?.person, NAME);
    assert.deepEqual([(await row())?.offers, (await row())?.callId], [['form', 'missed'], now.nextUp?.id]);
    assert.ok(now.needs.some((need) => need.kind === 'call'));
    assert.equal((await badge()).nextCall?.person, NAME);
  });

  it('refuses a body it does not know, another day, another person, and Undo without a click', async () => {
    assert.deepEqual(await code(await post('missed', true, { send: 'yes' })), [400, 'bad_request']);
    assert.deepEqual(await code(await post('missed', true, { date: '2026-01-01' })), [409, 'changed']);
    assert.deepEqual(await code(await post('missed', true, { who: 'a-b' })), [409, 'changed']);
    assert.deepEqual(await code(await post('missed', false)), [409, 'too_late']);
    assert.deepEqual(await code(await call('/api/interviews/99/missed', { date: DAY, who, send: true })), [404, 'no_form']);
    assert.deepEqual(idsIn(controlText(), 'm'), []);
  });

  it('writes one line for the autopilot, and the card at the top moves on to the next call', async () => {
    const before = (await home()).interviews;
    const res = await post('missed', true);
    assert.equal(res.status, 200);
    const now = (await res.json()) as HomeData;
    assert.equal(now.nextUp?.person, 'Mr. Ravi Menon');
    assert.ok(!now.calls.some((c) => c.person === NAME));
    assert.ok(!now.needs.some((need) => need.kind === 'call'));
    const shown = must(now.forms.find((f) => f.no === '11'));
    assert.deepEqual([shown.state, shown.clicked, shown.offers], ['asked', 'missed', []]);
    assert.match(must(controlText().split('\n## Calls where the person did not come\n')[1]).split('\n## ')[0] as string, new RegExp(`\\n- \\[m-[a-f0-9]{6}\\] \\d{4}-\\d{2}-\\d{2} \\d{2}:\\d{2}: row 11, interview_date ${DAY}\\n$`));
    assert.deepEqual(idsIn(controlText(), 'f'), []);
    assert.ok(!controlText().includes('Solberg'));
    assert.equal(recentAudit(5).find((entry) => entry.action === 'missed.ask')?.detail, 'row 11');
    // A call that did not take place is no booked interview any more, and never a held one.
    assert.deepEqual([now.interviews.booked, now.interviews.held, now.interviews.toBook], [before.booked - 1, before.held, before.toBook + 1]);
    assert.deepEqual([(await booked()).status, (await booked()).missed], ['past', true]);
    assert.equal((await badge()).nextCall?.person, 'Mr. Ravi Menon');
  });

  it('takes a second click as one, and does not let the form be sent for the same call', async () => {
    assert.deepEqual(await code(await post('missed', true)), [409, 'too_late']);
    assert.deepEqual(await code(await post('form', true)), [409, 'too_late']);
    assert.deepEqual(await code(await post('form', false)), [409, 'too_late']);
    assert.deepEqual([idsIn(controlText(), 'm').length, idsIn(controlText(), 'f').length], [1, 0]);
  });

  it('takes it back with Undo: the call is at the top again', async () => {
    const res = await post('missed', false);
    assert.equal(res.status, 200);
    const now = (await res.json()) as HomeData;
    assert.equal(now.nextUp?.person, NAME);
    assert.deepEqual(now.forms.find((f) => f.no === '11')?.offers, ['form', 'missed']);
    assert.deepEqual(idsIn(controlText(), 'm'), []);
    assert.equal((await booked()).missed, undefined);
    // And the other way round: a form on its way leaves nothing to say about who came.
    assert.equal((await post('form', true)).status, 200);
    assert.deepEqual(await code(await post('missed', true)), [409, 'too_late']);
    assert.equal((await post('form', false)).status, 200);
  });

  it('takes the line out when the row goes to somebody else before the autopilot has read it', async () => {
    assert.equal((await post('missed', true)).status, 200);
    tracker({ name: 'Mr. Zed Otto' });
    await home();
    assert.deepEqual(idsIn(controlText(), 'm'), []);
    tracker();
    assert.match(must(await row()).line, /^The tracker changed after your click/);
    assert.equal((await home()).nextUp?.person, NAME);
  });

  it('can be taken back also when the instructions of the autopilot have lost the button meanwhile', async () => {
    assert.equal((await post('missed', true)).status, 200);
    installControls({ forms: true, misses: false });
    try {
      const shown = must(await row());
      assert.deepEqual([shown.state, shown.clicked, shown.offers], ['asked', 'missed', []]);
      assert.match(shown.line, /^The autopilot’s instructions do not know this button/);
      assert.equal((await post('missed', false)).status, 200);
      assert.deepEqual([idsIn(controlText(), 'm'), must(await row()).offers, (await home()).nextUp?.person], [[], ['form'], NAME]);
    } finally {
      installControls();
    }
  });

  it('stays when a call with somebody of a similar name is booked', async () => {
    assert.equal((await post('missed', true)).status, 200);
    fs.appendFileSync(BOOKINGS, `Dr. Ingrid Maria Solberg,Other Metals,B,${riyadhDate(NEXT)},${riyadhClock(NEXT)},,https://meet.google.com/abc-abcd-abc,im.solberg@example.org,2026-12-20,\n`);
    fs.utimesSync(BOOKINGS, OLD, OLD);
    const now = await home();
    assert.ok(now.calls.some((c) => c.person === 'Dr. Ingrid Maria Solberg'));
    assert.deepEqual([idsIn(controlText(), 'm').length, now.forms.find((f) => f.no === '11')?.state, now.nextUp?.person === NAME], [1, 'asked', false]);
    bookings();
    assert.equal((await post('missed', false)).status, 200);
  });

  it('gives the button back, with the reason, when the autopilot did not take the click', async () => {
    assert.equal((await post('missed', true)).status, 200);
    writeAck(`- ${minute()} | state=running | channels=linkedin:on,email:on,whatsapp:on | applied=none | failed=${must(idsIn(controlText(), 'm')[0])}`);
    const now = await home();
    assert.equal(now.nextUp?.person, NAME);
    assert.match(must(await row()).line, /^The autopilot did not take your click.*Press again if they did not come\.$/);
  });

  it('follows it from there: read by the autopilot, logged in the bookings, then in the tracker', async () => {
    assert.equal((await post('missed', true)).status, 200);
    writeAck(`- ${minute()} | state=running | channels=linkedin:on,email:on,whatsapp:on | applied=${must(idsIn(controlText(), 'm')[0])} | failed=none`);
    assert.deepEqual([must(await row()).state, must(await row()).clicked, idsIn(controlText(), 'm')], ['working', 'missed', []]);
    assert.deepEqual(await code(await post('missed', false)), [409, 'too_late']);

    // First the notes of the booking, then the date in the tracker: in between nothing comes back.
    bookings(`The call did not happen: ${NAME} did not join on ${spoken(START)} Riyadh (Sara). New times sent.`);
    assert.deepEqual([(await home()).nextUp?.person, must(await row()).state], ['Mr. Ravi Menon', 'working']);
    tracker({ date: '' });
    assert.equal(await row(), undefined);
    assert.deepEqual([(await home()).nextUp?.person, (await booked()).status, (await booked()).missed], ['Mr. Ravi Menon', 'past', true]);
  });

  it('gives both buttons back when the person came after all: the date is in the row again, the note is gone', async () => {
    bookings();
    tracker();
    const shown = must(await row());
    assert.deepEqual([shown.state, shown.offers, shown.line], ['ready', ['form', 'missed'], '']);
    assert.equal((await home()).nextUp?.person, NAME);
  });

  it('takes the line out when the call gets another day before the autopilot has read it', async () => {
    assert.equal((await post('missed', true)).status, 200);
    assert.equal(idsIn(controlText(), 'm').length, 1);
    bookings('', new Date(START.getTime() + 2 * 86_400_000));
    const moved = await home();
    assert.deepEqual([idsIn(controlText(), 'm'), moved.forms.find((f) => f.no === '11')], [[], undefined]);
    assert.ok(moved.calls.some((c) => c.person === NAME && !c.missed));
  });

  it('starts afresh when the person gets a new time in the same row, also on the same day', async () => {
    bookings(`Booked again. The call did not happen: ${NAME} did not join on ${spoken(new Date(START.getTime() - 3600_000))} Riyadh (Sara).`, new Date(Date.now() + 3 * 60_000));
    tracker();
    const ahead = await home();
    assert.equal(ahead.nextUp?.person, NAME);
    assert.equal(ahead.forms.find((f) => f.no === '11'), undefined);
    assert.equal((await booked()).missed, undefined);
  });

  it('is there for a call with a programme witness too, which has no form to send', async () => {
    fs.rmSync(path.join(STAGE02_DIR, 'dashboard-ack.md'), { force: true });
    bookings();
    tracker({ name: 'Dr. Olav Berg', audio: 'no recording (she declined), programme witness: Sam Okoye' });
    write(BOOKINGS, fs.readFileSync(BOOKINGS, 'utf8').replace(NAME, 'Dr. Olav Berg'));
    const shown = must(await row());
    assert.deepEqual(shown.offers, ['missed']);
    who = shown.who;
    assert.deepEqual(await code(await post('form', true)), [404, 'no_form']);
    const res = (await (await post('missed', true)).json()) as HomeData;
    assert.equal(res.interviews.witnessed, 0);
    assert.equal(res.nextUp?.person, 'Mr. Ravi Menon');
  });
});
