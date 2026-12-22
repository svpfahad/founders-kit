/** Settings that HQ cannot use: the autopilot is paused at once, Pause goes through, and nothing but "Start sending" starts it again. */
// The made-up Mac comes first: it sets the variables HQ reads when it loads.
import { CONTROL, emptyHome, HOME, madeUp, makeTask, OUTREACH, SETTINGS, TASK_FILE, writeSettings } from './fixtures/setup/world.ts';
import { rig, settle } from './fixtures/setup/rig.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, it } from 'node:test';

const say = await import('../src/setup/messages.ts');
const { namedFolders } = await import('../src/setup/task.ts');

type Rig = ReturnType<typeof rig>;
const HELD = /^Autopilot: PAUSED until the founder resumes$/m;
const text = (file = CONTROL): string => fs.readFileSync(file, 'utf8');
const answers = async (): Promise<void> => undefined;

/** A server that has started: macOS has answered. */
async function server(memory: Map<string, string>, change: Parameters<typeof rig>[0] = {}): Promise<Rig> {
  const t = rig({ watchMs: 3_600_000, ...change }, memory);
  await t.setup.boot(answers);
  return t;
}

/** Set up and sending, with all three channels on. */
async function sending(): Promise<Map<string, string>> {
  const memory = new Map<string, string>();
  const values = madeUp();
  values.channels = { linkedin: true, email: true, whatsapp: true, apollo: false };
  const t = await server(memory);
  assert.equal((await t.call('POST', '/api/setup/save', { values })).status, 200);
  await settle();
  const state = { ...t.store.get<any>('control', null), paused: null, notes: [{ id: 'n-000001', text: 'A note', sentAt: '2026-12-20T10:00:00+03:00' }] };
  t.store.set('control', state);
  fs.writeFileSync(CONTROL, text().replace(/^Autopilot: .*$/m, 'Autopilot: RUNNING'));
  t.store.set('setup.progress', { accounts: true, started: true, closed: true, welcome: false, taskSeenAt: null });
  return memory;
}

const DAMAGE: [string, SetupWhy, () => void][] = [
  ['deleted', 'first', () => fs.rmSync(SETTINGS)],
  ['cut off in the middle', 'broken', () => fs.writeFileSync(SETTINGS, fs.readFileSync(SETTINGS, 'utf8').slice(0, 900))],
  ['holding a value that a check refuses', 'fix', () => {
    const values = JSON.parse(fs.readFileSync(SETTINGS, 'utf8'));
    values.venture.oneLiner = '- a list';
    fs.writeFileSync(SETTINGS, JSON.stringify(values));
  }],
];
type SetupWhy = 'first' | 'broken' | 'fix';

beforeEach(() => emptyHome());

describe('settings that become unusable while the autopilot runs', () => {
  for (const [what, why, damage] of DAMAGE) {
    it(`pause it at once, in the file and in HQ, and every sentence says so: ${what}`, async () => {
      const memory = await sending();
      damage();
      const t = await server(memory);
      assert.match(text(), HELD);
      const control = t.store.get<any>('control', null);
      assert.deepEqual([control.paused.until, control.paused.by], [null, 'settings']);
      assert.equal(control.notes.length, 1, 'what waits for the autopilot stays');
      const data = await t.data();
      assert.deepEqual([data.state, data.why], ['needed', why]);
      assert.deepEqual(data.notice, { text: why === 'fix' ? say.PAUSED_TO_CORRECT : say.PAUSED_UNREADABLE, alert: false });
      assert.deepEqual(t.setup.quietBadge().autopilot.notice, data.notice);
      assert.equal(t.setup.quietBadge().needs, 0);
      const pause = await t.call('POST', '/api/autopilot/pause', { mode: 'open' });
      assert.deepEqual([pause.status, pause.body], [200, { paused: true }]);
      assert.equal((await t.call('POST', '/api/autopilot/resume')).status, 409);
      assert.match(text(), HELD);
    });

    it(`end with one way to go on, "Start sending", and with the channels of the form: ${what}`, async () => {
      const memory = await sending();
      damage();
      const t = await server(memory);
      const values = madeUp();
      values.channels = { linkedin: false, email: true, whatsapp: false, apollo: false };
      assert.equal((await t.call('POST', '/api/setup/save', { values })).status, 200);
      assert.deepEqual((await t.call('POST', '/api/autopilot/pause', { mode: 'open' })).body, { paused: true }, 'also in the second before the restart');
      await settle();
      const after = await server(memory);
      assert.match(text(), HELD);
      assert.match(text(), /- LinkedIn: OFF\n- Email: ON\n- WhatsApp: OFF/);
      assert.match(text(), /A note/);
      const control = after.store.get<any>('control', null);
      assert.deepEqual([control.channels.linkedin.on, control.channels.email.on, control.channels.whatsapp.on], [false, true, false]);
      const data = await after.data();
      assert.equal(data.state, 'checklist');
      assert.equal(data.notice, null);
      const start = data.checklist.at(-1);
      assert.deepEqual([start?.id, start?.done], ['start', false]);
      assert.equal(data.checklist.find((row) => row.id === 'accounts')?.done, true, 'what was ticked stays ticked');
      assert.equal(after.store.get<any>('setup.progress', null).started, false, 'so Resume is refused');
    });
  }

  it('are noticed by the server that is running, too: a broken file at the second look, any other at once', async () => {
    const memory = await sending();
    const t = await server(memory);
    await t.data();
    assert.match(text(), /^Autopilot: RUNNING$/m);
    fs.writeFileSync(SETTINGS, fs.readFileSync(SETTINGS, 'utf8').slice(0, 900));
    t.setup.look();
    await settle();
    assert.match(text(), /^Autopilot: RUNNING$/m, 'it may be half written');
    t.setup.look();
    await settle();
    assert.match(text(), HELD);
    assert.equal((await t.data()).state, 'ready', 'the screens stay');

    const other = await sending();
    const now = await server(other);
    fs.rmSync(SETTINGS);
    assert.equal((await now.data()).state, 'needed');
    assert.match(text(), HELD);
  });

  it('say so when the pause cannot be written, and try again at the next look', async () => {
    const memory = await sending();
    fs.rmSync(SETTINGS);
    fs.chmodSync(OUTREACH, 0o500);
    let t: Rig;
    try {
      t = await server(memory);
      assert.deepEqual((await t.data()).notice, { text: say.NOT_PAUSED, alert: true });
      const badge = t.setup.quietBadge();
      assert.equal(badge.needs, 1);
      assert.deepEqual(badge.alerts, [{ id: 'pause-failed', title: 'HQ could not pause the autopilot.' }]);
      const pause = await t.call('POST', '/api/autopilot/pause', { mode: 'open' });
      assert.equal(pause.status, 500);
      assert.equal(pause.body.error.message, say.NOT_PAUSED);
    } finally {
      fs.chmodSync(OUTREACH, 0o700);
    }
    assert.deepEqual((await t.data()).notice, { text: say.PAUSED_UNREADABLE, alert: false });
    assert.match(text(), HELD);
  });

  it('undo a RUNNING that something else writes meanwhile', async () => {
    const memory = await sending();
    fs.rmSync(SETTINGS);
    const t = await server(memory);
    fs.writeFileSync(CONTROL, 'Autopilot: RUNNING\n');
    await t.data();
    assert.match(text(), HELD);
  });

  it('change nothing for a founder who never started, and promise no more than is so', async () => {
    const t = await server(new Map());
    const first = await t.data();
    assert.deepEqual([first.why, first.notice], ['first', null]);
    assert.equal((await t.call('POST', '/api/autopilot/pause', { mode: 'open' })).status, 409);
    assert.ok(!fs.existsSync(OUTREACH));
    assert.equal((await t.call('POST', '/api/setup/save', { values: madeUp() })).status, 200);
    await settle();
    fs.rmSync(SETTINGS);
    const again = await server(t.memory);
    assert.equal((await again.data()).notice, null);
    assert.match(text(), HELD);
  });
});

describe('a folder that macOS closes to HQ, with settings that are fine', () => {
  it('stores and writes nothing at the start, and goes on as before once it is open again', async () => {
    const memory = await sending();
    await server(memory);
    const before = JSON.stringify([...memory]);
    const file = text();
    fs.chmodSync(OUTREACH, 0);
    try {
      const t = await server(memory);
      assert.notEqual((await t.data()).state, 'needed');
      assert.equal(JSON.stringify([...memory]), before);
    } finally {
      fs.chmodSync(OUTREACH, 0o700);
    }
    await server(memory);
    assert.equal(JSON.stringify([...memory]), before);
    assert.equal(text(), file);
  });
});

describe('a task that reads another folder', () => {
  const OLD = path.join(HOME, 'Desktop', 'First Try');
  const OLD_CONTROL = path.join(OLD, 'dashboard-control.md');
  const old = (): void => {
    fs.mkdirSync(OLD, { recursive: true });
    fs.writeFileSync(OLD_CONTROL, '# My switches\n\nAutopilot: RUNNING\n- Email: ON\n');
    makeTask({ text: `Read this and/or stop: ${OLD_CONTROL}, first in every run.\n` });
  };

  it('is paused as soon as the setup screens show, with the rest of that file as it was', async () => {
    old();
    const t = await server(new Map());
    assert.equal(text(OLD_CONTROL), '# My switches\n\nAutopilot: PAUSED until the founder resumes\n- Email: ON\n');
    assert.deepEqual((await t.data()).notice, { text: say.PAUSED_UNREADABLE, alert: false });
    assert.equal(t.memory.has('control'), false, 'HQ takes nothing over from it');
  });

  it('is paused when the setup is saved, and at a first start with settings that Claude wrote', async () => {
    old();
    const t = await server(new Map());
    fs.writeFileSync(OLD_CONTROL, 'Autopilot: RUNNING\n');
    assert.equal((await t.call('POST', '/api/setup/save', { values: madeUp() })).status, 200);
    assert.match(text(OLD_CONTROL), HELD);
    assert.match(text(), HELD);

    emptyHome();
    old();
    writeSettings(madeUp());
    fs.mkdirSync(OUTREACH, { recursive: true });
    await server(new Map());
    assert.match(text(OLD_CONTROL), HELD);
    assert.match(text(), HELD);
  });

  it('cannot be paused when its text names no such file: HQ says to switch it off', async () => {
    makeTask({ text: 'Write to ten people every hour, whatever happens.\n' });
    const t = await server(new Map());
    assert.deepEqual((await t.data()).notice, { text: say.NOT_PAUSED, alert: true });
    makeTask({ enabled: false });
    assert.equal((await t.data()).notice, null, 'a task that is switched off sends nothing');
  });

  it('is found by the path in its text, with spaces, "~" or the bare name in its own folder', () => {
    fs.mkdirSync(OLD, { recursive: true });
    fs.writeFileSync(OLD_CONTROL, 'Autopilot: RUNNING\n');
    for (const [words, cwd] of [
      [`cat "${OLD_CONTROL}"`, ''],
      ['Read ~/Desktop/First Try/dashboard-control.md and/or stop.', ''],
      ['Read dashboard-control.md first.', OLD],
    ] as const) {
      makeTask({ text: words });
      assert.deepEqual(namedFolders({ file: TASK_FILE, cwd }, HOME), [OLD], words);
    }
    makeTask({ text: 'Read /nowhere/dashboard-control.md.' });
    assert.deepEqual(namedFolders({ file: TASK_FILE, cwd: '' }, HOME), []);
    makeTask({ text: 'No file.' });
    assert.equal(namedFolders({ file: TASK_FILE, cwd: '' }, HOME), null);
  });
});

describe('Edit setup and the checklist', () => {
  it('Edit setup does not bring back a control file that is gone', async () => {
    const memory = await sending();
    fs.rmSync(CONTROL);
    const t = await server(memory);
    const values = madeUp();
    values.limits.bookingsPer24h = 4;
    assert.equal((await t.call('POST', '/api/setup/save', { values })).status, 200);
    assert.ok(!fs.existsSync(CONTROL), 'gone means paused, and HQ itself finds that out next');
  });

  it('the checklist does not say "Sending is on" while the autopilot is paused', async () => {
    const memory = await sending();
    const t = await server(memory);
    const start = async () => (await t.data()).checklist.at(-1);
    assert.equal((await start())?.detail, say.START_DONE);
    t.store.set('control', { ...t.store.get<any>('control', null), paused: { until: null, askedAt: '2026-12-22T10:00:00+03:00' } });
    assert.equal((await start())?.detail, say.START_PAUSED);
  });
});
