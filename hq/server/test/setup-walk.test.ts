/**
 * The whole way from an empty home to "ready" with the real server process: save, the restart, the
 * eight rows, Start sending, and an edit afterwards. The autopilot, Claude and the calendar are
 * stood in for by made-up files.
 */
// The made-up Mac comes first: it sets the variables HQ reads when it loads.
import { CONTROL, DATA, emptyHome, HOME, KIT, madeUp, makeTask, OUTREACH, SETTINGS, snapshot, TASK_FILE, writeSettings } from './fixtures/setup/world.ts';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { after, describe, it } from 'node:test';

const say = await import('../src/setup/messages.ts');
const SERVER = path.resolve(import.meta.dirname, '..', 'src', 'index.ts');

async function freePort(): Promise<number> {
  for (;;) {
    const port = await new Promise<number>((resolve) => {
      const probe = net.createServer();
      probe.listen(0, '127.0.0.1', () => {
        const found = (probe.address() as net.AddressInfo).port;
        probe.close(() => resolve(found));
      });
    });
    // Never the port of an HQ that is really running.
    if (port !== 47821) return port;
  }
}

const running = new Set<ChildProcess>();
after(() => running.forEach((child) => child.kill('SIGKILL')));

interface Server {
  call(method: 'GET' | 'POST', url: string, body?: unknown): Promise<{ status: number; body: any }>;
  /** Resolves with the exit code when the process ends by itself. */
  ended: Promise<number | null>;
  stop(): Promise<number | null>;
  log(): string;
}

async function start(engine: 'running' | 'stopped' = 'running'): Promise<Server> {
  const port = await freePort();
  const child = spawn(process.execPath, [SERVER], {
    env: {
      // $HOME too, so that nothing of this Mac's home is used even by a default.
      HOME,
      PATH: '/usr/bin:/bin',
      TZ: 'Asia/Riyadh',
      HQ_HOME: HOME,
      HQ_DATA_DIR: DATA,
      HQ_KIT_ROOT: KIT,
      HQ_PORT: String(port),
      HQ_FAKE_ENGINE: engine,
      NODE_TEST_CONTEXT: process.env.NODE_TEST_CONTEXT ?? 'child-v8',
      // Whatever this test run itself was started with (a sandbox's guard, say) stays on the server too.
      ...(process.env.NODE_OPTIONS ? { NODE_OPTIONS: process.env.NODE_OPTIONS } : {}),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  running.add(child);
  let log = '';
  const ended = new Promise<number | null>((resolve) => child.on('exit', (code) => resolve(code)));
  void ended.then(() => running.delete(child));
  await new Promise<void>((resolve, reject) => {
    const late = setTimeout(() => reject(new Error(`the server did not start:\n${log}`)), 20_000);
    const listen = (chunk: Buffer): void => {
      log += chunk.toString();
      if (log.includes('listening on')) {
        clearTimeout(late);
        resolve();
      }
    };
    child.stdout?.on('data', listen);
    child.stderr?.on('data', listen);
    void ended.then((code) => reject(new Error(`the server ended with ${code}:\n${log}`)));
  });
  const token = fs.readFileSync(path.join(DATA, 'token'), 'utf8').trim();
  return {
    ended,
    log: () => log,
    stop: () => {
      child.kill('SIGTERM');
      return ended;
    },
    async call(method, url, body) {
      const response = await fetch(`http://127.0.0.1:${port}${url}`, {
        method,
        headers: { authorization: `Bearer ${token}`, ...(method === 'POST' ? { 'x-hq': '1', 'content-type': 'application/json' } : {}) },
        ...(method === 'POST' ? { body: JSON.stringify(body ?? {}) } : {}),
      });
      return { status: response.status, body: await response.json() };
    },
  };
}

/** Waits for a process that should end by itself. */
async function exitOf(server: Server, ms = 20_000): Promise<number | null> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`the server did not end:\n${server.log()}`)), ms);
  });
  try {
    return await Promise.race([server.ended, late]);
  } finally {
    clearTimeout(timer);
  }
}

const rows = async (server: Server): Promise<any[]> => (await server.call('GET', '/api/setup')).body.checklist;
const ticked = async (server: Server): Promise<string[]> => (await rows(server)).filter((r) => r.done).map((r) => r.id);
const control = (): string => fs.readFileSync(CONTROL, 'utf8');

function arabic(): Record<string, any> {
  const values = madeUp();
  values.founder = {
    fullName: 'نورة التجريبية',
    firstName: 'نورة',
    signature: 'نورة التجريبية, Civil Engineering, KFUPM',
    background: 'a civil engineering student at KFUPM',
    studentLine: 'a civil engineering student at KFUPM in Saudi Arabia',
  };
  values.channels = { linkedin: false, email: true, whatsapp: true, apollo: false };
  return values;
}

function writeCalendar(): void {
  fs.writeFileSync(
    path.join(DATA, 'calendar.json'),
    JSON.stringify({ version: 1, writtenAt: new Date().toISOString(), access: 'full', calendars: [], events: [] }),
  );
}

function ack(): void {
  const riyadh = new Date(Date.now() + 3 * 3600_000).toISOString();
  fs.appendFileSync(
    path.join(OUTREACH, 'dashboard-ack.md'),
    `- ${riyadh.slice(0, 10)} ${riyadh.slice(11, 16)} | state=paused | channels=linkedin:off,email:on,whatsapp:on | applied=none | failed=none\n`,
  );
}

const rendered = (): string => fs.readFileSync(path.join(OUTREACH, '.kit', 'autopilot-SKILL.md'), 'utf8');
/** A task's text: the block at the top, and the rest. */
const split = (text: string): [string, string] => {
  const end = text.indexOf('\n---\n', 4) + 5;
  return [text.slice(0, end), text.slice(end)];
};

describe('from an empty home to ready, with the real server', () => {
  it('save, restart, eight rows, Start sending, then an edit', { timeout: 180_000 }, async () => {
    emptyHome();

    // No settings: HQ starts, says setup is needed, and stays quiet.
    let server = await start('stopped');
    let setup = (await server.call('GET', '/api/setup')).body;
    assert.deepEqual([setup.state, setup.why, setup.kitMissing], ['needed', 'first', '']);
    assert.equal((await server.call('GET', '/api/home')).status, 409);
    assert.equal((await server.call('GET', '/api/health')).body.sources[0].message, say.SETUP_NEEDED);
    assert.equal((await server.call('GET', '/api/badge')).body.needs, 0);
    assert.deepEqual(snapshot(HOME), {});

    // Save, as a made-up founder with an Arabic name. The process ends by itself, with 0.
    const saved = await server.call('POST', '/api/setup/save', { values: arabic() });
    assert.deepEqual(saved, { status: 200, body: { saved: true } });
    assert.equal(await exitOf(server), 0);
    assert.equal(JSON.parse(fs.readFileSync(SETTINGS, 'utf8')).founder.fullName, 'نورة التجريبية');
    assert.match(control(), /^Autopilot: PAUSED until the founder resumes$/m);
    assert.match(control(), /- LinkedIn: OFF\n- Email: ON\n- WhatsApp: ON/);
    assert.match(rendered(), /نورة/);

    // Started again: the checklist, nothing ticked, still paused.
    server = await start('stopped');
    setup = (await server.call('GET', '/api/setup')).body;
    assert.equal(setup.state, 'checklist');
    assert.equal(setup.values.founder.firstName, 'نورة');
    assert.deepEqual(setup.checklist.map((r: any) => r.id), ['claude', 'chrome', 'accounts', 'calendar', 'task', 'people', 'first-run', 'start']);
    assert.deepEqual(await ticked(server), []);
    assert.equal((await server.call('GET', '/api/home')).status, 200);
    assert.equal((await server.call('GET', '/api/health')).status, 200);
    assert.match(control(), /^Autopilot: PAUSED/m);
    await server.stop();

    // Claude and Chrome are open.
    server = await start('running');
    const sofar = ['claude', 'chrome'];
    assert.deepEqual(await ticked(server), sofar);
    const notYet = async (title: string): Promise<void> => {
      const answer = await server.call('POST', '/api/setup/start');
      assert.equal(answer.status, 409);
      assert.equal(answer.body.error.message, say.notReady(title));
      assert.match(control(), /^Autopilot: PAUSED/m);
    };
    await notYet(say.TITLES.accounts);

    await server.call('POST', '/api/setup/accounts', { done: true });
    assert.deepEqual(await ticked(server), [...sofar, 'accounts']);
    await notYet(say.TITLES.calendar);

    writeCalendar();
    assert.deepEqual(await ticked(server), [...sofar, 'accounts', 'calendar']);
    await notYet(say.TITLES.task);

    // The task Claude makes, with other words in it at first.
    makeTask({ createdAt: Date.now() - 120_000 });
    assert.equal((await rows(server))[4].detail, say.TASK_OLD);
    const updated = await server.call('POST', '/api/setup/task');
    assert.equal(updated.status, 200, JSON.stringify(updated.body));
    assert.deepEqual(await ticked(server), [...sofar, 'accounts', 'calendar', 'task']);
    await notYet(say.TITLES.people);

    fs.appendFileSync(path.join(OUTREACH, 'prospects.csv'), '1,Dana Madeup,Manager,Example School,Dammam,A,,,todo,,dana@example.com,\n');
    assert.deepEqual(await ticked(server), [...sofar, 'accounts', 'calendar', 'task', 'people']);
    await notYet(say.TITLES['first-run']);

    ack();
    assert.deepEqual(await ticked(server), [...sofar, 'accounts', 'calendar', 'task', 'people', 'first-run']);
    assert.match(control(), /^Autopilot: PAUSED/m);

    // Start sending: running, and ready.
    const started = await server.call('POST', '/api/setup/start');
    assert.equal(started.status, 200, JSON.stringify(started.body));
    assert.deepEqual([started.body.state, started.body.welcome], ['ready', true]);
    assert.equal(started.body.checklist.filter((r: any) => r.done).length, 8);
    assert.match(control(), /^Autopilot: RUNNING$/m);
    assert.equal((await server.call('GET', '/api/home')).status, 200);

    // An edit of the settings, with another switch: running stays running, the switches stay.
    const edited = arabic();
    edited.limits.bookingsPer24h = 3;
    edited.channels.whatsapp = false;
    edited.venture.declineAsk = 'the person who pays the power bills';
    assert.equal((await server.call('POST', '/api/setup/save', { values: edited })).status, 200);
    assert.equal(await exitOf(server), 0);
    assert.match(control(), /^Autopilot: RUNNING$/m);
    server = await start('running');
    setup = (await server.call('GET', '/api/setup')).body;
    assert.equal(setup.state, 'ready');
    assert.match(control(), /^Autopilot: RUNNING$/m);
    assert.match(control(), /- WhatsApp: ON/);
    assert.deepEqual([setup.task.exists, setup.task.upToDate], [true, false]);

    // "Update them" writes below the block at the top, which stays byte for byte.
    const before = fs.readFileSync(TASK_FILE, 'utf8');
    const answer = await server.call('POST', '/api/setup/task');
    assert.equal(answer.body.task.upToDate, true, JSON.stringify(answer.body));
    const after = fs.readFileSync(TASK_FILE, 'utf8');
    assert.notEqual(after, before);
    assert.equal(split(after)[0], split(before)[0]);
    assert.equal(split(after)[1].trim(), rendered().trim());
    assert.match(after, /the person who pays the power bills/);
    assert.match(control(), /^Autopilot: RUNNING$/m);

    assert.equal(await server.stop(), 0);
  });

  it('restarts by itself when the settings are written by something else, and starts paused', { timeout: 60_000 }, async () => {
    emptyHome();
    let server = await start();
    assert.equal((await server.call('GET', '/api/setup')).body.state, 'needed');
    writeSettings(arabic());
    assert.equal(await exitOf(server, 40_000), 0);
    server = await start();
    assert.equal((await server.call('GET', '/api/setup')).body.state, 'checklist');
    fs.mkdirSync(OUTREACH, { recursive: true });
    assert.equal(await server.stop(), 0);
  });

  it('writes a paused control file at the start for settings and a folder that are already there', { timeout: 60_000 }, async () => {
    emptyHome();
    writeSettings(arabic());
    fs.mkdirSync(OUTREACH, { recursive: true });
    const server = await start();
    assert.equal((await server.call('GET', '/api/setup')).body.state, 'checklist');
    assert.match(control(), /^Autopilot: PAUSED/m);
    // After setup too, the server watches the file: a change made elsewhere ends it, to start again.
    const changed = arabic();
    changed.limits.bookingsPer24h = 4;
    writeSettings(changed);
    assert.equal(await exitOf(server, 40_000), 0);
  });
});
