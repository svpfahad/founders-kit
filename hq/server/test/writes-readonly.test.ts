import './helpers/env-copy.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

// HQ_READ_ONLY is read when src/lib/writes.ts is first imported.
process.env.HQ_READ_ONLY = '1';

const { copyAllowed, mayWrite, removeBackup, writeAllowed } = await import('../src/lib/writes.ts');
const { addNote, pauseAutopilot, readControl, resumeAutopilot, setChannel } = await import('../src/control.ts');
const { Sources } = await import('../src/readers/sources.ts');
const { ACK_FILE, AUTOPILOT_SKILL, CONTROL_FILE, installControls, LEDGER, TASKS_DIR } = await import('./helpers/control.ts');

const VIEW_ONLY = { plain: 'This copy of HQ is view-only, so nothing was changed.' };
const NOW = new Date('2026-12-20T16:45:00Z');

describe('with HQ_READ_ONLY=1', () => {
  it('refuses everything that would normally be allowed', () => {
    for (const file of [CONTROL_FILE, LEDGER, AUTOPILOT_SKILL, path.join(TASKS_DIR, 'stage02-autopilot', 'SKILL.md.hq-backup-20261220-194500')]) {
      assert.equal(mayWrite(file), false, file);
    }
  });

  it('does not write, copy or remove, and says so in plain words', () => {
    const ledger = fs.readFileSync(LEDGER, 'utf8');
    assert.throws(() => writeAllowed(LEDGER, 'changed'), VIEW_ONLY);
    assert.throws(() => writeAllowed(CONTROL_FILE, 'changed'), VIEW_ONLY);
    assert.throws(() => copyAllowed(AUTOPILOT_SKILL, `${AUTOPILOT_SKILL}.before-hq`), VIEW_ONLY);
    const backup = path.join(TASKS_DIR, 'stage02-autopilot', 'SKILL.md.hq-backup-20200101-000001');
    fs.writeFileSync(backup, 'old');
    assert.throws(() => removeBackup(backup), VIEW_ONLY);
    assert.ok(fs.existsSync(backup));
    assert.equal(fs.readFileSync(LEDGER, 'utf8'), ledger);
    assert.equal(fs.existsSync(CONTROL_FILE), false);
  });

  it('lets the control state be read without writing the control file, even with controls installed', () => {
    installControls();
    fs.writeFileSync(ACK_FILE, '- 2026-12-20 19:30 | state=running\n');
    const state = readControl(new Sources(NOW));
    assert.equal(state.installed, true);
    assert.equal(state.paused?.until, null, 'no file: the autopilot stays paused, and this copy says so');
    assert.equal(state.pauseFailed, undefined, 'a view-only copy that writes nothing has no fault');
    assert.equal(fs.existsSync(CONTROL_FILE), false);
  });

  it('makes every control change fail with the view-only message and write no file', () => {
    assert.throws(() => pauseAutopilot('hour', NOW), VIEW_ONLY);
    assert.throws(() => resumeAutopilot(NOW), VIEW_ONLY);
    assert.throws(() => setChannel('email', false, NOW), VIEW_ONLY);
    assert.throws(() => addNote('A real note', NOW), VIEW_ONLY);
    assert.equal(fs.existsSync(CONTROL_FILE), false);
  });

  it('shows no pending change when the change could not be saved', () => {
    const state = readControl(new Sources(NOW));
    assert.equal(state.paused?.until, null);
    assert.deepEqual(state.pendingNotes, []);
    assert.equal(state.channels.email.pending, false);
  });
});

describe('with HQ_READ_ONLY=1, a control file that is not what HQ wrote', () => {
  it('is left as it is, without an error', () => {
    fs.writeFileSync(CONTROL_FILE, 'written by another program\n');
    let state: ReturnType<typeof readControl> | undefined;
    assert.doesNotThrow(() => {
      state = readControl(new Sources(NOW));
    });
    assert.equal(state?.installed, true);
    assert.equal(fs.readFileSync(CONTROL_FILE, 'utf8'), 'written by another program\n');
    assert.deepEqual(fs.readdirSync(path.dirname(CONTROL_FILE)).filter((n) => n.includes('.hq-tmp-')), []);
  });
});
