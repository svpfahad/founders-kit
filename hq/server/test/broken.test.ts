import { HOME_COPY } from './helpers/env-copy.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { STAGE02_REL } from './helpers/paths.ts';

// Break two sources before anything from src/ is imported: bookings.csv is gone and the
// interview tracker lost a column.
const stage02 = path.join(HOME_COPY, STAGE02_REL);
fs.rmSync(path.join(stage02, 'bookings.csv'));
const trackerFile = path.join(stage02, 'interview-tracker.csv');
fs.writeFileSync(trackerFile, fs.readFileSync(trackerFile, 'utf8').replace('submitted_in_portal', 'sent_to_portal'));

const screens = await import('../src/screens.ts');
const { must } = await import('./helpers/util.ts');
const NOW = new Date('2026-12-20T16:45:00Z');

describe('with bookings.csv missing and the tracker missing a column', () => {
  it('gathers every source without throwing', () => {
    assert.doesNotThrow(() => screens.gather(NOW));
  });

  it('builds every screen without throwing', () => {
    const b = screens.gather(NOW);
    assert.doesNotThrow(() => screens.buildHome(b));
    assert.doesNotThrow(() => screens.buildOutreach(b));
    assert.doesNotThrow(() => screens.buildTasks(b));
    assert.doesNotThrow(() => screens.buildHealth(b));
    assert.doesNotThrow(() => screens.buildChats(b, { run: false, reason: 'x' }));
    assert.doesNotThrow(() => screens.buildBadge(b));
  });

  it('lists the two broken sources in Health, as errors, first, in plain words', () => {
    const health = screens.buildHealth(screens.gather(NOW));
    const errors = health.sources.filter((s) => s.state === 'error');
    assert.deepEqual(errors.map((s) => s.id).sort(), ['bookings', 'tracker']);
    assert.deepEqual(
      health.sources.slice(0, 2).map((s) => s.state),
      ['error', 'error'],
    );
    const bookings = must(health.sources.find((s) => s.id === 'bookings'));
    assert.equal(bookings.message, 'bookings.csv was not found.');
    assert.equal(bookings.found, 'Nothing');
    assert.equal(bookings.readFrom, 'bookings.csv');
    const tracker = must(health.sources.find((s) => s.id === 'tracker'));
    assert.equal(
      tracker.message,
      'interview-tracker.csv has no "submitted_in_portal" column. HQ expects: no, customer_name_or_code, interview_date, submitted_in_portal.',
    );
  });

  it('keeps every other source ok', () => {
    const health = screens.buildHealth(screens.gather(NOW));
    // The feed and the calendar are not in the fixture: both say so, as a warning.
    for (const source of health.sources.filter((s) => !['bookings', 'tracker', 'feed', 'calendar'].includes(s.id))) {
      assert.equal(source.state, 'ok', `${source.id}: ${source.message}`);
    }
  });

  it('shows no calls and an empty interview block on Home, and the other parts still work', () => {
    const home = screens.buildHome(screens.gather(NOW));
    assert.equal(home.nextUp, null);
    assert.deepEqual(home.calls, []);
    assert.equal(home.interviews.submitted, 0);
    assert.equal(home.interviews.toBook, 15);
    assert.deepEqual(home.interviews.slots, []);
    assert.ok(!home.needs.some((n) => n.kind === 'portal'));
    assert.equal(home.needs.filter((n) => n.source === 'Autopilot').length, 1);
    assert.equal(home.engine.state, 'running');
  });

  it('still counts the outreach logs, without the booked-via answers from the tracker', () => {
    const out = screens.buildOutreach(screens.gather(NOW));
    assert.deepEqual(out.calls, []);
    const [li, em, wa] = out.channels.map((c) => [c.sent, c.answered]);
    assert.deepEqual(li, [12, 6]);
    assert.deepEqual(em, [5, 1]);
    assert.deepEqual(wa, [7, 1]);
    assert.equal(out.runCount, 7);
  });

  it('still lists tasks and chats', () => {
    const b = screens.gather(NOW);
    assert.equal(screens.buildTasks(b).tasks.length, 5);
    assert.equal(screens.buildChats(b, { run: false, reason: 'x' }).chats.length, 3);
  });

  it('gives the badge an engine state and no next call', () => {
    const badge = screens.buildBadge(screens.gather(NOW));
    assert.equal(badge.nextCall, null);
    assert.equal(badge.engine, 'running');
    assert.equal(badge.needs, 2);
  });
});
