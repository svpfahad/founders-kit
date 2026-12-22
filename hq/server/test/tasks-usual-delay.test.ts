import './helpers/env.ts';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseCron } from '../src/lib/cron.ts';
import { nextStart, usualStartDelay } from '../src/readers/tasks.ts';

const cron = parseCron('*/15 7-22 * * *');
assert.ok(cron);
/** A local time on 3 March 2027, as milliseconds. */
const at = (h: number, m: number, s = 0): number => new Date(2027, 2, 3, h, m, s).getTime();

describe('usualStartDelay', () => {
  it('takes the middle wait, so one odd run does not move it', () => {
    // 10:45 +8:00, 11:00 +8:00, 12:15 +9:00, 12:30 +9:30, 12:45 +11:00, 13:00 +1:00 (the odd one)
    const starts = [at(10, 53), at(11, 8), at(12, 24), at(12, 39, 30), at(12, 56), at(13, 1)];
    const wait = usualStartDelay(cron, starts, 0);
    assert.equal(wait, (480_000 + 540_000) / 2);
    const next = nextStart(cron, new Date(at(13, 18)), wait);
    assert.equal(next?.getTime(), at(13, 15) + wait);
  });

  it('gives the fallback with fewer than three runs', () => {
    assert.equal(usualStartDelay(cron, [], 70_000), 70_000);
    assert.equal(usualStartDelay(cron, [at(11, 8), at(12, 24)], 70_000), 70_000);
  });

  it('uses only the nine newest runs', () => {
    const old = Array.from({ length: 20 }, (_, i) => at(8, 15 * (i % 4), 5) + Math.floor(i / 4) * 3_600_000);
    const fresh = Array.from({ length: 9 }, (_, i) => at(19, 0, 0) + i * 900_000 + 500_000);
    assert.equal(usualStartDelay(cron, [...old, ...fresh], 0), 500_000);
  });

  it('leaves out a run that fits no timetable time, and bad values', () => {
    // 03:00 is outside 07:00 to 22:45: no timetable time in the 20 minutes before it.
    const starts = [at(3, 0, 0), Number.NaN, 0, at(20, 8, 0), at(20, 23, 0), at(20, 38, 0)];
    assert.equal(usualStartDelay(cron, starts, 0), 480_000);
  });

  it('gives a whole number for an even count', () => {
    const wait = usualStartDelay(cron, [at(20, 8, 0), at(20, 23, 1), at(20, 38, 0), at(20, 53, 0)], 0);
    assert.ok(Number.isInteger(wait));
  });
});
