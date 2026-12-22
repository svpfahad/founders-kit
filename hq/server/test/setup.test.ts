/** First-run setup: states, the refusals of the routes, checking and saving. */
// The made-up Mac comes first: it sets the variables HQ reads when it loads.
import { CONTROL, copyKit, DATA, emptyHome, HOME, KIT, madeUp, mode, OUTREACH, ROOT, SETTINGS, snapshot, writeSettings } from './fixtures/setup/world.ts';
import { backups, rig, settle } from './fixtures/setup/rig.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, it } from 'node:test';

const { kitRootFrom, parseRender } = await import('../src/setup/kit.ts');
const say = await import('../src/setup/messages.ts');

const read = (file: string): any => JSON.parse(fs.readFileSync(file, 'utf8'));
const keysOf = (value: unknown, prefix = ''): string[] =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? Object.entries(value).flatMap(([key, inner]) => keysOf(inner, prefix ? `${prefix}.${key}` : key))
    : [prefix];

/** Everything console.error says while `work` runs. */
async function logged(work: () => Promise<unknown>): Promise<string> {
  const lines: string[] = [];
  const before = console.error;
  console.error = (...args: unknown[]) => void lines.push(args.map(String).join(' '));
  try {
    await work();
  } finally {
    console.error = before;
  }
  return lines.join('\n');
}

/** A copy of the kit whose render.mjs does what `behave` says. */
function fakeKit(name: string, behave: string): string {
  const kit = copyKit(path.join(ROOT, name));
  fs.copyFileSync(new URL('./fixtures/setup/fake-render.mjs', import.meta.url), path.join(kit, 'scripts', 'render.mjs'));
  fs.writeFileSync(path.join(kit, 'scripts', 'behave'), behave);
  return kit;
}
const behave = (kit: string, how: string): void => fs.writeFileSync(path.join(kit, 'scripts', 'behave'), how);

beforeEach(() => emptyHome());

describe('states', () => {
  it('needs setup with no settings file: empty personal fields, and reads nothing', async () => {
    const t = rig({
      tasks: () => assert.fail('the timetable was read'),
      calendar: () => assert.fail('the calendar was read'),
    });
    const { status, body } = await t.call('GET', '/api/setup');
    assert.equal(status, 200);
    assert.equal(body.state, 'needed');
    assert.equal(body.why, 'first');
    assert.deepEqual(body.problems, []);
    assert.deepEqual(body.checklist, []);
    assert.equal(body.kitMissing, '');
    assert.equal(body.values.founder.fullName, '');
    assert.equal(body.values.email.gmail, '');
    assert.equal(body.values.venture.name, '');
    assert.equal(body.values.outreachFolder, '');
    assert.deepEqual(body.values.neverRead, []);
    assert.deepEqual(body.values.venture.segments.map((s: any) => s.code), ['A', 'B', 'C']);
    assert.equal(body.values.hq, true);
    // What is not personal starts with the kit's usual value.
    assert.equal(body.values.limits.emailsPer24h, body.example.limits.emailsPer24h);
    assert.equal(body.example.founder.fullName, 'Sara Example');
    assert.ok(body.rules.maxLength['founder.fullName']);
    assert.equal(body.messages.finish, say.finishMessage(KIT));
    assert.equal(body.messages.refresh, say.refreshMessage(KIT));
    assert.equal(t.memory.size, 0);
    assert.ok(!fs.existsSync(path.join(HOME, '.founders-kit')));
  });

  it('says broken for a file that is not JSON, and starts the form empty', async () => {
    for (const text of ['{ not json', '', '[]', '"words"']) {
      fs.mkdirSync(path.dirname(SETTINGS), { recursive: true });
      fs.writeFileSync(SETTINGS, text);
      const { body } = await rig().call('GET', '/api/setup');
      assert.equal(body.state, 'needed', text);
      assert.equal(body.why, 'broken', text);
      assert.deepEqual(body.problems, [{ key: '', message: say.FILE_BROKEN }]);
      assert.equal(body.values.founder.fullName, '');
    }
  });

  it('says what to correct in a file the checks refuse, and keeps what is in it', async () => {
    const values = madeUp();
    values.venture.name = '';
    values.programme.interviewsNeeded = 'a dozen';
    delete values.founder.signature;
    writeSettings(values);
    const data = await rig().data();
    assert.equal(data.state, 'needed');
    assert.equal(data.why, 'fix');
    const keys = data.problems.map((p) => p.key);
    assert.ok(keys.includes('venture.name') && keys.includes('founder.signature') && keys.includes('programme.interviewsNeeded'), keys.join());
    assert.equal(data.values.founder.fullName, 'Noor Testwell');
    assert.equal(data.values.founder.signature, '');
  });

  it('keeps the screens whole when whole groups of the file have the wrong kind', async () => {
    writeSettings({ founder: 'Noor', venture: { segments: 'two', assumptions: [1, null] }, calls: [], neverRead: 7 });
    const data = await rig().data();
    assert.equal(data.why, 'fix');
    assert.equal(data.values.founder.firstName, '');
    assert.equal(data.values.venture.segments.length, 3);
    assert.deepEqual(data.values.venture.assumptions, ['', '']);
    assert.deepEqual(data.values.neverRead, []);
    assert.ok(Array.isArray(data.values.calls.days));
  });

  it('shows the checklist for usable settings, and is ready once it is closed', async () => {
    writeSettings(madeUp());
    const t = rig();
    assert.equal((await t.data()).state, 'checklist');
    const closed = await t.call('POST', '/api/setup/close', { what: 'checklist' });
    assert.equal(closed.status, 200);
    assert.equal(closed.body.state, 'ready');
    assert.equal(closed.body.checklist.length, 8);
  });

  it('asks to connect settings that were made for use without HQ', async () => {
    writeSettings({ ...madeUp(), hq: false });
    const data = await rig().data();
    assert.equal(data.state, 'needed');
    assert.deepEqual(data.problems, [{ key: 'hq', message: say.WITHOUT_HQ }]);
  });

  it('does not close HQ when the due date passes later, but does when the saved date had passed', async () => {
    const values = madeUp();
    values.programme.dueDate = '2027-01-17';
    writeSettings(values);
    const saved = new Date('2026-12-22T09:00:00+03:00');
    fs.utimesSync(SETTINGS, saved, saved);
    const t = rig();
    t.switches.now = new Date('2027-02-01T09:00:00+03:00');
    assert.equal((await t.data()).state, 'checklist');
    // Saving it again is another matter: the date has to be moved.
    const checked = await t.call('POST', '/api/setup/check', { values });
    assert.deepEqual(checked.body.problems.map((p: any) => p.key), ['programme.dueDate']);

    values.programme.dueDate = '2026-12-01';
    writeSettings(values);
    fs.utimesSync(SETTINGS, saved, saved);
    assert.equal((await rig().data()).why, 'fix');
  });

  it('completes an older settings file after an update instead of asking again', async () => {
    const values = madeUp();
    delete values.calendar;
    delete values.models;
    delete values.schedule.fullRunEveryHours;
    delete values.afterCall;
    writeSettings(values);
    const data = await rig().data();
    assert.equal(data.state, 'checklist');
    assert.equal(data.values.models.briefs, data.example.models.briefs);
    assert.equal(data.values.afterCall.portalSubmit, 'founder');
  });

  it('restarts once when the settings were written by something else while setup showed', async () => {
    const t = rig();
    await t.data();
    writeSettings(madeUp());
    assert.equal((await t.data()).state, 'checklist');
    t.setup.look();
    t.setup.look();
    t.setup.look();
    await settle();
    assert.equal(t.switches.restarts, 1);
  });

  it('does not restart for settings it started with', async () => {
    writeSettings(madeUp());
    const t = rig();
    await t.data();
    t.setup.look();
    t.setup.look();
    await settle();
    assert.equal(t.switches.restarts, 0);
  });
});

describe("a kit folder that moved", () => {
  const gone = () => path.join(ROOT, 'moved-away');

  it('still runs HQ on usable settings, and says what to do where saving is offered', async () => {
    writeSettings(madeUp());
    const t = rig({ kitRoot: gone });
    const data = await t.data();
    assert.equal(data.state, 'checklist');
    assert.equal(data.kitMissing, say.KIT_NOT_FOUND);
    assert.deepEqual(data.messages, { finish: '', refresh: '' });
    assert.equal(data.values.founder.firstName, 'Noor');
    for (const url of ['/api/setup/save', '/api/setup/check']) {
      const answer = await t.call('POST', url, { values: madeUp() });
      assert.equal(answer.status, 409, url);
      assert.equal(answer.body.error.message, say.KIT_NOT_FOUND);
    }
  });

  it('says so on the first setup', async () => {
    const data = await rig({ kitRoot: () => null }).data();
    assert.equal(data.state, 'needed');
    assert.equal(data.kitMissing, say.KIT_NOT_FOUND);
  });

  it('needs all three files, and notices a kit that cannot be loaded', async () => {
    const kit = copyKit(path.join(ROOT, 'kit-damaged'));
    fs.writeFileSync(path.join(kit, 'scripts', 'kit-config.mjs'), 'export const RULES = {');
    const out = await logged(async () => assert.equal((await rig({ kitRoot: () => kit }).data()).kitMissing, say.KIT_DAMAGED));
    assert.match(out, /kit could not be loaded/);
    fs.rmSync(path.join(kit, 'scripts', 'render.mjs'));
    assert.equal((await rig({ kitRoot: () => kit }).data()).kitMissing, say.KIT_NOT_FOUND);
  });

  it('takes the folder from HQ_KIT_ROOT, else from config.json in the data folder', () => {
    assert.equal(kitRootFrom({ HQ_KIT_ROOT: '/made/up' }, DATA), '/made/up');
    assert.equal(kitRootFrom({}, DATA), null);
    fs.writeFileSync(path.join(DATA, 'config.json'), JSON.stringify({ port: 1, kitRoot: '/made/up/kit' }));
    assert.equal(kitRootFrom({}, DATA), '/made/up/kit');
    fs.writeFileSync(path.join(DATA, 'config.json'), JSON.stringify({ kitRoot: 'relative' }));
    assert.equal(kitRootFrom({}, DATA), null);
  });
});

describe('the routes', () => {
  it('refuses every other /api request while setup is needed, except health, events, meta and badge', async () => {
    const t = rig();
    for (const url of ['/api/home', '/api/tasks', '/api/anything']) {
      const answer = await t.call('GET', url);
      assert.equal(answer.status, 409, url);
      assert.deepEqual(answer.body.error, { code: 'setup_needed', message: say.SETUP_NEEDED });
    }
    for (const url of ['/api/health', '/api/health/recheck', '/api/events', '/api/meta', '/api/badge', '/api/setup']) {
      assert.equal((await t.call('GET', url)).status, 200, url);
    }
    writeSettings(madeUp());
    assert.equal((await t.call('GET', '/api/home')).status, 200);
  });

  it('asks for the token, the right origin and host, and X-HQ, like every other route', async () => {
    const t = rig();
    assert.equal((await t.call('GET', '/api/setup', undefined, { authorization: 'Bearer wrong' })).status, 401);
    assert.equal((await t.call('GET', '/api/setup', undefined, { origin: 'https://evil.example' })).status, 403);
    assert.equal((await t.call('GET', '/api/setup', undefined, { host: 'evil.example' })).status, 403);
    assert.equal((await t.call('POST', '/api/setup/save', { values: madeUp() }, { 'x-hq': '0' })).status, 403);
    assert.equal((await t.call('POST', '/api/setup/save', { values: madeUp() }, { 'content-type': 'text/plain' })).status, 415);
    assert.ok(!fs.existsSync(SETTINGS));
  });

  it('refuses a body that is too large or not a set of values', async () => {
    const t = rig();
    const large = await t.call('POST', '/api/setup/save', { values: { founder: 'x'.repeat(300_000) } });
    assert.equal(large.status, 413);
    for (const body of ['not json', '{}', '{"values":[1]}', '{"values":"all"}', '{"values":null}']) {
      for (const url of ['/api/setup/save', '/api/setup/check']) {
        const answer = await t.call('POST', url, body);
        assert.equal(answer.status, 400, `${url} ${body}`);
        assert.equal(answer.body.error.message, say.BAD_REQUEST);
      }
    }
    assert.ok(!fs.existsSync(SETTINGS));
  });

  it('refuses the checklist buttons while setup is needed', async () => {
    const t = rig();
    for (const [url, body] of [['accounts', { done: true }], ['task', {}], ['start', {}], ['close', { what: 'welcome' }]] as const) {
      const answer = await t.call('POST', `/api/setup/${url}`, body);
      assert.equal(answer.status, 409, url);
      assert.equal(answer.body.error.code, 'setup_needed');
    }
    assert.equal(t.memory.size, 0);
  });
});

describe('checking', () => {
  it('gives the problems and warnings of the values and writes nothing', async () => {
    const t = rig();
    const values = madeUp();
    values.venture.name = 'two\nlines';
    values.venture.oneLiner = '{{founder.firstName}}';
    values.channels.linkedin = true;
    const before = snapshot(HOME);
    const answer = await t.call('POST', '/api/setup/check', { values });
    assert.equal(answer.status, 200);
    assert.deepEqual(answer.body.problems.map((p: any) => p.key).sort(), ['venture.name', 'venture.oneLiner']);
    assert.ok(answer.body.warnings.some((w: any) => w.key === 'channels.linkedin'));
    assert.deepEqual(snapshot(HOME), before);
  });

  it('accepts an Arabic one-word name and a 240-character venture line', async () => {
    const t = rig();
    const values = madeUp();
    values.founder.fullName = 'نورة';
    values.founder.firstName = 'نورة';
    values.venture.oneLiner = 'a'.repeat(240);
    const answer = await t.call('POST', '/api/setup/check', { values });
    assert.deepEqual(answer.body.problems, []);
  });
});

describe('saving', () => {
  it('writes the settings, private, makes the outreach folder, starts paused and restarts', async () => {
    const t = rig();
    const values = madeUp();
    values.hq = false;
    const answer = await t.call('POST', '/api/setup/save', { values });
    assert.deepEqual(answer, { status: 200, body: { saved: true } });
    assert.equal(mode(path.dirname(SETTINGS)), 0o700);
    assert.equal(mode(SETTINGS), 0o600);
    const saved = read(SETTINGS);
    assert.equal(saved.hq, true);
    assert.equal(saved.founder.fullName, 'Noor Testwell');
    assert.deepEqual(keysOf(saved).sort(), keysOf(read(path.join(KIT, 'kit.config.example.json'))).sort());
    assert.deepEqual(fs.readdirSync(path.dirname(SETTINGS)), ['config.json']);

    const control = fs.readFileSync(CONTROL, 'utf8');
    assert.match(control, /^Autopilot: PAUSED until the founder resumes$/m);
    assert.match(control, /- LinkedIn: OFF\n- Email: ON\n- WhatsApp: ON/);
    assert.equal(t.store.get<any>('control', null).paused.until, null);
    const prompt = fs.readFileSync(path.join(OUTREACH, '.kit', 'autopilot-SKILL.md'), 'utf8');
    assert.match(prompt, /^<!-- hq-controls:start/);
    assert.ok(fs.existsSync(path.join(OUTREACH, 'prospects.csv')));

    await settle();
    assert.equal(t.switches.restarts, 1);
    // The server is about to end: nothing more is taken.
    const again = await t.call('POST', '/api/setup/save', { values });
    assert.equal(again.status, 409);
    assert.equal(again.body.error.message, say.BUSY);
  });

  it('takes one of two saves at once', async () => {
    const t = rig();
    const both = await Promise.all([
      t.call('POST', '/api/setup/save', { values: madeUp() }),
      t.call('POST', '/api/setup/save', { values: madeUp() }),
    ]);
    assert.deepEqual(both.map((a) => a.status).sort(), [200, 409]);
    assert.equal(both.find((a) => a.status === 409)?.body.error.code, 'busy');
    await settle();
    assert.equal(t.switches.restarts, 1);
  });

  it('keeps everything as it was when the values are refused, and logs names only', async () => {
    writeSettings(madeUp());
    const before = snapshot(HOME);
    const t = rig();
    const values = madeUp();
    values.venture.shortTopic = 'SECRET-WORDS {{x}}';
    values.email.gmail = 'SECRET-ADDRESS';
    const out = await logged(async () => {
      const answer = await t.call('POST', '/api/setup/save', { values });
      assert.equal(answer.status, 422);
      assert.deepEqual(answer.body.problems.map((p: any) => p.key).sort(), ['email.gmail', 'venture.shortTopic']);
      assert.doesNotMatch(JSON.stringify(answer.body), /SECRET/);
    });
    assert.match(out, /venture\.shortTopic/);
    assert.doesNotMatch(out, /SECRET/);
    assert.deepEqual(snapshot(HOME), before);
    await settle();
    assert.equal(t.switches.restarts, 0);
  });

  it('keeps the previous file and only the newest ten', async () => {
    writeSettings(madeUp());
    const first = fs.readFileSync(SETTINGS, 'utf8');
    for (let i = 0; i < 12; i += 1) {
      const t = rig();
      const values = madeUp();
      values.limits.bookingsPer24h = i + 1;
      assert.equal((await t.call('POST', '/api/setup/save', { values })).status, 200);
      if (i === 0) {
        const [copy] = await backups();
        const file = path.join(path.dirname(SETTINGS), copy as string);
        assert.equal(fs.readFileSync(file, 'utf8'), first);
        assert.equal(mode(file), 0o600);
      }
    }
    const kept = await backups();
    assert.equal(kept.length, 10);
    assert.equal(read(path.join(path.dirname(SETTINGS), kept[9] as string)).limits.bookingsPer24h, 11);
    assert.equal(read(SETTINGS).limits.bookingsPer24h, 12);
  });

  it('follows no link: settings folder, settings file, outreach folder', async () => {
    const elsewhere = path.join(ROOT, 'elsewhere');
    fs.rmSync(elsewhere, { recursive: true, force: true });
    fs.mkdirSync(elsewhere);

    fs.symlinkSync(elsewhere, path.dirname(SETTINGS));
    let answer = await rig().call('POST', '/api/setup/save', { values: madeUp() });
    assert.equal(answer.status, 409);
    assert.equal(answer.body.error.message, say.SETTINGS_FOLDER_LINK);
    assert.deepEqual(fs.readdirSync(elsewhere), []);

    emptyHome();
    const target = path.join(elsewhere, 'mine.json');
    fs.writeFileSync(target, '{"keep":true}');
    fs.mkdirSync(path.dirname(SETTINGS), { recursive: true });
    fs.symlinkSync(target, SETTINGS);
    answer = await rig().call('POST', '/api/setup/save', { values: madeUp() });
    assert.equal(answer.status, 409);
    assert.equal(answer.body.error.message, say.SETTINGS_FILE_LINK);
    assert.equal(fs.readFileSync(target, 'utf8'), '{"keep":true}');
    assert.ok(fs.lstatSync(SETTINGS).isSymbolicLink());

    emptyHome();
    fs.mkdirSync(path.dirname(OUTREACH), { recursive: true });
    fs.symlinkSync(elsewhere, OUTREACH);
    answer = await rig().call('POST', '/api/setup/save', { values: madeUp() });
    assert.equal(answer.status, 422);
    assert.deepEqual(answer.body.problems.map((p: any) => p.key), ['outreachFolder']);
    assert.deepEqual(fs.readdirSync(elsewhere), ['mine.json']);
  });

  it('overwrites nothing in an outreach folder that already has files', async () => {
    fs.mkdirSync(OUTREACH, { recursive: true });
    fs.writeFileSync(path.join(OUTREACH, 'outreach-log.csv'), 'mine\n');
    assert.equal((await rig().call('POST', '/api/setup/save', { values: madeUp() })).status, 200);
    assert.equal(fs.readFileSync(path.join(OUTREACH, 'outreach-log.csv'), 'utf8'), 'mine\n');
  });

  it('puts the previous file back when the pause note cannot be written', async () => {
    writeSettings(madeUp());
    const first = fs.readFileSync(SETTINGS, 'utf8');
    fs.mkdirSync(CONTROL, { recursive: true });
    const t = rig();
    const values = madeUp();
    values.limits.bookingsPer24h = 3;
    const answer = await t.call('POST', '/api/setup/save', { values });
    assert.equal(answer.status, 500);
    assert.equal(answer.body.error.message, say.PAUSE_NOT_WRITTEN);
    assert.equal(fs.readFileSync(SETTINGS, 'utf8'), first);
    assert.deepEqual(await backups(), []);
    assert.equal(t.store.get('control', null), null);
  });

  it('saves nothing when macOS has not answered, or said no, about the folder', async () => {
    for (const [reach, message] of [['waiting', say.FOLDER_WAITING], ['denied', say.FOLDER_DENIED]] as const) {
      const t = rig({ reach: async () => reach });
      const answer = await t.call('POST', '/api/setup/save', { values: madeUp() });
      assert.equal(answer.status, 409);
      assert.equal(answer.body.error.message, message);
      assert.deepEqual(fs.readdirSync(path.dirname(SETTINGS)), []);
      assert.ok(!fs.existsSync(OUTREACH));
    }
  });

  it('looks at the nearest folder that exists, and gives up waiting', async () => {
    const { reachFolder } = await import('../src/setup/files.ts');
    assert.equal(await reachFolder(path.join(HOME, 'Desktop', 'not', 'yet', 'there'), 5_000), 'ok');
    const closed = path.join(HOME, 'closed');
    fs.mkdirSync(closed, { mode: 0o000 });
    assert.equal(await reachFolder(path.join(closed, 'inside'), 5_000), 'denied');
    fs.chmodSync(closed, 0o700);
  });

  it('refuses settings too large to be read back, and keeps the earlier file', async () => {
    writeSettings(madeUp());
    const first = fs.readFileSync(SETTINGS, 'utf8');
    const values = madeUp();
    values.extra = Array.from({ length: 40_000 }, () => 1);
    const answer = await rig().call('POST', '/api/setup/save', { values });
    assert.equal(answer.status, 409);
    assert.equal(answer.body.error.message, say.TOO_LARGE);
    assert.equal(fs.readFileSync(SETTINGS, 'utf8'), first);
    assert.deepEqual(fs.readdirSync(path.dirname(SETTINGS)), ['config.json']);
  });

  it('refuses in a view-only copy', async () => {
    const { SourceError } = await import('../src/lib/files.ts');
    const t = rig({
      mayChange: () => {
        throw new SourceError('This copy of HQ is view-only, so nothing was changed.');
      },
    });
    const answer = await t.call('POST', '/api/setup/save', { values: madeUp() });
    assert.equal(answer.status, 409);
    assert.match(answer.body.error.message, /view-only/);
    assert.ok(!fs.existsSync(path.dirname(SETTINGS)));
  });
});

describe('a render that does not go well', () => {
  const save = async (kit: string, change: Record<string, unknown> = {}) => {
    const t = rig({ kitRoot: () => kit, renderTimeoutMs: 400 });
    const values = { ...madeUp(), ...change };
    let answer!: { status: number; body: any };
    const out = await logged(async () => {
      answer = await t.call('POST', '/api/setup/save', { values });
    });
    await settle();
    return { ...answer, t, out };
  };

  for (const [how, status, message] of [
    ['refuse', 422, null],
    ['hang', 500, say.RENDER_SLOW],
    ['garbage', 500, say.RENDER_FAILED],
    ['fail-real', 500, say.RENDER_FAILED],
    ['refuse-real', 422, null],
  ] as const) {
    it(`leaves the earlier settings as they were: ${how}`, async () => {
      const kit = fakeKit(`kit-${how}`, how);
      writeSettings(madeUp());
      const first = fs.readFileSync(SETTINGS, 'utf8');
      const limits = { ...madeUp().limits, bookingsPer24h: 2 };
      const answer = await save(kit, { limits });
      assert.equal(answer.status, status);
      if (message) assert.equal(answer.body.error.message, message);
      else assert.deepEqual(answer.body.problems, [{ key: 'venture.name', message: 'Fill this in.' }]);
      assert.equal(fs.readFileSync(SETTINGS, 'utf8'), first);
      assert.deepEqual(fs.readdirSync(path.dirname(SETTINGS)), ['config.json']);
      assert.equal(answer.t.switches.restarts, 0);
      assert.doesNotMatch(answer.out, /Noor|Quiet Rooms|somewhere/);
      // The next save works: nothing was left locked.
      behave(kit, 'ok');
      assert.equal((await answer.t.call('POST', '/api/setup/save', { values: madeUp() })).status, 200);
    });
  }

  it('leaves no settings file behind on a first setup whose real run fails', async () => {
    const answer = await save(fakeKit('kit-first', 'fail-real'));
    assert.equal(answer.status, 500);
    assert.deepEqual(fs.readdirSync(path.dirname(SETTINGS)), []);
  });

  it('checks the new settings on a temporary file first, with almost no environment', async () => {
    const kit = fakeKit('kit-env', 'ok');
    process.env.SECRET_TOKEN = 'x';
    assert.equal((await save(kit)).status, 200);
    delete process.env.SECRET_TOKEN;
    const ran = fs.readFileSync(path.join(kit, 'scripts', 'ran'), 'utf8').trim().split('\n');
    assert.deepEqual(ran.map((line) => line.split(' ')[0]), ['check', 'real']);
    for (const line of ran) assert.match(line, /^(check|real) HOME,LANG,PATH(,TZ)?$/);
  });

  it('reads only an answer of the agreed shape that matches the exit code', () => {
    const good = { ok: true, problems: [], warnings: [], written: [], kept: [], error: null };
    assert.deepEqual(parseRender(JSON.stringify(good), 0), { kind: 'ok' });
    const refused = { ...good, ok: false, problems: [{ key: 'founder.firstName', message: 'Fill this in.' }] };
    assert.equal(parseRender(JSON.stringify(refused), 2).kind, 'refused');
    for (const [text, code] of [
      [JSON.stringify(good), 1],
      [JSON.stringify(good), 2],
      [JSON.stringify(refused), 0],
      [`${JSON.stringify(good)}\nmore`, 0],
      ['', 0],
      ['[]', 0],
      [JSON.stringify({ ok: true }), 0],
      [JSON.stringify({ ...refused, problems: [{ key: '../x', message: 'm' }] }), 2],
      [JSON.stringify({ ...good, ok: false, error: 'boom' }), 1],
    ] as const) {
      assert.equal(parseRender(text, code).kind, 'failed', `${text} ${code}`);
    }
  });
});
