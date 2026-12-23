import { HOME_COPY } from './helpers/env-copy.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { before, describe, it } from 'node:test';
import type { ApiError, CallForm, HomeData } from '../../shared/types.ts';
import { CONTROL_FILE, controlText, idsIn, installControls, STAGE02_DIR, writeAck } from './helpers/control.ts';
import { writeFeed } from './helpers/feed.ts';

writeFeed(HOME_COPY);

const { createApp } = await import('../src/app.ts');
const { Hub } = await import('../src/events.ts');
const { recentAudit } = await import('../src/db.ts');
const { gather } = await import('../src/screens.ts');
const { pad, riyadhDate } = await import('../src/lib/time.ts');
const { must } = await import('./helpers/util.ts');

const TOKEN = 'a'.repeat(64);
const app = createApp({ token: TOKEN, hub: new Hub(), chatsCan: () => ({ run: false, reason: 'x' }) });
const dayFromNow = (days: number) => riyadhDate(new Date(Date.now() + days * 86_400_000));
const YESTERDAY = dayFromNow(-1);
const TRACKER = path.join(STAGE02_DIR, 'interview-tracker.csv');
const minute = (d = new Date()) => `${riyadhDate(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;

/** Row 11 of the made-up tracker: a call of yesterday. `ago`: how many seconds ago the file was written. */
function trackerRow(cells: { name?: string; date?: string; email?: string; portal?: string; emailed?: string; notes?: string; twice?: string }, ago = 60): void {
  const lines = fs.readFileSync(TRACKER, 'utf8').split('\n').filter((line) => !line.startsWith('11,'));
  const row = (name: string) => ['11', name, 'WORDS-FROM-A-FILE', '', 'B', 'yes', cells.date ?? YESTERDAY, '', '', cells.email ?? '', '', '', '', cells.emailed ?? '', cells.portal ?? '', cells.notes ?? ''].join(',');
  written([...lines.filter(Boolean), row(cells.name ?? 'Dr. Ingrid Solberg'), ...(cells.twice ? [row(cells.twice)] : []), ''].join('\n'), ago);
}

function written(text: string, ago: number): void {
  fs.writeFileSync(TRACKER, text);
  const at = new Date(Date.now() - ago * 1000);
  fs.utimesSync(TRACKER, at, at);
}

async function call(pathname: string, body?: unknown, headers: Record<string, string> = {}): Promise<Response> {
  const write = body === undefined ? {} : { 'x-hq': '1', 'content-type': 'application/json' };
  return await app.request(pathname, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { host: '127.0.0.1:47821', authorization: `Bearer ${TOKEN}`, ...write, ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
const home = async () => (await (await call('/api/home')).json()) as HomeData;
const form = async (): Promise<CallForm> => must((await home()).forms.find((f) => f.no === '11'));
const post = (body: unknown, no = '11') => call(`/api/interviews/${no}/form`, body);
/** A click on what is on the screen now. */
const send = async (yes: boolean) => post({ date: YESTERDAY, who: (await form()).who, send: yes });
const code = async (res: Response) => [res.status, ((await res.json()) as ApiError).error.code];
const section = () => must(controlText().split('\n## Calls the founder says are over\n')[1]).split('\n## ')[0] as string;

before(() => trackerRow({}));

describe('POST /api/interviews/:id/form', () => {
  it('offers nothing and does nothing while the autopilot does not read HQ', async () => {
    assert.deepEqual((await home()).forms, []);
    assert.deepEqual(await code(await post({ date: YESTERDAY, who: 'a-b', send: true })), [409, 'not_ready']);
    assert.equal(fs.existsSync(CONTROL_FILE), false);
  });

  it('nor while the autopilot reads HQ but its instructions are from before this button', async () => {
    installControls({ forms: false });
    assert.deepEqual((await home()).forms, []);
    assert.deepEqual(await code(await post({ date: YESTERDAY, who: 'a-b', send: true })), [404, 'no_form']);
    assert.match(section(), /\n- none\n$/);
    installControls();
    assert.equal((await form()).state, 'ready');
  });

  it('needs the same key and the same header as every other change', async () => {
    assert.equal((await call('/api/interviews/11/form', { date: YESTERDAY, send: true }, { authorization: 'Bearer x' })).status, 401);
    assert.equal((await call('/api/interviews/11/form', { date: YESTERDAY, send: true }, { 'x-hq': '' })).status, 403);
    assert.equal((await call('/api/interviews/11/form', { date: YESTERDAY, send: true }, { origin: 'https://example.com' })).status, 403);
    assert.equal((await form()).state, 'ready');
  });

  it('refuses a body it does not know', async () => {
    const { who } = await form();
    for (const body of [{}, null, { date: YESTERDAY, who }, { who, send: true }, { date: 7, who, send: true }, { date: YESTERDAY, who, send: 'yes' }, { date: YESTERDAY, send: true }, { date: YESTERDAY, who: 7, send: true }]) {
      assert.deepEqual(await code(await post(body)), [400, 'bad_request']);
    }
  });

  it("refuses a row that has no form to send, and one that changed on the founder's screen", async () => {
    const { who } = await form();
    for (const no of ['03', '20', '99', '11 ', '..%2F11']) assert.deepEqual(await code(await post({ date: YESTERDAY, who, send: true }, encodeURIComponent(no))), [404, 'no_form'], no);
    assert.deepEqual(await code(await post({ date: '2026-01-01', who, send: true })), [409, 'changed']);
    assert.deepEqual(await code(await send(false)), [409, 'too_late']);
    assert.match(section(), /\n- none\n$/);
  });

  it('refuses a click made for one person when the row holds another by then', async () => {
    const { who } = await form();
    for (const cells of [{ name: 'Mr. Zed Otto' }, { email: 'zed@example.org' }]) {
      trackerRow(cells);
      assert.deepEqual(await code(await post({ date: YESTERDAY, who, send: true })), [409, 'changed']);
      assert.deepEqual(idsIn(controlText(), 'f'), []);
    }
    trackerRow({});
    assert.equal((await form()).who, who);
  });

  it('has no form to send when two rows share the number, or the notes speak of a programme witness', async () => {
    const { who } = await form();
    for (const cells of [{ twice: 'Mr. Zed Otto' }, { twice: 'Dr. Ingrid Solberg' }, { notes: 'No recording: she declined. programme witness: Sam Okoye' }]) {
      trackerRow(cells);
      assert.equal((await home()).forms.some((f) => f.no === '11' && f.offers.includes('form')), false);
      assert.deepEqual(await code(await post({ date: YESTERDAY, who, send: true })), [404, 'no_form']);
    }
    trackerRow({});
  });

  it('takes no click for a row whose draft waits in the portal for the founder', async () => {
    const { who } = await form();
    trackerRow({ portal: 'draft (portal slot 06; filled 2026-12-21 14:00)' });
    const yours = await form();
    assert.deepEqual([yours.state, yours.portalUrl], ['yours', 'https://portal.example.com/interviews']);
    const res = await post({ date: YESTERDAY, who, send: true });
    const { error } = (await res.json()) as ApiError;
    assert.deepEqual([res.status, error.code, error.message], [409, 'too_late', 'The draft waits for you in the portal. Read it there and press Submit.']);
    assert.deepEqual(idsIn(controlText(), 'f'), []);
    trackerRow({});
  });

  it('writes one fixed line for a click: the row and its date, and no words from a file', async () => {
    const res = await send(true);
    assert.equal(res.status, 200);
    const now = must(((await res.json()) as HomeData).forms.find((f) => f.no === '11'));
    assert.equal(now.state, 'asked');
    assert.match(section(), new RegExp(`\\n- \\[f-[a-f0-9]{6}\\] \\d{4}-\\d{2}-\\d{2} \\d{2}:\\d{2}: row 11, interview_date ${YESTERDAY}\\n$`));
    assert.ok(!/Solberg|WORDS-FROM-A-FILE/.test(controlText()));
    assert.equal(recentAudit(5).find((entry) => entry.action === 'form.ask')?.detail, 'row 11');
  });

  it('takes a second click as one', async () => {
    assert.deepEqual(await code(await send(true)), [409, 'too_late']);
    assert.equal(idsIn(controlText(), 'f').length, 1);
  });

  it('takes the line out when the row goes to somebody else before the autopilot has read it', async () => {
    trackerRow({ name: 'Mr. Zed Otto' });
    assert.deepEqual([(await form()).person, (await form()).state, (await form()).line], ['Mr. Zed Otto', 'ready', '']);
    assert.deepEqual(idsIn(controlText(), 'f'), []);
    trackerRow({});
    assert.deepEqual([(await form()).state, (await form()).line.startsWith('The tracker changed after your click')], ['ready', true]);
    assert.equal((await send(true)).status, 200);
    assert.equal(idsIn(controlText(), 'f').length, 1);
  });

  it('keeps the click through a tracker that is being written or cannot be read for a moment', async () => {
    const whole = fs.readFileSync(TRACKER, 'utf8');
    for (const [half, ago] of [[whole.slice(0, 400), 0], ['', 0], ['not a tracker', 10]] as const) {
      written(half, ago);
      await home();
      assert.equal(idsIn(controlText(), 'f').length, 1, `${half.length} characters, ${ago} s old`);
    }
    written(whole, 60);
    assert.equal((await form()).state, 'asked');
    // A file that nobody has touched for a while can fail for a moment too: the first look that fails takes nothing back.
    written('not a tracker', 60);
    await home();
    gather(new Date(Date.now() + 29_000));
    assert.equal(idsIn(controlText(), 'f').length, 1);
    // Readable in between: the time starts again.
    written(whole, 60);
    await home();
    written('not a tracker', 60);
    gather(new Date(Date.now() + 31_000));
    assert.equal(idsIn(controlText(), 'f').length, 1);
    // One that stays unreadable may hold anybody in that row.
    gather(new Date(Date.now() + 62_000));
    assert.deepEqual(idsIn(controlText(), 'f'), []);
    written(whole, 60);
    assert.equal((await send(true)).status, 200);
  });

  it('takes it back with Undo while the autopilot has not read it, and it can be sent again', async () => {
    assert.equal((await send(false)).status, 200);
    assert.deepEqual(idsIn(controlText(), 'f'), []);
    assert.equal((await form()).state, 'ready');
    const { who } = await form();
    const both = await Promise.all([post({ date: YESTERDAY, who, send: true }), post({ date: YESTERDAY, who, send: true })]);
    assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
    assert.equal(idsIn(controlText(), 'f').length, 1);
  });

  it('follows it from there: read by the autopilot, in the portal, sent', async () => {
    const id = must(idsIn(controlText(), 'f')[0]);
    writeAck(`- ${minute()} | state=running | channels=linkedin:on,email:on,whatsapp:on | applied=${id} | failed=none`);
    assert.equal((await form()).state, 'working');
    assert.deepEqual(idsIn(controlText(), 'f'), []);
    assert.deepEqual(await code(await send(false)), [409, 'too_late']);
    assert.deepEqual(await code(await send(true)), [409, 'too_late']);
    trackerRow({ portal: 'yes (portal slot 06)' });
    assert.equal((await form()).line, 'In the portal. The confirmation form is next.');
    trackerRow({ portal: 'yes (portal slot 06)', emailed: 'sent today' });
    assert.equal((await form()).state, 'sent');
    assert.ok(!(await (await call('/api/badge')).text()).includes('Solberg'));
  });

  it('goes by the person: somebody else in that row starts fresh', async () => {
    trackerRow({ name: 'Mr. Teo Marchetti' });
    assert.deepEqual([(await form()).state, (await form()).line], ['ready', '']);
    trackerRow({ name: 'Mr. Teo Marchetti', date: dayFromNow(0) });
    assert.equal((await home()).forms.find((f) => f.no === '11'), undefined);
  });

  it('gives the button back, with the reason, when the autopilot did not take the click', async () => {
    trackerRow({ name: 'Mr. Teo Marchetti' });
    assert.equal((await send(true)).status, 200);
    writeAck(`- ${minute()} | state=running | channels=linkedin:on,email:on,whatsapp:on | applied=none | failed=${must(idsIn(controlText(), 'f')[0])}`);
    assert.deepEqual([(await form()).state, (await form()).line.startsWith('The autopilot did not take your click')], ['ready', true]);
    assert.deepEqual(idsIn(controlText(), 'f'), []);
  });
});
