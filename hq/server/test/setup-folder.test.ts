/** First-run setup: a project folder in use stays, and HQ never works with other settings than the file's. */
// The made-up Mac comes first: it sets the variables HQ reads when it loads.
import { CONTROL, emptyHome, HOME, madeUp, OUTREACH, SETTINGS, writeSettings } from './fixtures/setup/world.ts';
import { rig, settle } from './fixtures/setup/rig.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, it } from 'node:test';

const say = await import('../src/setup/messages.ts');
const { folderInUse } = await import('../src/setup/folder-use.ts');
const { fileDigest } = await import('../src/lib/path.ts');
const { renderControl } = await import('../src/control.ts');

type Rig = ReturnType<typeof rig>;

const NEXT = path.join(HOME, 'Desktop', 'Elsewhere');
const NEXT_CONTROL = path.join(NEXT, 'dashboard-control.md');
const PAUSED = /^Autopilot: PAUSED/m;
const RUNNING = /^Autopilot: RUNNING$/m;

const read = (file: string): string => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '');
const values = (folder?: string): Record<string, any> => {
  const made = madeUp();
  if (folder !== undefined) made.outreachFolder = folder;
  return made;
};

/** Set up and sending, in the usual folder. */
async function running(memory = new Map<string, string>()): Promise<Rig> {
  const first = await rig({}, memory).call('POST', '/api/setup/save', { values: values() });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  await settle();
  const t = rig({}, memory);
  t.store.set('control', { ...t.store.get<any>('control', null), paused: null });
  t.store.set('setup.progress', { accounts: true, started: true, closed: true, welcome: false, taskSeenAt: null });
  fs.writeFileSync(CONTROL, 'Autopilot: RUNNING\n');
  return t;
}

/** Looks at every control file at each write by HQ: none may say RUNNING while HQ shows paused. */
function watch(t: Rig): { moments: number; wrong: string[]; stop(): void } {
  const seen = { moments: 0, wrong: [] as string[], stop: (): void => undefined };
  const look = (what: string): void => {
    seen.moments += 1;
    const state = t.store.get<{ paused: unknown } | null>('control', null);
    if (state === null || state.paused === null) return;
    for (const file of [CONTROL, NEXT_CONTROL]) if (RUNNING.test(read(file))) seen.wrong.push(`${what}: ${file}`);
  };
  const { renameSync, writeFileSync, writeSync, rmSync } = fs;
  const set = t.store.set;
  const after = <A extends unknown[], R>(name: string, run: (...args: A) => R) => (...args: A): R => {
    const result = run(...args);
    look(name);
    return result;
  };
  fs.renameSync = after('rename', renameSync);
  fs.writeFileSync = after('writeFile', writeFileSync);
  fs.writeSync = after('write', writeSync as (...args: unknown[]) => number) as typeof fs.writeSync;
  fs.rmSync = after('rm', rmSync);
  t.store.set = after('store', set);
  seen.stop = () => Object.assign(fs, { renameSync, writeFileSync, writeSync, rmSync }) && void (t.store.set = set);
  return seen;
}

const onDisk = (): string => [SETTINGS, CONTROL, NEXT_CONTROL].map(read).join('\u0000');

beforeEach(() => emptyHome());

describe('a folder in use', () => {
  const uses: Array<[string, (folder: string) => void]> = [
    ['a person in prospects.csv', (f) => fs.appendFileSync(path.join(f, 'prospects.csv'), '1,Dana Madeup,Manager,Example School,Dammam,A,,,todo,,,\n')],
    ['a call in bookings.csv', (f) => fs.appendFileSync(path.join(f, 'bookings.csv'), 'Dana Madeup,Example School,A,2027-01-03,10:00,,,,,\n')],
    ['a row in outreach-log.csv', (f) => fs.appendFileSync(path.join(f, 'outreach-log.csv'), '2026-12-20,Dana Madeup,Manager,Example School,Dammam,A,email,note,sent,\n')],
    ['a row in queue/sent-log.csv', (f) => fs.appendFileSync(path.join(f, 'queue', 'sent-log.csv'), '1,dana@example.com,sent,10:00,\n')],
    ['a do-not-contact line', (f) => fs.appendFileSync(path.join(f, 'autopilot-state.md'), '\n- DO NOT CONTACT Dana Madeup (Example School, dana@example.com)\n')],
    ['a list that cannot be read', (f) => {
      fs.rmSync(path.join(f, 'bookings.csv'));
      fs.mkdirSync(path.join(f, 'bookings.csv'));
    }],
    ['a list with another first line', (f) => fs.writeFileSync(path.join(f, 'prospects.csv'), 'Dana Madeup,dana@example.com\n')],
    ['notes that cannot be read', (f) => {
      fs.rmSync(path.join(f, 'autopilot-state.md'), { force: true });
      fs.symlinkSync('autopilot-state.md', path.join(f, 'autopilot-state.md'));
    }],
  ];

  for (const [what, use] of uses) {
    it(`is not changed, with ${what}: check and save say why and write nothing`, async () => {
      const t = await running();
      use(OUTREACH);
      const before = onDisk();
      const state = JSON.stringify(t.store.get('control', null));
      const wanted = [{ key: 'outreachFolder', message: say.FOLDER_IN_USE }];
      const checked = await t.call('POST', '/api/setup/check', { values: values(NEXT) });
      assert.deepEqual(checked.body.problems, wanted);
      const answer = await t.call('POST', '/api/setup/save', { values: values(NEXT) });
      assert.equal(answer.status, 422);
      assert.deepEqual(answer.body.problems, wanted);
      assert.equal(onDisk(), before);
      assert.equal(JSON.stringify(t.store.get('control', null)), state);
      assert.equal(fs.existsSync(NEXT), false);
      await settle();
      assert.equal(t.switches.restarts, 0);
    });
  }

  it('is not in use with the first lines only, or without the files', async () => {
    await running();
    assert.equal(folderInUse(OUTREACH), false);
    assert.equal(folderInUse(path.join(HOME, 'nowhere')), false);
  });

  it('may be written another way: with "~", other capitals or a link', async () => {
    const t = await running();
    uses[0]![1](OUTREACH);
    const link = path.join(HOME, 'link');
    fs.symlinkSync(OUTREACH, link);
    for (const folder of [OUTREACH, `${OUTREACH.toUpperCase()}/`, link, '~/Desktop/FounderProject/stage-02-customer-discovery']) {
      const checked = await t.call('POST', '/api/setup/check', { values: values(folder) });
      assert.ok(!checked.body.problems.some((p: any) => p.message === say.FOLDER_IN_USE), folder);
    }
  });
});

describe('a folder that is not in use', () => {
  it('may change: at no moment does a control file say RUNNING while HQ shows paused', async () => {
    const t = await running();
    const seen = watch(t);
    const answer = await t.call('POST', '/api/setup/save', { values: values(NEXT) });
    seen.stop();
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    assert.ok(seen.moments > 4);
    assert.deepEqual(seen.wrong, []);
    assert.match(read(CONTROL), PAUSED);
    assert.match(read(NEXT_CONTROL), PAUSED);
    assert.notEqual(t.store.get<any>('control', null).paused, null);
    assert.equal(t.store.get<any>('setup.progress', null).started, false);
  });

  it('pauses the old folder before the settings name the new one', async () => {
    const t = await running();
    const { renameSync } = fs;
    let oldAtThatMoment = '';
    fs.renameSync = (from, to) => {
      if (to === SETTINGS) oldAtThatMoment = read(CONTROL);
      renameSync(from, to);
    };
    try {
      await t.call('POST', '/api/setup/save', { values: values(NEXT) });
    } finally {
      fs.renameSync = renameSync;
    }
    assert.match(oldAtThatMoment, PAUSED);
  });

  it('goes back to running when the save fails after the pause', async () => {
    const t = await running();
    const settings = read(SETTINGS);
    fs.mkdirSync(NEXT, { recursive: true });
    // The renderer accepts the settings and then cannot write into this folder.
    fs.writeFileSync(path.join(NEXT, '.kit'), 'in the way');
    const seen = watch(t);
    const answer = await t.call('POST', '/api/setup/save', { values: values(NEXT) });
    seen.stop();
    assert.notEqual(answer.status, 200);
    assert.deepEqual(seen.wrong, []);
    assert.equal(read(SETTINGS), settings);
    assert.match(read(CONTROL), RUNNING);
    assert.equal(t.store.get<any>('control', null).paused, null);
    assert.equal(t.store.get<any>('setup.progress', null).started, true);
  });

  it('is not left when the old control file cannot be paused', async () => {
    const t = await running();
    const settings = read(SETTINGS);
    const elsewhere = path.join(HOME, 'other.md');
    fs.writeFileSync(elsewhere, 'Autopilot: RUNNING\n');
    fs.rmSync(CONTROL);
    fs.symlinkSync(elsewhere, CONTROL);
    const answer = await t.call('POST', '/api/setup/save', { values: values(NEXT) });
    assert.equal(answer.status, 500);
    assert.equal(answer.body.error.message, say.PAUSE_NOT_WRITTEN);
    assert.equal(read(SETTINGS), settings);
    assert.equal(t.store.get<any>('control', null).paused, null);
    assert.equal(read(elsewhere), 'Autopilot: RUNNING\n');
  });
});

describe('settings changed by something else', () => {
  /** A server that started with the settings as they are now, with a clock the test turns. */
  function server(memory: Map<string, string>): Rig {
    const t = rig({ startedWith: fileDigest(SETTINGS) }, memory);
    t.switches.now = new Date('2026-12-22T12:00:00+03:00');
    t.app.post('/api/autopilot/resume', (c) => c.json({ reached: 'resume' }));
    t.app.post('/api/notes', (c) => c.json({ reached: 'notes' }));
    t.app.post('/api/autopilot/pause', (c) => {
      fs.writeFileSync(CONTROL, 'Autopilot: PAUSED until the founder resumes\n');
      t.store.set('control', { ...t.store.get<any>('control', null), paused: { until: null, askedAt: '2026-12-22T12:00:00+03:00' } });
      return c.json({});
    });
    return t;
  }
  const change = (folder?: string, bookings = 5): void => {
    const made = values(folder);
    made.limits.bookingsPer24h = bookings;
    writeSettings(made);
  };

  async function setUp(): Promise<Map<string, string>> {
    const memory = new Map<string, string>();
    await running(memory);
    memory.delete('setup.lastRestart');
    return memory;
  }

  it('restarts HQ once the changed file has held still, and refuses changes until then', async () => {
    const t = server(await setUp());
    t.setup.look();
    assert.equal(t.switches.restarts, 0);
    assert.equal((await t.call('POST', '/api/notes')).status, 200);
    change();
    for (const url of ['/api/notes', '/api/autopilot/resume', '/api/setup/start', '/api/setup/task', '/api/setup/accounts']) {
      const answer = await t.call('POST', url, { done: true });
      assert.equal(answer.status, 503, url);
      assert.equal(answer.body.error.message, say.RESTARTING, url);
    }
    assert.equal((await t.call('POST', '/api/setup/save', { values: values() })).status, 503);
    assert.equal((await t.call('GET', '/api/home')).status, 200);
    t.setup.look();
    await settle();
    assert.equal(t.switches.restarts, 0, 'one look is not enough');
    t.setup.look();
    await settle();
    t.setup.look();
    assert.equal(t.switches.restarts, 1);
  });

  it('waits out a broken or half-written file', async () => {
    const t = server(await setUp());
    await t.data();
    const whole = read(SETTINGS);
    fs.writeFileSync(SETTINGS, whole.slice(0, 40));
    for (let i = 0; i < 4; i += 1) t.setup.look();
    await settle();
    assert.equal(t.switches.restarts, 0);
    const answer = await t.call('POST', '/api/notes');
    assert.equal(answer.status, 503);
    assert.equal(answer.body.error.message, say.SETTINGS_UNREADABLE);
    assert.notEqual((await t.data()).state, 'needed', 'the screens do not jump back to setup');
    fs.writeFileSync(SETTINGS, whole);
    assert.equal((await t.call('POST', '/api/notes')).status, 200);
    change();
    t.setup.look();
    t.setup.look();
    await settle();
    assert.equal(t.switches.restarts, 1);
  });

  it('leaves at least 15 seconds between the restarts a changed file causes', async () => {
    const memory = await setUp();
    let restarts = 0;
    let at = Date.parse('2026-12-22T12:00:00+03:00');
    const times: number[] = [];
    let t = server(memory);
    // A minute in which the file changes every five seconds; each restart makes a new server.
    for (let second = 0; second < 90; second += 1, at += 1000) {
      if (second < 60 && second % 5 === 0) change(undefined, 3 + ((second / 5) % 4));
      t.switches.now = new Date(at);
      if (second % 3 === 0) t.setup.look();
      await settle();
      if (t.switches.restarts > 0) {
        restarts += 1;
        times.push(second);
        t = server(memory);
      }
    }
    assert.ok(restarts >= 2, `${restarts}`);
    times.forEach((time, i) => i && assert.ok(time - times[i - 1]! >= 15, times.join(' ')));
    assert.ok(times.filter((time) => time < times[0]! + 60).length < 5, times.join(' '));
    t.setup.look();
    assert.equal(fileDigest(SETTINGS), (t.setup as any).startedWith, 'the last change was taken up');
  });

  it('pauses the other folder too when Pause is pressed before the restart', async () => {
    const t = server(await setUp());
    fs.mkdirSync(NEXT, { recursive: true });
    fs.writeFileSync(NEXT_CONTROL, 'Autopilot: RUNNING\n');
    change(NEXT);
    assert.equal((await t.call('POST', '/api/autopilot/pause')).status, 200);
    assert.match(read(CONTROL), PAUSED);
    assert.match(read(NEXT_CONTROL), PAUSED);
  });

  it('starts a folder that something else moved paused, and never shows paused beside RUNNING', async () => {
    const memory = await setUp();
    fs.renameSync(OUTREACH, NEXT);
    change(NEXT);
    const t = rig({}, memory);
    const seen = watch(t);
    (await t.setup.firstStart()).write();
    seen.stop();
    assert.deepEqual(seen.wrong, []);
    assert.match(read(NEXT_CONTROL), PAUSED);
    assert.notEqual(t.store.get<any>('control', null).paused, null);
    assert.equal(t.store.get<any>('setup.progress', null).started, false);
  });

  it('keeps the switches and the checklist of a folder that was moved whole, and stays paused', async () => {
    const memory = await setUp();
    const before = rig({}, memory);
    const state = before.store.get<any>('control', null);
    state.paused = { until: null, askedAt: '2026-12-22T11:00:00+03:00' };
    state.channels.email = { on: false, changedAt: null };
    const text = renderControl(state, new Date('2026-12-22T11:00:00+03:00'));
    fs.writeFileSync(CONTROL, text);
    before.store.set('control', state);
    before.store.set('controlDigest', fileDigest(CONTROL));
    fs.renameSync(OUTREACH, NEXT);
    change(NEXT);
    const t = rig({}, memory);
    const seen = watch(t);
    (await t.setup.firstStart()).write();
    seen.stop();
    assert.deepEqual(seen.wrong, []);
    assert.equal(read(NEXT_CONTROL), text);
    assert.deepEqual(t.store.get('control', null), state);
    assert.equal(t.store.get<any>('setup.progress', null).started, true);
    assert.equal((await t.data()).state, 'ready');
    assert.equal(fs.existsSync(OUTREACH), false);
  });

  it('pauses the old folder at the start when something else named a new one', async () => {
    const memory = await setUp();
    fs.mkdirSync(NEXT, { recursive: true });
    change(NEXT);
    const t = rig({}, memory);
    const seen = watch(t);
    (await t.setup.firstStart()).write();
    seen.stop();
    assert.deepEqual(seen.wrong, []);
    assert.match(read(CONTROL), PAUSED);
    assert.match(read(NEXT_CONTROL), PAUSED);
  });
});
