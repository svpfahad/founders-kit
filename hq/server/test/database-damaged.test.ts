/** A damaged database is kept under another name. HQ goes on with a new one, paused, and says so on Home. */
import { DATA_DIR } from './helpers/env-copy.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, it } from 'node:test';
import { CONTROL_FILE, controlText, installControls, startRunning } from './helpers/control.ts';

const { closeDb, database, getValue, setValue } = await import('../src/db.ts');
const { createApp } = await import('../src/app.ts');
const { Hub } = await import('../src/events.ts');
const { resumeAutopilot } = await import('../src/control.ts');
const { buildHome, gather } = await import('../src/screens.ts');

installControls();
const NOW = new Date('2026-12-20T16:45:00Z');
const FILE = path.join(DATA_DIR, 'hq.sqlite');
const kept = () => fs.readdirSync(DATA_DIR).filter((name) => name.includes('.damaged-')).sort();

const DAMAGE: [string, () => void][] = [
  ['nothing but zeros', () => fs.writeFileSync(FILE, Buffer.alloc(16_384))],
  ['another kind of file', () => fs.writeFileSync(FILE, 'not a database, but text that is long enough to be read as one. '.repeat(200))],
  ['holes in the middle', () => {
    const bytes = fs.readFileSync(FILE);
    bytes.fill(0x5a, 4096);
    fs.writeFileSync(FILE, bytes);
  }],
];

beforeEach(async () => {
  closeDb();
  for (const name of fs.readdirSync(DATA_DIR)) fs.rmSync(path.join(DATA_DIR, name), { recursive: true, force: true });
  await startRunning(NOW);
  for (let i = 0; i < 40; i += 1) setValue(`filler-${i}`, 'x'.repeat(2000));
  closeDb();
});

describe('a damaged database', () => {
  for (const [what, damage] of DAMAGE) {
    it(`does not stop HQ from starting, and the autopilot is paused: ${what}`, () => {
      damage();
      const bytes = fs.readFileSync(FILE);
      const home = buildHome(gather(NOW));
      assert.match(kept()[0] ?? '', /^hq\.sqlite\.damaged-\d{8}-\d{4}$/);
      assert.deepEqual(fs.readFileSync(path.join(DATA_DIR, kept()[0] as string)), bytes);
      assert.equal(home.engine.autopilot.notice?.text, 'HQ’s database was damaged, so HQ started with a new one and paused the autopilot. Press Resume to go on.');
      assert.match(controlText(), /^Autopilot: PAUSED until the founder resumes$/m);
      assert.equal(home.engine.autopilot.paused?.until, null);
      resumeAutopilot(NOW);
      assert.match(controlText(), /^Autopilot: RUNNING$/m);
      assert.equal(buildHome(gather(NOW)).engine.autopilot.notice, undefined, 'the line goes with Resume');
    });
  }

  it('is set aside with the two files SQLite has beside it', () => {
    fs.writeFileSync(FILE, 'not a database. '.repeat(500));
    fs.writeFileSync(`${FILE}-wal`, 'left over');
    fs.writeFileSync(`${FILE}-shm`, 'left over too');
    getValue('control', null);
    const names = kept();
    assert.equal(names.length, 3, names.join(', '));
    assert.ok(names.some((name) => name.endsWith('-wal')) && names.some((name) => name.endsWith('-shm')));
    assert.equal(fs.statSync(FILE).mode & 0o777, 0o600);
  });

  it('that breaks while the server runs gives a plain answer, and the next look is on a new one', async () => {
    const TOKEN = 'c'.repeat(64);
    const app = createApp({ token: TOKEN, hub: new Hub(), chatsCan: () => ({ run: false, reason: 'x' }) });
    const ask = () => app.request('/api/home', { headers: { host: '127.0.0.1:47821', authorization: `Bearer ${TOKEN}` } });
    assert.equal((await ask()).status, 200);
    const fd = fs.openSync(FILE, 'r+');
    const size = fs.fstatSync(fd).size;
    fs.writeSync(fd, Buffer.alloc(size, 0x5a), 0, size, 0);
    fs.closeSync(fd);
    for (const end of ['-wal']) if (fs.existsSync(FILE + end)) fs.truncateSync(FILE + end, 0);
    // SQLite keeps what it read in memory: this makes it read the file again.
    database().exec('PRAGMA shrink_memory');
    const broken = await ask();
    const { error } = (await broken.json()) as { error: { code: string; message: string } };
    assert.deepEqual([broken.status, error.code], [500, 'database']);
    assert.match(error.message, /^HQ's database was damaged\. /);
    assert.equal((await ask()).status, 200);
    assert.ok(kept().length > 0);
    assert.match(fs.readFileSync(CONTROL_FILE, 'utf8'), /^Autopilot: PAUSED until the founder resumes$/m);
  });
});
