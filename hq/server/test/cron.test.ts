import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { describeCron, intervalMinutes, nextRun, parseCron, runsBetween, type Cron } from '../src/lib/cron.ts';
import { local, must } from './helpers/util.ts';

function cron(expression: string): Cron {
  return must(parseCron(expression), `cron ${expression}`);
}

function range(from: number, to: number, step = 1): number[] {
  const out: number[] = [];
  for (let v = from; v <= to; v += step) out.push(v);
  return out;
}

describe('parseCron', () => {
  it('reads "*/15 7-22 * * *"', () => {
    const c = cron('*/15 7-22 * * *');
    assert.deepEqual(c.minutes, [0, 15, 30, 45]);
    assert.deepEqual(c.hours, range(7, 22));
    assert.equal(c.anyDay, true);
    assert.equal(c.anyMonth, true);
    assert.equal(c.anyWeekday, true);
    assert.deepEqual(c.days, range(1, 31));
    assert.deepEqual(c.months, range(1, 12));
    assert.deepEqual(c.weekdays, range(0, 6));
    assert.deepEqual(c.fields, ['*/15', '7-22', '*', '*', '*']);
  });

  it('reads lists', () => {
    const c = cron('5,35 9,13,17 1,15 * *');
    assert.deepEqual(c.minutes, [5, 35]);
    assert.deepEqual(c.hours, [9, 13, 17]);
    assert.deepEqual(c.days, [1, 15]);
    assert.equal(c.anyDay, false);
  });

  it('sorts and de-duplicates values', () => {
    const c = cron('30,10,10 * * * *');
    assert.deepEqual(c.minutes, [10, 30]);
  });

  it('reads ranges with steps', () => {
    assert.deepEqual(cron('10-40/10 * * * *').minutes, [10, 20, 30, 40]);
    assert.deepEqual(cron('0-10/5 * * * *').minutes, [0, 5, 10]);
  });

  it('reads a start with a step as "from there to the end"', () => {
    assert.deepEqual(cron('5/15 * * * *').minutes, [5, 20, 35, 50]);
  });

  it('reads weekdays 0-4 and treats 7 as Sunday', () => {
    assert.deepEqual(cron('0 8 * * 0-4').weekdays, [0, 1, 2, 3, 4]);
    assert.deepEqual(cron('0 8 * * 7').weekdays, [0]);
    assert.deepEqual(cron('0 8 * * 5-7').weekdays, [0, 5, 6]);
    assert.deepEqual(cron('0 8 * * 0,7').weekdays, [0]);
    assert.equal(cron('0 8 * * 1').anyWeekday, false);
  });

  it('reads a month range', () => {
    const c = cron('0 21 4-20 12 *');
    assert.deepEqual(c.months, [12]);
    assert.deepEqual(c.days, range(4, 20));
    assert.equal(c.anyMonth, false);
  });

  it('ignores extra spaces around the fields', () => {
    assert.ok(parseCron('  0   9  *  *  *  '));
  });

  it('gives null for input that is not a five-field timetable', () => {
    for (const bad of [
      '',
      '   ',
      'every tuesday',
      '* * * *',
      '* * * * * *',
      '60 * * * *',
      '* 24 * * *',
      '* * 0 * *',
      '* * 32 * *',
      '* * * 0 *',
      '* * * 13 *',
      '* * * * 8',
      '*/0 * * * *',
      '5-1 * * * *',
      '5- * * * *',
      'a * * * *',
      '*/x * * * *',
      '1,,2 * * * *',
      '@daily',
    ]) {
      assert.equal(parseCron(bad), null, `"${bad}" should not parse`);
    }
  });
});

describe('nextRun', () => {
  it('finds the next quarter hour inside the day', () => {
    const c = cron('*/15 7-22 * * *');
    assert.deepEqual(nextRun(c, local(2026, 12, 20, 12, 3)), local(2026, 12, 20, 12, 15));
    assert.deepEqual(nextRun(c, local(2026, 12, 20, 21, 50)), local(2026, 12, 20, 22, 0));
  });

  it('is strictly after the given time', () => {
    const c = cron('*/15 7-22 * * *');
    assert.deepEqual(nextRun(c, local(2026, 12, 20, 12, 15)), local(2026, 12, 20, 12, 30));
    const justAfter = new Date(local(2026, 12, 20, 12, 15).getTime() + 500);
    assert.deepEqual(nextRun(c, justAfter), local(2026, 12, 20, 12, 30));
  });

  it('goes to the first run of the next day after the last allowed hour', () => {
    const c = cron('*/15 7-22 * * *');
    assert.deepEqual(nextRun(c, local(2026, 12, 20, 22, 45)), local(2026, 12, 21, 7, 0));
    assert.deepEqual(nextRun(c, local(2026, 12, 20, 23, 30)), local(2026, 12, 21, 7, 0));
  });

  it('waits for the first allowed hour of the same day', () => {
    const c = cron('*/15 7-22 * * *');
    assert.deepEqual(nextRun(c, local(2026, 12, 20, 3, 10)), local(2026, 12, 20, 7, 0));
  });

  it('goes across the end of a month and a year', () => {
    const c = cron('30 9 * * *');
    assert.deepEqual(nextRun(c, local(2026, 12, 31, 10, 0)), local(2027, 1, 1, 9, 30));
    assert.deepEqual(nextRun(c, local(2027, 2, 28, 10, 0)), local(2027, 3, 1, 9, 30));
  });

  it('keeps to the weekdays: Sunday to Thursday skips Friday and Saturday', () => {
    const c = cron('*/30 8-16 * * 0-4');
    // 2026-12-17 is a Thursday.
    assert.equal(local(2026, 12, 17).getDay(), 4);
    assert.deepEqual(nextRun(c, local(2026, 12, 17, 16, 30)), local(2026, 12, 20, 8, 0)); // Sunday
    assert.deepEqual(nextRun(c, local(2026, 12, 18, 9, 0)), local(2026, 12, 20, 8, 0)); // Friday
    assert.deepEqual(nextRun(c, local(2026, 12, 19, 9, 0)), local(2026, 12, 20, 8, 0)); // Saturday
    assert.deepEqual(nextRun(c, local(2026, 12, 20, 8, 0)), local(2026, 12, 20, 8, 30));
  });

  it('keeps to the months and days: "0 9 1-10 3 *"', () => {
    const c = cron('0 9 1-10 3 *');
    assert.deepEqual(nextRun(c, local(2027, 2, 28, 10, 0)), local(2027, 3, 1, 9, 0));
    assert.deepEqual(nextRun(c, local(2027, 3, 10, 8, 59)), local(2027, 3, 10, 9, 0));
    assert.deepEqual(nextRun(c, local(2027, 3, 10, 9, 0)), local(2028, 3, 1, 9, 0));
    assert.deepEqual(nextRun(c, local(2026, 6, 1, 0, 0)), local(2027, 3, 1, 9, 0));
  });

  it('runs on the day of the month OR the weekday when both are set', () => {
    // "09:00 on the 13th or on any Friday"
    const c = cron('0 9 13 * 5');
    assert.equal(local(2026, 12, 18).getDay(), 5);
    assert.equal(local(2026, 12, 13).getDay(), 0);
    assert.deepEqual(nextRun(c, local(2026, 12, 10, 12, 0)), local(2026, 12, 11, 9, 0)); // a Friday
    assert.deepEqual(nextRun(c, local(2026, 12, 11, 12, 0)), local(2026, 12, 13, 9, 0)); // the 13th, a Sunday
    assert.deepEqual(nextRun(c, local(2026, 12, 13, 12, 0)), local(2026, 12, 18, 9, 0)); // the next Friday
  });

  it('needs both when only one of the day fields is set', () => {
    // 15th of the month, any weekday
    const c = cron('0 9 15 * *');
    assert.deepEqual(nextRun(c, local(2026, 12, 16, 0, 0)), local(2027, 1, 15, 9, 0));
  });

  it('gives null for a date that never comes (31 February)', () => {
    assert.equal(nextRun(cron('0 0 31 2 *'), local(2026, 12, 20, 12, 0)), null);
  });
});

describe('runsBetween', () => {
  it('counts runs after the start and up to and including the end', () => {
    const c = cron('0 * * * *');
    assert.equal(runsBetween(c, local(2026, 12, 20, 10, 0), local(2026, 12, 20, 13, 0)), 3);
    assert.equal(runsBetween(c, local(2026, 12, 20, 10, 30), local(2026, 12, 20, 10, 59)), 0);
    assert.equal(runsBetween(c, local(2026, 12, 20, 10, 30), local(2026, 12, 20, 12, 0)), 2);
  });

  it('stops counting at the cap', () => {
    const c = cron('* * * * *');
    assert.equal(runsBetween(c, local(2026, 12, 20, 0, 0), local(2026, 12, 21, 0, 0), 10), 10);
    assert.equal(runsBetween(c, local(2026, 12, 20, 0, 0), local(2026, 12, 20, 0, 5)), 5);
  });

  it('gives 0 when the end is before the start', () => {
    const c = cron('0 * * * *');
    assert.equal(runsBetween(c, local(2026, 12, 20, 13, 0), local(2026, 12, 20, 10, 0)), 0);
  });

  it('counts only runs inside the allowed hours', () => {
    const c = cron('*/15 7-22 * * *');
    // From 22:00 to 07:15 next day: 22:15, 22:30, 22:45, 07:00, 07:15
    assert.equal(runsBetween(c, local(2026, 12, 20, 22, 0), local(2026, 12, 21, 7, 15)), 5);
  });
});

describe('intervalMinutes', () => {
  it('gives the gap between evenly spaced runs', () => {
    assert.equal(intervalMinutes(cron('*/15 7-22 * * *')), 15);
    assert.equal(intervalMinutes(cron('0,20,40 * * * *')), 20);
    assert.equal(intervalMinutes(cron('15,45 * * * *')), 30);
  });

  it('gives 60 for one run an hour', () => {
    assert.equal(intervalMinutes(cron('0 * * * *')), 60);
  });

  it('gives null for one run a day and for uneven gaps', () => {
    assert.equal(intervalMinutes(cron('30 9 * * *')), null);
    assert.equal(intervalMinutes(cron('0,10,25 * * * *')), null);
    assert.equal(intervalMinutes(cron('*/7 * * * *')), null);
  });
});

describe('describeCron', () => {
  it('describes the autopilot timetable', () => {
    assert.equal(describeCron('*/15 7-22 * * *'), 'Every 15 min, 07:00 to 22:45');
  });

  it('describes a daily time', () => {
    assert.equal(describeCron('30 9 * * *'), 'Daily at 09:30');
  });

  it('describes weekdays as a range of names', () => {
    assert.equal(describeCron('*/30 8-16 * * 0-4'), 'Every 30 min, 08:00 to 16:30, Sun to Thu');
  });

  it('describes days and months', () => {
    assert.equal(describeCron('0 9 1-10 3 *'), '1 to 10 Mar at 09:00');
  });

  it('describes hourly timetables', () => {
    assert.equal(describeCron('0 * * * *'), 'Every hour at :00');
    assert.equal(describeCron('15 8-17 * * *'), 'Every hour, 08:15 to 17:15');
    assert.equal(describeCron('*/15 * * * *'), 'Every 15 min');
  });

  it('describes a weekday time and a list of times', () => {
    assert.equal(describeCron('30 9 * * 1-5'), 'Mon to Fri at 09:30');
    assert.equal(describeCron('0 9,13 * * 1'), 'At 09:00, 13:00, Mon');
    assert.equal(describeCron('0 9 * * 0,6'), 'Sun, Sat at 09:00');
  });

  it('describes a day of the month', () => {
    assert.equal(describeCron('0 0 1 * *'), 'day 1 of the month at 00:00');
  });

  it('says there is no timetable for null or an empty text', () => {
    assert.equal(describeCron(null), 'No timetable');
    assert.equal(describeCron(''), 'No timetable');
  });

  it('gives back text it cannot read, as it was written', () => {
    assert.equal(describeCron('every tuesday'), 'every tuesday');
    assert.equal(describeCron('* * * *'), '* * * *');
  });

  it('gives back a timetable it cannot put into words, as it was written', () => {
    assert.equal(describeCron('0,10,25 * * * *'), '0,10,25 * * * *');
  });
});
