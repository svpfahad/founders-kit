import { HOME_COPY } from './helpers/env-copy.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { APP_ACCOUNT_REL, STAGE02_REL } from './helpers/paths.ts';

// Files that can be read but are not quite right.
const stage02 = path.join(HOME_COPY, STAGE02_REL);
fs.writeFileSync(path.join(stage02, 'autopilot-state.md'), '# Notes\n\nNothing in the sections HQ knows.\n\n## Something else\n- x\n');
// A row with too few cells in the WhatsApp log (line 3), and two bad rows in the LinkedIn log.
fs.appendFileSync(path.join(stage02, 'whatsapp-log.csv'), 'Ms. Short Row,Some Org\n');
fs.appendFileSync(path.join(stage02, 'outreach-log.csv'), '2026-12-11,Dr. Short Row\n2026-12-12,Dr. Long Row,a,b,c,d,e,f,g,h,i,j\n');
// A tracker with 14 slots.
const tracker = path.join(stage02, 'interview-tracker.csv');
fs.writeFileSync(tracker, fs.readFileSync(tracker, 'utf8').replace(/\n15,[^\n]*\n$/, '\n'));
// A timetable without the autopilot task, and a usage file without samples.
const timetable = path.join(HOME_COPY, APP_ACCOUNT_REL, 'scheduled-tasks.json');
const json = JSON.parse(fs.readFileSync(timetable, 'utf8')) as { scheduledTasks: Array<{ id: string }> };
json.scheduledTasks = json.scheduledTasks.filter((t) => t.id !== 'stage02-autopilot');
fs.writeFileSync(timetable, JSON.stringify(json));
fs.writeFileSync(path.join(HOME_COPY, 'Library', 'Application Support', 'Claude', 'plan-usage-history.json'), '{"samples":[]}');

const screens = await import('../src/screens.ts');
const { must } = await import('./helpers/util.ts');
const NOW = new Date('2026-12-20T16:45:00Z');

describe('sources that can be read but have a problem', () => {
  const health = screens.buildHealth(screens.gather(NOW));
  const source = (id: string) => must(health.sources.find((s) => s.id === id), id);

  it('warns about a state file with none of the sections', () => {
    assert.equal(source('state').state, 'warn');
    assert.match(source('state').message, /none of the sections HQ knows/);
  });

  it('warns about rows with the wrong number of columns and names the first line', () => {
    assert.equal(source('whatsapp-log').state, 'warn');
    assert.equal(source('whatsapp-log').message, '1 row has the wrong number of columns (first at line 6).');
    assert.equal(source('outreach-log').state, 'warn');
    assert.equal(source('outreach-log').message, '2 rows have the wrong number of columns (first at line 13).');
    assert.equal(source('whatsapp-log').found, '5 people');
  });

  it('warns about a tracker with fewer than 15 slots', () => {
    assert.equal(source('tracker').state, 'warn');
    assert.equal(source('tracker').message, 'Only 14 of 15 slots are in the file.');
  });

  it('warns when the autopilot is not in the timetable', () => {
    assert.equal(source('tasks').state, 'warn');
    assert.equal(source('tasks').message, 'The task "stage02-autopilot" is not in the timetable.');
  });

  it('warns when the usage file has no samples', () => {
    assert.equal(source('usage').state, 'warn');
    assert.equal(source('usage').found, 'No samples');
  });

  it('lists problems before the sources that are fine', () => {
    const states = health.sources.map((s) => s.state);
    const firstOk = states.indexOf('ok');
    assert.ok(firstOk > 0);
    assert.ok(states.slice(firstOk).every((s) => s === 'ok'));
  });

  it('still uses the rows it could read', () => {
    const out = screens.buildOutreach(screens.gather(NOW));
    // The two short and long rows are people too: 9 + 2 from the LinkedIn log, plus the 3 from the daily file.
    assert.equal(must(out.channels[0]).sent, 14);
    assert.equal(must(out.channels[2]).sent, 7);
  });

  it('shows the autopilot as not in the timetable', () => {
    const home = screens.buildHome(screens.gather(NOW));
    assert.equal(home.engine.autopilot.timetable, 'Not in the timetable');
    assert.equal(home.engine.autopilot.enabled, false);
    assert.equal(home.engine.autopilot.nextRunAt, null);
    assert.equal(home.engine.usage.fiveHour, null);
    assert.equal(home.engine.usage.sevenDay, null);
  });
});
