import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  daysBetween,
  isoOrNull,
  parseLooseStamp,
  parseStamp,
  riyadhDate,
  riyadhToDate,
  toIso,
} from '../src/lib/time.ts';
import { must, withZone } from './helpers/util.ts';

const NOW = new Date('2026-12-20T16:45:00Z'); // 19:45 in Riyadh

describe('riyadhToDate', () => {
  it('converts Riyadh time to UTC with a fixed +3 hours', () => {
    assert.equal(must(riyadhToDate('2026-12-20', '19:45')).toISOString(), '2026-12-20T16:45:00.000Z');
    assert.equal(must(riyadhToDate('2026-12-21', '00:30')).toISOString(), '2026-12-20T21:30:00.000Z');
    assert.equal(must(riyadhToDate('2026-12-20', '02:59')).toISOString(), '2026-12-19T23:59:00.000Z');
  });

  it('reads seconds and single-digit hours', () => {
    assert.equal(must(riyadhToDate('2026-12-20', '13:00:47')).toISOString(), '2026-12-20T10:00:47.000Z');
    assert.equal(must(riyadhToDate('2026-12-20', '9:05')).toISOString(), '2026-12-20T06:05:00.000Z');
  });

  it('gives the same instant whatever the time zone of the machine', () => {
    const zones = ['UTC', 'America/Los_Angeles', 'Asia/Tokyo', 'Pacific/Kiritimati', 'Europe/London'];
    const results = zones.map((zone) => withZone(zone, () => must(riyadhToDate('2031-07-01', '10:00')).toISOString()));
    for (const result of results) assert.equal(result, '2031-07-01T07:00:00.000Z');
  });

  it('does not move with summer time', () => {
    assert.equal(must(riyadhToDate('2031-01-15', '12:00')).toISOString(), '2031-01-15T09:00:00.000Z');
    assert.equal(must(riyadhToDate('2031-07-15', '12:00')).toISOString(), '2031-07-15T09:00:00.000Z');
  });

  it('gives null for dates and times that do not exist', () => {
    assert.equal(riyadhToDate('2026-02-31', '10:00'), null);
    assert.equal(riyadhToDate('2027-02-29', '10:00'), null);
    assert.equal(riyadhToDate('2026-13-01', '10:00'), null);
    assert.equal(riyadhToDate('2026-00-10', '10:00'), null);
    assert.equal(riyadhToDate('2026-12-00', '10:00'), null);
    assert.equal(riyadhToDate('2026-12-20', '25:00'), null);
    assert.equal(riyadhToDate('2026-12-20', '24:00'), null);
    assert.equal(riyadhToDate('2026-12-20', '10:60'), null);
    assert.equal(riyadhToDate('2026-04-31', '10:00'), null);
  });

  it('accepts a leap day', () => {
    assert.equal(must(riyadhToDate('2028-02-29', '12:00')).toISOString(), '2028-02-29T09:00:00.000Z');
  });

  it('gives null for text that is not a date and a time', () => {
    assert.equal(riyadhToDate('20-12-2026', '10:00'), null);
    assert.equal(riyadhToDate('2026-12-20', ''), null);
    assert.equal(riyadhToDate('', '10:00'), null);
    assert.equal(riyadhToDate('2026-12-20', 'noon'), null);
  });
});

describe('riyadhDate', () => {
  it('is the date in Riyadh, not in UTC', () => {
    assert.equal(riyadhDate(new Date('2026-12-20T20:59:59Z')), '2026-12-20');
    assert.equal(riyadhDate(new Date('2026-12-20T21:00:00Z')), '2026-12-21');
    assert.equal(riyadhDate(new Date('2026-12-31T21:30:00Z')), '2027-01-01');
  });

  it('does not depend on the machine zone', () => {
    for (const zone of ['UTC', 'Pacific/Auckland', 'America/New_York']) {
      assert.equal(withZone(zone, () => riyadhDate(NOW)), '2026-12-20');
    }
  });
});

describe('parseStamp', () => {
  it('reads a date with seconds, with minutes only, and a date alone', () => {
    assert.equal(must(parseStamp('2026-12-20 13:00:47')).toISOString(), '2026-12-20T10:00:47.000Z');
    assert.equal(must(parseStamp('2026-11-08 12:00')).toISOString(), '2026-11-08T09:00:00.000Z');
    assert.equal(must(parseStamp('2026-12-20')).toISOString(), '2026-12-19T21:00:00.000Z');
    assert.equal(must(parseStamp('2026-12-20T13:05')).toISOString(), '2026-12-20T10:05:00.000Z');
  });

  it('ignores spaces around and text after', () => {
    assert.equal(must(parseStamp('  2026-11-08 12:00  ')).toISOString(), '2026-11-08T09:00:00.000Z');
    assert.equal(must(parseStamp('2026-11-08 12:00 Riyadh')).toISOString(), '2026-11-08T09:00:00.000Z');
  });

  it('gives null for empty, unreadable or impossible stamps', () => {
    assert.equal(parseStamp(''), null);
    assert.equal(parseStamp('yesterday'), null);
    assert.equal(parseStamp('20 Dec 2026'), null);
    assert.equal(parseStamp('2026-02-31 10:00'), null);
  });
});

describe('daysBetween', () => {
  it('counts whole days', () => {
    assert.equal(daysBetween('2026-12-20', '2027-01-17'), 28);
    assert.equal(daysBetween('2026-12-20', '2026-12-20'), 0);
    assert.equal(daysBetween('2026-12-31', '2027-01-01'), 1);
  });

  it('is negative when the second date is earlier', () => {
    assert.equal(daysBetween('2027-01-17', '2026-12-20'), -28);
  });

  it('gives 0 when a date is not valid', () => {
    assert.equal(daysBetween('nonsense', '2026-12-20'), 0);
    assert.equal(daysBetween('2026-12-20', '2026-02-31'), 0);
  });
});

describe('toIso and isoOrNull', () => {
  it('writes the machine offset and round-trips to the same instant', () => {
    const d = new Date('2026-12-20T16:45:30Z');
    const iso = toIso(d);
    assert.match(iso, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/);
    assert.equal(new Date(iso).getTime(), d.getTime());
  });

  it('writes +03:00 for a machine in Riyadh and -05:00 in New York in winter', () => {
    const d = new Date('2026-12-20T16:45:30Z');
    assert.equal(withZone('Asia/Riyadh', () => toIso(d)), '2026-12-20T19:45:30+03:00');
    assert.equal(withZone('America/New_York', () => toIso(d)), '2026-12-20T11:45:30-05:00');
  });

  it('gives null for no date or an invalid date', () => {
    assert.equal(isoOrNull(null), null);
    assert.equal(isoOrNull(new Date('nope')), null);
    assert.equal(isoOrNull(new Date(NOW)), toIso(NOW));
  });
});

describe('parseLooseStamp', () => {
  it('reads "20 Dec 19:00:" and infers the year', () => {
    const s = parseLooseStamp('20 Dec 19:00: BOOKED Prof. Whitfield', NOW);
    assert.equal(must(s.at).toISOString(), '2026-12-20T16:00:00.000Z');
    assert.equal(s.when, '20 Dec 2026 19:00');
    assert.equal(s.rest, 'BOOKED Prof. Whitfield');
  });

  it('reads a stamp with a year', () => {
    const s = parseLooseStamp('12 Dec 2026 09:00: SHORT SUMMARY AFTER EVERY CALL', NOW);
    assert.equal(must(s.at).toISOString(), '2026-12-12T06:00:00.000Z');
    assert.equal(s.when, '12 Dec 2026 09:00');
    assert.equal(s.rest, 'SHORT SUMMARY AFTER EVERY CALL');
  });

  it('takes the start of a time range', () => {
    const s = parseLooseStamp('20 Dec 16:00-16:10: qno 201-210 ADDED', NOW);
    assert.equal(must(s.at).toISOString(), '2026-12-20T13:00:00.000Z');
    assert.equal(s.when, '20 Dec 2026 16:00');
    assert.equal(s.rest, 'qno 201-210 ADDED');
  });

  it('reads a "~" before an approximate time', () => {
    const s = parseLooseStamp('20 Dec ~14:00: Dr. Okafor messaged', NOW);
    assert.equal(must(s.at).toISOString(), '2026-12-20T11:00:00.000Z');
    assert.equal(s.rest, 'Dr. Okafor messaged');
  });

  it('reads a date with no time as the start of that day in Riyadh', () => {
    const s = parseLooseStamp('10 Dec: Ms. Nwosu messaged', NOW);
    assert.equal(must(s.at).toISOString(), '2026-12-09T21:00:00.000Z');
    assert.equal(s.when, '10 Dec 2026');
    assert.equal(s.rest, 'Ms. Nwosu messaged');
  });

  it('reads "3 Dec ~21:00 Riyadh (reply watch):"', () => {
    const s = parseLooseStamp('3 Dec ~21:00 Riyadh (reply watch): nothing new', NOW);
    assert.equal(must(s.at).toISOString(), '2026-12-03T18:00:00.000Z');
    assert.equal(s.when, '3 Dec 2026 21:00');
    assert.equal(s.rest, 'nothing new');
  });

  it('reads a full month name', () => {
    const s = parseLooseStamp('20 December 19:00: text', NOW);
    assert.equal(must(s.at).toISOString(), '2026-12-20T16:00:00.000Z');
    assert.equal(s.rest, 'text');
  });

  it('gives no time and the text unchanged when there is no stamp', () => {
    const s = parseLooseStamp('Brief ready: Dana Whitfield, Tue 22 Dec 11:30', NOW);
    assert.equal(s.at, null);
    assert.equal(s.when, '');
    assert.equal(s.rest, 'Brief ready: Dana Whitfield, Tue 22 Dec 11:30');
  });

  it('reads a stamp in brackets near the start, but not "(done 20 Dec …"', () => {
    const s = parseLooseStamp('(done 20 Dec 13:00: x)', NOW);
    // "(done 20 Dec ..." is not a stamp in brackets of the form "(20 Dec, 14:00)".
    assert.equal(s.at, null);
    const inner = parseLooseStamp('Reply from Ek (20 Dec, 14:00) about the topic', NOW);
    assert.equal(must(inner.at).toISOString(), '2026-12-20T11:00:00.000Z');
    assert.equal(inner.when, '');
    assert.equal(inner.rest, 'Reply from Ek (20 Dec, 14:00) about the topic');
  });

  it('takes the latest year that is not in the future', () => {
    const jan2 = new Date('2027-01-02T09:00:00Z');
    assert.equal(must(parseLooseStamp('28 Dec: x', jan2).at).toISOString(), '2026-12-27T21:00:00.000Z');
    assert.equal(must(parseLooseStamp('1 Jan: x', jan2).at).toISOString(), '2026-12-31T21:00:00.000Z');
    assert.equal(must(parseLooseStamp('2 Jan 08:00: x', jan2).at).toISOString(), '2027-01-02T05:00:00.000Z');
    assert.equal(parseLooseStamp('28 Dec: x', jan2).when, '28 Dec 2026');
    assert.equal(parseLooseStamp('1 Jan: x', jan2).when, '1 Jan 2027');
  });

  it('reads a note that is a little ahead of now as this year', () => {
    // "22 Dec" written on 20 Dec at 19:45 is within the 36 hours of leeway.
    assert.equal(must(parseLooseStamp('22 Dec: x', NOW).at).toISOString(), '2026-12-21T21:00:00.000Z');
    // "25 Dec" is too far ahead: it was last year.
    assert.equal(must(parseLooseStamp('25 Dec: x', NOW).at).toISOString(), '2025-12-24T21:00:00.000Z');
  });

  it('keeps an explicit year even when it is in the future', () => {
    assert.equal(must(parseLooseStamp('20 Dec 2031 10:00: x', NOW).at).toISOString(), '2031-12-20T07:00:00.000Z');
  });

  it('gives no time for a date that does not exist', () => {
    const s = parseLooseStamp('31 Feb 10:00: x', NOW);
    assert.equal(s.at, null);
    assert.equal(s.rest, 'x');
  });
});
