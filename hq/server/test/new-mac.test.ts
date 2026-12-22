/*
 * A new Mac: the setup is finished, but the Claude app has no data folder, there is no scheduled
 * task, no feed and no agenda file, and the autopilot has not run.
 */
import { HOME_COPY } from './helpers/env-copy.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { STAGE02_REL } from './helpers/paths.ts';

const claude = path.join(HOME_COPY, 'Library', 'Application Support', 'Claude');
const stage02 = path.join(HOME_COPY, STAGE02_REL);
fs.rmSync(path.join(HOME_COPY, 'Library'), { recursive: true, force: true });
fs.rmSync(path.join(HOME_COPY, '.claude'), { recursive: true, force: true });
fs.writeFileSync(path.join(stage02, 'autopilot-state.md'), '# Outreach state\n\n## Standing facts\n- A made-up fact.\n\n## Do first\n\n## Waiting on the founder\n\n## Run log\n');

const screens = await import('../src/screens.ts');
const { findTimetableFiles, readTaskRecords } = await import('../src/readers/tasks.ts');
const { must } = await import('./helpers/util.ts');
const NOW = new Date('2026-12-20T16:45:00Z');

const sourcesById = () => new Map(screens.buildHealth(screens.gather(NOW)).sources.map((s) => [s.id, s]));
const summary = () => screens.autopilotSummary(screens.gather(NOW));

/** The Claude app's timetable with the autopilot's task, and the task's instructions. */
function makeTask(enabled: boolean, text: string): string {
  const account = path.join(claude, 'claude-code-sessions', 'org-1', 'acct-1');
  fs.mkdirSync(account, { recursive: true });
  fs.writeFileSync(
    path.join(account, 'scheduled-tasks.json'),
    JSON.stringify({ scheduledTasks: [{ id: 'stage02-autopilot', cronExpression: '*/30 8-21 * * *', enabled, createdAt: NOW.getTime() }] }, null, enabled ? 1 : 2),
  );
  const file = path.join(HOME_COPY, '.claude', 'scheduled-tasks', 'stage02-autopilot', 'SKILL.md');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
}

describe('a new Mac with nothing on it yet', () => {
  it('reads no timetable as an empty list, not as a fault', () => {
    assert.deepEqual(findTimetableFiles(), []);
    assert.deepEqual(readTaskRecords(), []);
  });

  it('says "Nothing yet." for what is not there, and counts none of it as a problem', () => {
    const sources = sourcesById();
    for (const id of ['tasks', 'chats', 'usage', 'feed']) {
      const source = must(sources.get(id), id);
      assert.deepEqual([source.state, source.found, source.message], ['none', '–', 'Nothing yet.'], id);
    }
    assert.deepEqual([...sources.values()].filter((s) => s.state === 'error'), []);
    assert.deepEqual([...sources.values()].filter((s) => s.state === 'warn').map((s) => s.id), ['calendar']);
  });

  it('has no word about an agenda on any screen', () => {
    const b = screens.gather(NOW);
    const tasks = screens.buildTasks(b);
    const all = [screens.buildHome(b), screens.buildOutreach(b), screens.buildHealth(b), screens.buildBadge(b), tasks.tasks];
    assert.doesNotMatch(JSON.stringify(all), /agenda|ledger/i);
  });

  it('says the autopilot is not set up, everywhere it is summed up', () => {
    const b = screens.gather(NOW);
    for (const autopilot of [screens.buildHome(b).engine.autopilot, screens.buildOutreach(b).autopilot, screens.buildHealth(b).engine.autopilot, screens.buildBadge(b).autopilot]) {
      assert.equal(autopilot.task, 'none');
      assert.equal(autopilot.enabled, false);
      assert.equal(autopilot.stepMissing, undefined);
    }
  });

  it('keeps a folder that is there and cannot be read an error, and does not call that "not set up"', (t) => {
    fs.mkdirSync(claude, { recursive: true });
    fs.chmodSync(claude, 0o000);
    t.after(() => fs.chmodSync(claude, 0o700));
    const sources = sourcesById();
    assert.equal(must(sources.get('tasks')).state, 'error');
    assert.match(must(sources.get('tasks')).message, /^The Claude app's data folder was not read: /);
    assert.equal(must(sources.get('usage')).state, 'error');
    assert.equal(summary().task, 'unread');
  });

  it('also when only the account folder cannot be read', (t) => {
    const account = path.join(claude, 'claude-code-sessions', 'org-9', 'acct-9');
    fs.mkdirSync(account, { recursive: true });
    fs.chmodSync(account, 0o000);
    t.after(() => {
      fs.chmodSync(account, 0o700);
      fs.rmSync(path.join(claude, 'claude-code-sessions'), { recursive: true });
    });
    assert.equal(must(sourcesById().get('tasks')).state, 'error');
  });

  it('says "switched off" only for a task that exists and is off', () => {
    makeTask(false, 'Old words.\n');
    const autopilot = summary();
    assert.equal(autopilot.task, undefined);
    assert.equal(autopilot.enabled, false);
    assert.equal(autopilot.stepMissing, undefined);
  });

  it("says the step is missing only for a task that is on and really does not have it", () => {
    const file = makeTask(true, 'Old words.\n');
    assert.deepEqual([summary().enabled, summary().controllable, summary().stepMissing], [true, false, true]);
    fs.chmodSync(file, 0o000);
    assert.equal(summary().stepMissing, undefined, 'unreadable instructions say nothing');
    fs.chmodSync(file, 0o600);
    fs.appendFileSync(file, 'Read dashboard-control.md first.\n');
    assert.deepEqual([summary().controllable, summary().stepMissing], [false, true], 'the name alone could be another folder');
    fs.appendFileSync(file, `Read ${path.join(stage02, 'dashboard-control.md')} first.\n`);
    assert.deepEqual([summary().controllable, summary().stepMissing], [true, undefined]);
  });
});
