/** The Mac may stand in any time zone: every time and day HQ names is Riyadh time. */
import './helpers/env.ts';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { withZone } from './helpers/util.ts';

const { gather, buildHome, buildHealth } = await import('../src/screens.ts');
const { calendarStatus, mergeCalendar, parseCalendar } = await import('../src/readers/calendar.ts');
const { riyadhFileStamp, riyadhMidnight } = await import('../src/lib/time.ts');

const NOW = new Date('2026-12-20T16:45:00Z');
const ZONES = ['Asia/Riyadh', 'Asia/Dubai', 'America/New_York', 'Pacific/Auckland'];

/** A calendar file with one event, as HQ's Mac app writes it. */
const calendar = (event: Record<string, unknown>) =>
  parseCalendar(
    JSON.stringify({
      version: 1,
      writtenAt: '2026-12-21T09:00:00Z',
      access: 'full',
      calendars: [],
      events: [{ id: 'e1', calendarId: 'c1', title: 'An event', location: '', url: '', notes: '', status: 'confirmed', organizer: '', organizerEmail: '', mine: true, attendees: [], allDay: false, ...event }],
    }),
  );

describe('in every time zone', () => {
  it('Health and the last run name the same times', () => {
    const seen = ZONES.map((zone) =>
      withZone(zone, () => {
        const b = gather(NOW);
        return [buildHome(b).engine.autopilot.lastRunText, ...buildHealth(b).sources.map((source) => source.message)];
      }),
    );
    for (const other of seen) assert.deepEqual(other, seen[0]);
    assert.match(String(seen[0]?.[0]), /18:45/, '15:45 in London is 18:45 in Riyadh');
  });

  it('the message about an old calendar names the time in Riyadh', () => {
    const data = calendar({ start: '2026-12-21T12:00:00Z', end: '2026-12-21T13:00:00Z' });
    for (const zone of ZONES) {
      const status = withZone(zone, () => calendarStatus({ data, problem: '' }, new Date('2026-12-21T15:00:00Z')));
      assert.equal(status.message, 'The calendar was last read at 12:00.', zone);
    }
  });

  it('today and tomorrow are the days in Riyadh', () => {
    // 23:30 on 21 Dec in Riyadh. In Auckland it is the 22nd, in New York the afternoon of the 21st.
    const now = new Date('2026-12-21T20:30:00Z');
    const shown = (start: string, end: string) => ZONES.map((zone) => withZone(zone, () => mergeCalendar([], calendar({ start, end }), now).today.length));
    assert.deepEqual(shown('2026-12-20T21:30:00Z', '2026-12-20T22:00:00Z'), [1, 1, 1, 1], '00:30 today');
    assert.deepEqual(shown('2026-12-22T20:30:00Z', '2026-12-22T20:45:00Z'), [1, 1, 1, 1], '23:30 tomorrow');
    assert.deepEqual(shown('2026-12-22T21:30:00Z', '2026-12-22T22:00:00Z'), [0, 0, 0, 0], '00:30 the day after');
    assert.equal(riyadhMidnight(now, 2).toISOString(), '2026-12-22T21:00:00.000Z');
  });

  it('an all-day event keeps its day, whatever zone the Mac wrote it in', () => {
    const now = new Date('2026-12-22T09:00:00Z');
    for (const offset of ['+03:00', '+04:00', '-05:00', '+13:00']) {
      const data = calendar({ allDay: true, start: `2026-12-22T00:00:00${offset}`, end: `2026-12-23T00:00:00${offset}` });
      const [event] = mergeCalendar([], data, now).today;
      assert.equal(new Date(event?.start ?? '').toISOString(), '2026-12-21T21:00:00.000Z', offset);
    }
  });

  it('a backup is named by the time in Riyadh', () => {
    for (const zone of ZONES) assert.equal(withZone(zone, () => riyadhFileStamp(new Date('2026-12-21T21:05:09Z'))), '20261222-000509', zone);
  });
});
