import './helpers/env-copy.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, it } from 'node:test';
import { addNote, addTick, controlsInstalled, pauseAutopilot, readControl, resumeAutopilot, setChannel } from '../src/control.ts';
import { Sources } from '../src/readers/sources.ts';
import { SourceError } from '../src/lib/files.ts';
import { ACK_FILE, AUTOPILOT_SKILL, CONTROL_FILE, installControls, STAGE02_DIR, writeAck } from './helpers/control.ts';

// The fixture's autopilot instructions do not mention dashboard-control.md, so controls are off here.
const NOW = new Date('2026-12-20T16:45:00Z');
const NOT_ON = { plain: 'Steering the autopilot from HQ is not switched on yet.' };

describe('controls that are not installed', () => {
  it('are not seen in the fixture instructions', () => {
    assert.equal(fs.readFileSync(AUTOPILOT_SKILL, 'utf8').includes('dashboard-control.md'), false);
    assert.equal(controlsInstalled(), false);
  });

  it('make every change throw a plain SourceError', () => {
    assert.throws(() => pauseAutopilot('hour', NOW), (e) => e instanceof SourceError && e.plain === NOT_ON.plain);
    assert.throws(() => pauseAutopilot('open', NOW), NOT_ON);
    assert.throws(() => resumeAutopilot(NOW), NOT_ON);
    assert.throws(() => setChannel('email', false, NOW), NOT_ON);
    assert.throws(() => addNote('A real note', NOW), NOT_ON);
  });

  it('make a tick do nothing, without an error', () => {
    assert.doesNotThrow(() => addTick('Brief ready: Dana Whitfield, Tue 22 Dec 11:30', NOW));
  });

  it('create no control file, whatever was tried', () => {
    assert.equal(fs.existsSync(CONTROL_FILE), false);
    assert.deepEqual(fs.readdirSync(STAGE02_DIR).filter((n) => n.startsWith('dashboard-')), []);
  });

  it('read as not installed, with no pending changes, no confirmations source, and no file written', () => {
    writeAck('- 2026-12-20 19:30 | state=paused | channels=email:off');
    const sources = new Sources(NOW);
    const state = readControl(sources);
    assert.equal(state.installed, false);
    assert.equal(state.paused, null);
    assert.deepEqual(state.channels, {
      linkedin: { on: true, pending: false },
      email: { on: true, pending: false },
      whatsapp: { on: true, pending: false },
    });
    assert.deepEqual(state.pendingNotes, []);
    assert.ok(!sources.list().some((s) => s.id === 'ack'));
    assert.equal(fs.existsSync(CONTROL_FILE), false);
    fs.rmSync(ACK_FILE);
  });

  it('are not installed when the instructions file is missing', () => {
    const saved = fs.readFileSync(AUTOPILOT_SKILL, 'utf8');
    fs.rmSync(AUTOPILOT_SKILL);
    assert.equal(controlsInstalled(), false);
    assert.throws(() => addNote('A real note', NOW), NOT_ON);
    fs.writeFileSync(AUTOPILOT_SKILL, saved);
  });

  it('are installed as soon as the instructions mention the control file', () => {
    installControls();
    assert.equal(controlsInstalled(), true);
    pauseAutopilot('open', NOW);
    assert.equal(fs.existsSync(CONTROL_FILE), true);
  });

  it('go off again when the sentence is taken out of the instructions', () => {
    fs.writeFileSync(AUTOPILOT_SKILL, '---\nname: stage02-autopilot\n---\nNo controls here, and a different length.\n');
    assert.equal(controlsInstalled(), false);
    assert.throws(() => resumeAutopilot(NOW), NOT_ON);
  });
});
