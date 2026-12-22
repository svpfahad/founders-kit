import './helpers/env-copy.ts';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseCron } from '../src/lib/cron.ts';
import { nextStart, parseTimetable, toScheduledTask } from '../src/readers/tasks.ts';
import { local, must } from './helpers/util.ts';

const every15 = must(parseCron('*/15 7-22 * * *'));
const MIN = 60_000;

describe('nextStart', () => {
  it('is the next timetable time when the app starts tasks on time', () => {
    assert.equal(nextStart(every15, local(2026, 12, 20, 10, 7), 0)?.getTime(), local(2026, 12, 20, 10, 15).getTime());
  });

  it('adds the wait of the app to the next timetable time', () => {
    assert.equal(nextStart(every15, local(2026, 12, 20, 10, 7), 4 * MIN)?.getTime(), local(2026, 12, 20, 10, 19).getTime());
  });

  it('still names the run of this quarter when it is due but has not started', () => {
    // 10:17 is after 10:15 but the run starts at 10:19.
    assert.equal(nextStart(every15, local(2026, 12, 20, 10, 17), 4 * MIN)?.getTime(), local(2026, 12, 20, 10, 19).getTime());
  });

  it('names the following run once the delayed start time has passed', () => {
    assert.equal(nextStart(every15, local(2026, 12, 20, 10, 19), 4 * MIN)?.getTime(), local(2026, 12, 20, 10, 34).getTime());
    assert.equal(nextStart(every15, local(2026, 12, 20, 10, 20), 4 * MIN)?.getTime(), local(2026, 12, 20, 10, 34).getTime());
  });

  it('is strictly after now when the timetable time is now and nothing is delayed', () => {
    assert.equal(nextStart(every15, local(2026, 12, 20, 10, 15), 0)?.getTime(), local(2026, 12, 20, 10, 30).getTime());
  });

  it('goes to the next morning after the last run of the day, with the wait added', () => {
    assert.equal(nextStart(every15, local(2026, 12, 20, 22, 50), 5 * MIN)?.getTime(), local(2026, 12, 21, 7, 5).getTime());
    assert.equal(nextStart(every15, local(2026, 12, 20, 23, 30), 0)?.getTime(), local(2026, 12, 21, 7, 0).getTime());
  });

  it('crosses a month and a year end', () => {
    const daily = must(parseCron('30 9 * * *'));
    assert.equal(nextStart(daily, local(2026, 12, 31, 10, 0), 3 * MIN)?.getTime(), local(2027, 1, 1, 9, 33).getTime());
  });

  it('follows weekday limits', () => {
    const sunThu = must(parseCron('*/30 8-16 * * 0-4'));
    // Friday 2026-12-25 at noon: the next run is Sunday 2026-12-27 at 08:00.
    assert.equal(nextStart(sunThu, local(2026, 12, 25, 12, 0), 2 * MIN)?.getTime(), local(2026, 12, 27, 8, 2).getTime());
  });

  it('is null when the timetable never matches', () => {
    assert.equal(nextStart(must(parseCron('0 0 31 2 *')), local(2026, 12, 20, 10, 0), 4 * MIN), null);
  });
});

describe('startDelayMs', () => {
  const task = (extra: Record<string, unknown>) =>
    must(parseTimetable({ scheduledTasks: [{ id: 'a-task', cronExpression: '*/15 7-22 * * *', enabled: true, ...extra }] })[0]);

  it('is the last run minus the last scheduled time, when that is between 0 and 20 minutes', () => {
    assert.equal(task({ lastRunAt: '2026-12-20T16:34:00.000Z', lastScheduledFor: '2026-12-20T16:30:00.000Z' }).startDelayMs, 4 * MIN);
    assert.equal(task({ lastRunAt: '2026-12-20T16:30:30.000Z', lastScheduledFor: '2026-12-20T16:30:00.000Z' }).startDelayMs, 30_000);
  });

  it('accepts the times as numbers (milliseconds since 1970)', () => {
    const due = Date.parse('2026-12-20T16:30:00.000Z');
    assert.equal(task({ lastRunAt: due + 7 * MIN, lastScheduledFor: due }).startDelayMs, 7 * MIN);
  });

  it('is 0 when the task started on time, or before its time', () => {
    assert.equal(task({ lastRunAt: '2026-11-08T16:30:00.000Z', lastScheduledFor: '2026-11-08T16:30:00.000Z' }).startDelayMs, 0);
    assert.equal(task({ lastRunAt: '2026-11-08T16:29:00.000Z', lastScheduledFor: '2026-11-08T16:30:00.000Z' }).startDelayMs, 0);
  });

  it('is 0 when the wait is longer than 20 minutes, and kept at exactly 20', () => {
    assert.equal(task({ lastRunAt: '2026-11-08T16:51:00.000Z', lastScheduledFor: '2026-11-08T16:30:00.000Z' }).startDelayMs, 0);
    assert.equal(task({ lastRunAt: '2026-11-08T16:50:00.000Z', lastScheduledFor: '2026-11-08T16:30:00.000Z' }).startDelayMs, 20 * MIN);
  });

  it('is 0 when either time is missing or not a date', () => {
    assert.equal(task({ lastRunAt: '2026-12-20T16:34:00.000Z' }).startDelayMs, 0);
    assert.equal(task({ lastScheduledFor: '2026-12-20T16:30:00.000Z' }).startDelayMs, 0);
    assert.equal(task({}).startDelayMs, 0);
    assert.equal(task({ lastRunAt: 'soon', lastScheduledFor: '2026-12-20T16:30:00.000Z' }).startDelayMs, 0);
    assert.equal(task({ lastRunAt: '2026-12-20T16:34:00.000Z', lastScheduledFor: { x: 1 } }).startDelayMs, 0);
    assert.equal(task({ lastRunAt: null, lastScheduledFor: null }).startDelayMs, 0);
  });
});

describe('toScheduledTask: next run with the wait of the app', () => {
  const record = (extra: Record<string, unknown>) =>
    must(parseTimetable({ scheduledTasks: [{ id: 'a-task', displayName: 'A task', cronExpression: '*/15 7-22 * * *', enabled: true, ...extra }] })[0]);

  it('adds the measured wait to the next timetable time', () => {
    const r = record({ lastRunAt: '2026-12-20T16:34:00.000Z', lastScheduledFor: '2026-12-20T16:30:00.000Z' });
    const task = toScheduledTask(r, local(2026, 12, 20, 10, 7));
    assert.equal(new Date(must(task.nextRunAt)).getTime(), local(2026, 12, 20, 10, 19).getTime());
  });

  it('uses the timetable time itself when no wait is known', () => {
    const task = toScheduledTask(record({}), local(2026, 12, 20, 10, 7));
    assert.equal(new Date(must(task.nextRunAt)).getTime(), local(2026, 12, 20, 10, 15).getTime());
  });

  it('has no next run for a task that is off or has no timetable', () => {
    assert.equal(toScheduledTask(record({ enabled: false }), local(2026, 12, 20, 10, 7)).nextRunAt, null);
    assert.equal(toScheduledTask(record({ cronExpression: null }), local(2026, 12, 20, 10, 7)).nextRunAt, null);
  });
});
