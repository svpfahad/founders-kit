/* A pause with an end: HQ itself writes RUNNING into the control file once the end has passed. */
import { installControls, CONTROL_FILE, controlText, startRunning, writeAck } from './helpers/control.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, it, mock } from 'node:test';
import { HOME_COPY } from './helpers/env-copy.ts';

installControls();

const { addNote, endPause, pauseAutopilot, resumeAutopilot } = await import('../src/control.ts');
const { KIT_CONFIG } = await import('../src/config.ts');
const { Hub, startWatching } = await import('../src/events.ts');
const { whenMacAnswers } = await import('../src/lib/access.ts');

const START = new Date('2026-12-20T09:00:00Z');
const minutes = (n: number): Date => new Date(START.getTime() + n * 60_000);
const state = (): string => /^Autopilot: .*$/m.exec(controlText())?.[0] ?? '';
/** The server looks at the pause as soon as macOS has answered it, however long that takes on a busy Mac. */
const tick = (): Promise<void> => whenMacAnswers().then(() => new Promise((resolve) => setImmediate(resolve)));

beforeEach(() => startRunning(START));

describe('the end of a pause', () => {
  it('uses a made-up home', () => {
    assert.ok(KIT_CONFIG.startsWith(HOME_COPY));
  });

  it('leaves the file alone before the end, writes RUNNING after it, and then only once', () => {
    pauseAutopilot('hour', START);
    assert.match(state(), /^Autopilot: PAUSED until 2026-12-20 13:00 Riyadh$/);
    const before = controlText();
    assert.equal(endPause(minutes(59)), false);
    assert.equal(controlText(), before);
    assert.equal(endPause(minutes(60)), true);
    assert.equal(state(), 'Autopilot: RUNNING');
    const written = controlText();
    assert.equal(endPause(minutes(61)), false);
    assert.equal(controlText(), written);
  });

  it('does so after a long sleep, and keeps what still waits for the autopilot', () => {
    pauseAutopilot('morning', START);
    addNote('Try the two architects first', minutes(1));
    writeAck('- 2026-12-20 12:05 | state=paused | applied=none | failed=none');
    assert.equal(endPause(minutes(3 * 24 * 60)), true);
    assert.equal(state(), 'Autopilot: RUNNING');
    assert.match(controlText(), /Try the two architects first/);
  });

  it('never ends a pause that was asked again meanwhile', () => {
    pauseAutopilot('hour', START);
    pauseAutopilot('open', minutes(30));
    const held = controlText();
    assert.equal(endPause(minutes(61)), false);
    assert.equal(controlText(), held);
    pauseAutopilot('hour', minutes(70));
    assert.equal(endPause(minutes(100)), false);
    assert.match(state(), /^Autopilot: PAUSED until /);
    resumeAutopilot(minutes(101));
    const resumed = controlText();
    assert.equal(endPause(minutes(500)), false);
    assert.equal(controlText(), resumed);
  });

  it('writes nothing while the settings are being changed or are missing', () => {
    pauseAutopilot('hour', START);
    const held = controlText();
    const settings = fs.readFileSync(KIT_CONFIG);
    try {
      fs.writeFileSync(KIT_CONFIG, `${settings.toString('utf8')}\n\n`);
      assert.equal(endPause(minutes(120)), false);
      fs.rmSync(KIT_CONFIG);
      assert.equal(endPause(minutes(120)), false);
      assert.equal(controlText(), held);
    } finally {
      fs.mkdirSync(path.dirname(KIT_CONFIG), { recursive: true });
      fs.writeFileSync(KIT_CONFIG, settings);
    }
    assert.equal(endPause(minutes(120)), true);
  });

  it('does not start the autopilot when something else stopped it during the pause', () => {
    for (const change of [
      () => fs.writeFileSync(CONTROL_FILE, controlText().replace(/Autopilot: .*/, 'Autopilot: PAUSED')),
      () => fs.writeFileSync(CONTROL_FILE, ''),
      () => fs.rmSync(CONTROL_FILE),
    ]) {
      resumeAutopilot(START);
      pauseAutopilot('hour', START);
      change();
      endPause(minutes(90));
      assert.equal(state(), 'Autopilot: PAUSED until the founder resumes');
      assert.equal(endPause(minutes(5000)), false);
      assert.equal(state(), 'Autopilot: PAUSED until the founder resumes');
    }
  });

  it('comes back when the clock of the Mac was ahead and is right again', () => {
    pauseAutopilot('morning', START);
    const held = state();
    assert.equal(endPause(minutes(3 * 24 * 60)), true);
    assert.equal(state(), 'Autopilot: RUNNING');
    assert.equal(endPause(minutes(5)), true);
    assert.equal(state(), held);
    assert.equal(endPause(minutes(6)), false);
    // The end counts again as before, and a Resume is never undone.
    assert.equal(endPause(minutes(3 * 24 * 60)), true);
    resumeAutopilot(minutes(10));
    assert.equal(endPause(minutes(11)), false);
    assert.equal(state(), 'Autopilot: RUNNING');
  });

  it('is done by the running server: at its start, and by the minute timer', async (t) => {
    pauseAutopilot('hour', START);
    mock.timers.enable({ apis: ['Date', 'setInterval'], now: minutes(90) });
    t.after(() => mock.timers.reset());

    let stop = startWatching(new Hub());
    await tick();
    assert.equal(state(), 'Autopilot: RUNNING', 'at the start');
    stop();

    pauseAutopilot('hour', new Date());
    stop = startWatching(new Hub());
    t.after(() => stop());
    await tick();
    mock.timers.tick(59 * 60_000);
    assert.match(state(), /^Autopilot: PAUSED until /);
    mock.timers.tick(60_000);
    assert.equal(state(), 'Autopilot: RUNNING', 'within a minute of the end');
    assert.ok(fs.existsSync(CONTROL_FILE));
  });
});
