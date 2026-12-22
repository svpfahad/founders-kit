/* The Mac may stand in any time zone: the screens show Riyadh time. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dayDate, dayDiff, dayName, dayTag, hhmm, listStamp, longDate, stamp, weekday, ymdLabel } from '../src/lib/time.ts';

const NOW = Date.parse('2026-12-21T23:30:00+03:00');
const EARLY = '2026-12-22T00:30:00+03:00';

test('every time and day is the one in Riyadh, in each zone', () => {
  const before = process.env.TZ;
  try {
    for (const zone of ['Asia/Riyadh', 'Asia/Dubai', 'America/New_York', 'Pacific/Auckland']) {
      process.env.TZ = zone;
      assert.equal(hhmm(EARLY), '00:30', zone);
      assert.equal(weekday(EARLY), 'Tue', zone);
      assert.equal(dayDate(EARLY), 'Tue 22 Dec', zone);
      assert.equal(longDate(NOW), 'Monday 21 December', zone);
      assert.equal(dayDiff(EARLY, NOW), 1, zone);
      assert.equal(dayName('2026-12-21T00:10:00+03:00', NOW), 'Today', zone);
      assert.equal(dayTag(EARLY, NOW), 'Tomorrow', zone);
      assert.equal(stamp('2026-12-20T23:59:00+03:00', NOW), 'Yesterday 23:59', zone);
      assert.equal(listStamp('2026-12-01T00:05:00+03:00', NOW), '1 Dec', zone);
      assert.equal(ymdLabel('2027-03-31'), 'Wed 31 Mar', zone);
    }
  } finally {
    if (before === undefined) delete process.env.TZ;
    else process.env.TZ = before;
  }
});
