import './helpers/env-copy.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, it } from 'node:test';
import { getValue, recentAudit } from '../src/db.ts';
import { readControl } from '../src/control.ts';
import { Sources } from '../src/readers/sources.ts';
import { CONTROL_FILE, controlText, installControls } from './helpers/control.ts';

// This process has never written the control file, and HQ's database has no 'controlDigest' yet:
// the state after an upgrade from a version that did not check the file.
installControls();
const NOW = new Date('2026-12-20T16:45:00Z');
const OLD_TEXT = '# HQ dashboard controls\n\nAutopilot: RUNNING\n(written by an older HQ)\n';
fs.writeFileSync(CONTROL_FILE, OLD_TEXT);

describe('the first read after an upgrade', () => {
  it('has no stored digest', () => {
    assert.equal(getValue<string>('controlDigest', ''), '');
  });

  it('rewrites the control file once, from the stored state, and says so in the audit log', () => {
    const state = readControl(new Sources(NOW));
    assert.equal(state.installed, true);
    assert.notEqual(controlText(), OLD_TEXT);
    assert.ok(controlText().includes('Last change: 2026-12-20 19:45 Riyadh.'));
    assert.ok(!controlText().includes('older HQ'));
    assert.equal(recentAudit(20).filter((a) => a.action === 'control.rewritten').length, 1);
    assert.match(getValue<string>('controlDigest', ''), /^[a-f0-9]{64}$/);
  });

  it('does not rewrite it again on the next reads', () => {
    const stat = fs.statSync(CONTROL_FILE);
    readControl(new Sources(new Date(NOW.getTime() + 60_000)));
    readControl(new Sources(new Date(NOW.getTime() + 120_000)));
    assert.equal(fs.statSync(CONTROL_FILE).mtimeMs, stat.mtimeMs);
    assert.equal(recentAudit(20).filter((a) => a.action === 'control.rewritten').length, 1);
  });
});
