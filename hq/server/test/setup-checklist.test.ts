/** First-run setup: Edit setup, the first start, the scheduled task and the checklist. */
// The made-up Mac comes first: it sets the variables HQ reads when it loads.
import { CONTROL, DATA, emptyHome, HOME, KIT, madeUp, makeTask, mode, OUTREACH, ROOT, SETTINGS, snapshot, TASK_FILE, TIMETABLE, writeSettings } from './fixtures/setup/world.ts';
import { rig, settle } from './fixtures/setup/rig.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, it } from 'node:test';

const say = await import('../src/setup/messages.ts');
const { automaticMode, splitInstructions } = await import('../src/setup/task.ts');

type Rig = ReturnType<typeof rig>;

const rendered = (): string => fs.readFileSync(path.join(OUTREACH, '.kit', 'autopilot-SKILL.md'), 'utf8');
const row = async (t: Rig, id: string) => {
  const found = (await t.data()).checklist.find((r) => r.id === id);
  assert.ok(found, id);
  return found;
};

/** Saves on the screens, then hands back the server as it is after the restart. */
async function saved(change: (values: Record<string, any>) => void = () => undefined, memory = new Map<string, string>()): Promise<Rig> {
  const values = madeUp();
  change(values);
  const answer = await rig({}, memory).call('POST', '/api/setup/save', { values });
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  await settle();
  return rig({}, memory);
}

/** What the autopilot appends to dashboard-ack.md. */
function ack(at: Date): void {
  const riyadh = new Date(at.getTime() + 3 * 3600_000).toISOString();
  fs.appendFileSync(
    path.join(OUTREACH, 'dashboard-ack.md'),
    `- ${riyadh.slice(0, 10)} ${riyadh.slice(11, 16)} | state=paused | channels=linkedin:off,email:on,whatsapp:on | applied=none | failed=none\n`,
  );
}

const addPerson = (): void => {
  fs.appendFileSync(path.join(OUTREACH, 'prospects.csv'), '1,Dana Madeup,Manager,Example School,Dammam,A,,,todo,,dana@example.com,\n');
};

beforeEach(() => emptyHome());

describe('Edit setup', () => {
  it('never pauses a running autopilot and never touches the switches', async () => {
    const memory = new Map<string, string>();
    const t = await saved(undefined, memory);
    const state = t.store.get<any>('control', null);
    state.paused = null;
    state.channels.linkedin = { on: true, changedAt: '2026-12-22T10:00:00+03:00' };
    t.store.set('control', state);
    fs.writeFileSync(CONTROL, 'Autopilot: RUNNING\n');
    t.store.set('setup.progress', { accounts: true, started: true, closed: true, welcome: false, taskSeenAt: null });

    const after = await saved((values) => {
      values.channels = { linkedin: false, email: false, whatsapp: false, apollo: false };
      values.limits.bookingsPer24h = 4;
    }, memory);
    assert.deepEqual(after.store.get('control', null), state);
    assert.equal(fs.readFileSync(CONTROL, 'utf8'), 'Autopilot: RUNNING\n');
    assert.equal((await after.data()).state, 'ready');
  });

  it('starts a new folder paused, pauses the old one, opens "Start sending" again and moves nothing', async () => {
    const memory = new Map<string, string>();
    const t = await saved(undefined, memory);
    const running = t.store.get<any>('control', null);
    running.channels.email = { on: false, changedAt: null };
    t.store.set('control', { ...running, paused: null, forms: [{ id: 'f-000000', who: 'a-b' }], misses: [{ id: 'm-000000', who: 'a-b' }], ticks: [{ id: 'd-000000' }] });
    t.store.set('setup.progress', { accounts: true, started: true, closed: true, welcome: false, taskSeenAt: null });
    fs.writeFileSync(CONTROL, 'Autopilot: RUNNING\n');
    const others = (): [string, string][] => Object.entries(snapshot(OUTREACH)).filter(([name]) => !name.endsWith('dashboard-control.md') && !name.startsWith('.kit'));
    const old = others();
    const next = path.join(HOME, 'Desktop', 'Elsewhere');
    const after = await saved((values) => (values.outreachFolder = next), memory);
    assert.deepEqual(others(), old);
    for (const file of [CONTROL, path.join(next, 'dashboard-control.md')]) {
      assert.match(fs.readFileSync(file, 'utf8'), /^Autopilot: PAUSED until the founder resumes$/m, file);
    }
    const state = t.store.get<any>('control', null);
    assert.equal(state.paused.until, null);
    assert.equal(state.channels.email.on, false);
    assert.deepEqual([state.forms, state.misses, state.ticks], [[], [], []]);
    const data = await after.data();
    assert.equal(data.state, 'checklist');
    assert.equal((await row(after, 'start')).done, false);
  });
});

describe('the first start', () => {
  const stale = () => ({
    paused: null,
    channels: { linkedin: { on: true, changedAt: null }, email: { on: true, changedAt: null }, whatsapp: { on: true, changedAt: null } },
    notes: [],
    ticks: [],
    forms: [],
  });

  it('is paused with the switches of the settings, over an older running state of another folder', async () => {
    const memory = new Map<string, string>();
    const t = rig({}, memory);
    t.store.set('control', stale());
    t.store.set('setup.controlFolder', path.join(HOME, 'Desktop', 'Old'));
    t.store.set('setup.progress', { accounts: true, started: true, closed: true, welcome: true, taskSeenAt: null });
    fs.mkdirSync(OUTREACH, { recursive: true });
    fs.writeFileSync(CONTROL, 'Autopilot: RUNNING\n', { mode: 0o644 });
    const after = await saved(undefined, memory);
    assert.match(fs.readFileSync(CONTROL, 'utf8'), /^Autopilot: PAUSED until the founder resumes$/m);
    assert.equal(mode(CONTROL), 0o644);
    assert.equal(after.store.get<any>('control', null).channels.linkedin.on, false);
    const data = await after.data();
    assert.equal(data.state, 'checklist');
    assert.equal(data.welcome, false);
    assert.equal(data.checklist.find((r) => r.id === 'accounts')?.done, false);
  });

  it('happens at the start of the server for settings that Claude wrote', async () => {
    writeSettings(madeUp());
    fs.mkdirSync(OUTREACH, { recursive: true });
    fs.writeFileSync(CONTROL, 'Autopilot: RUNNING\n');
    const t = rig();
    const first = await t.setup.firstStart();
    // The state is paused at once, before the folder is touched.
    assert.equal(t.store.get<any>('control', null).paused.until, null);
    assert.equal(fs.readFileSync(CONTROL, 'utf8'), 'Autopilot: RUNNING\n');
    first.write();
    assert.match(fs.readFileSync(CONTROL, 'utf8'), /^Autopilot: PAUSED/m);
    assert.equal((await row(t, 'start')).done, false);
    // The next start changes nothing, running or not.
    t.store.set('control', { ...t.store.get<any>('control', null), paused: null });
    fs.writeFileSync(CONTROL, 'Autopilot: RUNNING\n');
    (await rig({}, t.memory).setup.firstStart()).write();
    assert.equal(fs.readFileSync(CONTROL, 'utf8'), 'Autopilot: RUNNING\n');
  });

  it('leaves the state of an HQ that was already in use', async () => {
    writeSettings(madeUp());
    const t = rig();
    t.store.set('control', stale());
    (await t.setup.firstStart()).write();
    assert.equal(t.store.get<any>('control', null).paused, null);
    assert.ok(!fs.existsSync(CONTROL));
  });

  it('does nothing while setup is needed', async () => {
    const t = rig();
    (await t.setup.firstStart()).write();
    assert.equal(t.memory.size, 0);
    assert.ok(!fs.existsSync(OUTREACH));
  });
});

describe('the scheduled task', () => {
  const FRONT = '---\r\nname: stage02-autopilot\r\ndescription: "made-up: with colons"\r\nextra:   spaced  \r\n---\r\n';

  it('takes the instructions below its settings block, which stays byte for byte, with a backup', async () => {
    const t = await saved();
    const before = `${FRONT}\r\nOld words.\r\n`;
    makeTask({ text: before });
    assert.equal((await t.data()).task.upToDate, false);
    assert.equal((await row(t, 'task')).detail, say.TASK_OLD);
    const answer = await t.call('POST', '/api/setup/task', {});
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    assert.equal(answer.body.task.upToDate, true);
    const after = fs.readFileSync(TASK_FILE, 'utf8');
    assert.equal(after, `${FRONT}\r\n${rendered().replace(/\s+$/, '')}\n`);
    const backups = fs.readdirSync(path.dirname(TASK_FILE)).filter((name) => name.startsWith('SKILL.md.hq-backup-'));
    assert.equal(backups.length, 1);
    assert.equal(fs.readFileSync(path.join(path.dirname(TASK_FILE), backups[0] as string), 'utf8'), before);
    assert.equal((await row(t, 'task')).done, true);
  });

  it('is up to date whatever the line ends, spaces and last empty lines', async () => {
    const t = await saved();
    makeTask({ text: `---\nname: x\n---\n\n\n${rendered().replace(/\n/g, '  \r\n')}\r\n\r\n` });
    assert.equal((await t.data()).task.upToDate, true);
    fs.appendFileSync(TASK_FILE, 'one more line\n');
    assert.equal((await t.data()).task.upToDate, false);
  });

  it('is never made, and is left alone when its top cannot be read', async () => {
    const t = await saved();
    let answer = await t.call('POST', '/api/setup/task', {});
    assert.deepEqual([answer.status, answer.body.error.message], [409, say.NO_TASK], 'no timetable at all');
    makeTask();
    fs.writeFileSync(TIMETABLE, JSON.stringify({ scheduledTasks: [] }));
    answer = await t.call('POST', '/api/setup/task', {});
    assert.equal(answer.body.error.message, say.NO_TASK);

    makeTask({ text: '---\nname: x\nnever closed\n' });
    answer = await t.call('POST', '/api/setup/task', {});
    assert.equal(answer.body.error.message, say.TASK_TOP_UNREADABLE);
    assert.equal(fs.readFileSync(TASK_FILE, 'utf8'), '---\nname: x\nnever closed\n');

    makeTask();
    fs.rmSync(path.join(OUTREACH, '.kit'), { recursive: true });
    answer = await t.call('POST', '/api/setup/task', {});
    assert.equal(answer.body.error.message, say.NO_INSTRUCTIONS);
    assert.match(fs.readFileSync(TASK_FILE, 'utf8'), /Old words/);
  });

  it('refuses a link in place of the instructions', async () => {
    const t = await saved();
    makeTask();
    const elsewhere = path.join(ROOT, 'other-SKILL.md');
    fs.writeFileSync(elsewhere, 'keep\n');
    fs.rmSync(TASK_FILE);
    fs.symlinkSync(elsewhere, TASK_FILE);
    const answer = await t.call('POST', '/api/setup/task', {});
    assert.equal(answer.status, 500);
    assert.equal(fs.readFileSync(elsewhere, 'utf8'), 'keep\n');
  });

  it('knows which modes ask before each step', () => {
    assert.deepEqual(['auto', 'bypassPermissions', 'default', 'acceptEdits', 'plan', '', 'new'].map(automaticMode), [true, true, false, false, false, null, null]);
    assert.equal(splitInstructions('no block')?.head, '');
    assert.equal(splitInstructions('---\n---\nbody')?.body, 'body');
  });
});

describe('the checklist', () => {
  it('has its eight rows in order, and each ticks from what is there', async () => {
    const t = await saved();
    Object.assign(t.switches.engine, { claudeApp: false, chrome: false, chromeLinked: false });
    Object.assign(t.switches.calendar, { state: 'waiting', message: 'macOS is asking.' });
    let data = await t.data();
    assert.deepEqual(data.checklist.map((r) => r.id), ['claude', 'chrome', 'accounts', 'calendar', 'task', 'people', 'first-run', 'start']);
    assert.deepEqual(data.checklist.filter((r) => r.done), []);
    assert.deepEqual(data.checklist.filter((r) => r.locked).map((r) => r.id), ['first-run', 'start']);
    assert.deepEqual(data.task, { exists: false, upToDate: false, sameTimetable: false, automatic: null, nextRunAt: null });
    assert.equal((await row(t, 'claude')).detail, say.CLAUDE_CLOSED);
    assert.equal((await row(t, 'chrome')).detail, say.CHROME_CLOSED);
    assert.equal((await row(t, 'accounts')).detail, say.accountsToDo(false));
    assert.equal((await row(t, 'calendar')).detail, 'macOS is asking.');
    // The timetable file does not exist yet: the reader's own sentence.
    assert.match((await row(t, 'task')).detail, /Claude app/);

    Object.assign(t.switches.engine, { claudeApp: true, chrome: true });
    assert.equal((await row(t, 'claude')).done, true);
    assert.equal((await row(t, 'chrome')).detail, say.CHROME_UNLINKED);
    assert.equal((await t.call('POST', '/api/setup/accounts', { done: 'yes' })).status, 400);
    await t.call('POST', '/api/setup/accounts', { done: true });
    assert.equal((await row(t, 'accounts')).done, true);
    Object.assign(t.switches.calendar, { state: 'ok', message: '' });
    assert.equal((await row(t, 'calendar')).done, true);

    makeTask({ enabled: false, text: `---\nname: x\n---\n\n${rendered()}` });
    assert.equal((await row(t, 'task')).detail, say.TASK_OFF);
    makeTask({ text: `---\nname: x\n---\n\n${rendered()}`, createdAt: Date.now() - 3600_000 });
    assert.deepEqual([(await row(t, 'task')).done, (await row(t, 'task')).detail], [true, say.TASK_OK]);
    data = await t.data();
    assert.ok(data.task.nextRunAt);
    assert.match((await row(t, 'first-run')).detail, /^Next run: /);
    assert.equal((await row(t, 'first-run')).locked, false);

    assert.equal((await row(t, 'people')).done, false);
    addPerson();
    assert.equal((await row(t, 'people')).detail, say.peopleDone(1));

    // An answer from before the task was made does not count.
    ack(new Date(Date.now() - 2 * 86_400_000));
    assert.equal((await row(t, 'first-run')).done, false);
    assert.equal((await row(t, 'start')).locked, true);
    ack(new Date());
    assert.equal((await row(t, 'first-run')).done, true);
    assert.deepEqual([(await row(t, 'start')).done, (await row(t, 'start')).locked, (await row(t, 'start')).detail], [false, false, say.START_READY]);
  });

  it('counts people in the send queue too', async () => {
    const t = await saved();
    fs.appendFileSync(path.join(OUTREACH, 'queue', 'send-queue.csv'), '1,Example School,Dana Madeup,dana@example.com,A,Hello,"Two\nlines",x\n');
    assert.equal((await row(t, 'people')).done, true);
  });

  it('names a task that asks before each step, and another timetable or model', async () => {
    const t = await saved();
    makeTask({ mode: 'default', text: rendered() });
    assert.equal((await row(t, 'task')).detail, say.TASK_ASKS);
    assert.equal((await row(t, 'task')).done, false);
    assert.equal((await t.data()).task.automatic, false);
    for (const change of [{ cron: '0 8-21 * * *' }, { model: 'claude-opus-5' }]) {
      makeTask({ ...change, text: rendered() });
      const data = await t.data();
      assert.equal(data.task.sameTimetable, false);
      assert.equal((await row(t, 'task')).detail, say.TASK_TIMING);
    }
    // The same times written another way are the same.
    makeTask({ cron: '0,30 8-21 * * *', model: 'claude-sonnet-5-6[1m]', text: rendered() });
    assert.equal((await t.data()).task.sameTimetable, true);
  });

  it('starts sending only when the rows above are done, then is ready, with the strip until closed', async () => {
    const t = await saved();
    let answer = await t.call('POST', '/api/setup/start', {});
    assert.equal(answer.status, 409);
    assert.equal(answer.body.error.message, say.notReady(say.TITLES.accounts));
    assert.equal(t.switches.resumes, 0);

    await t.call('POST', '/api/setup/accounts', { done: true });
    makeTask({ createdAt: Date.now() - 3600_000, text: rendered() });
    addPerson();
    ack(new Date());
    // Checked again on the server, at the moment of the press.
    t.switches.engine.chrome = false;
    answer = await t.call('POST', '/api/setup/start', {});
    assert.equal(answer.body.error.message, say.notReady(say.TITLES.chrome));
    t.switches.engine.chrome = true;

    answer = await t.call('POST', '/api/setup/start', {});
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    assert.equal(t.switches.resumes, 1);
    assert.equal(answer.body.state, 'ready');
    assert.equal(answer.body.welcome, true);
    assert.equal(answer.body.checklist.at(-1).done, true);
    await t.call('POST', '/api/setup/start', {});
    assert.equal(t.switches.resumes, 1);
    assert.equal((await t.call('POST', '/api/setup/close', { what: 'everything' })).status, 400);
    answer = await t.call('POST', '/api/setup/close', { what: 'welcome' });
    assert.equal(answer.body.welcome, false);
    assert.equal(answer.body.state, 'ready');
  });

  it('reads only the outreach folder, never a folder marked never to be read', async () => {
    const t = await saved();
    const before = snapshot(HOME);
    await t.data();
    assert.deepEqual(snapshot(HOME), before);
  });
});

describe('quiet answers while setup is needed', () => {
  it('has the shapes of Health and the badge with nothing from any folder', async () => {
    const t = rig({ tasks: () => assert.fail('timetable'), calendar: () => assert.fail('calendar') });
    const health = t.setup.quietHealth();
    assert.equal(health.sources[0]?.message, say.SETUP_NEEDED);
    assert.equal(health.calendar.message, say.CALENDAR_LATER);
    assert.equal(health.engine.autopilot.controllable, false);
    const badge = t.setup.quietBadge();
    assert.deepEqual([badge.needs, badge.topNeeds, badge.nextCall, badge.forms], [0, [], null, []]);
    assert.ok(!fs.existsSync(path.join(DATA, 'hq.sqlite')));
    assert.ok(!fs.existsSync(SETTINGS));
    assert.ok(fs.existsSync(KIT));
  });
});
