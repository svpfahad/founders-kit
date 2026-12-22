// Pure parts of the calendar module: slot rules, iCalendar reading/writing/editing, recurrence expansion.
import './env.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import * as ics from '../src/calendar/ics.ts';
import { occupancy } from '../src/calendar/recur.ts';
import * as slots from '../src/calendar/slots.ts';

const R = slots.riyadhInstant;
const MIN = 60_000;
const H = 60 * MIN;
const none: slots.BusyState = { intervals: [], allDay: {} };

test('Thursday 21:30 is allowed, 21:31 is refused (the call must end by 22:00)', () => {
  const now = R(2026, 12, 20, 12, 0);
  assert.deepEqual(slots.ruleReasons(R(2026, 12, 24, 21, 30), now), []);
  assert.match(slots.ruleReasons(R(2026, 12, 24, 21, 31), now).join(), /09:00-22:00/);
  assert.deepEqual(slots.ruleReasons(R(2026, 12, 24, 9, 0), now), []);
  assert.match(slots.ruleReasons(R(2026, 12, 24, 8, 59), now).join(), /09:00-22:00/);
});

test('Friday and Saturday are refused', () => {
  const now = R(2026, 12, 20, 12, 0);
  assert.match(slots.ruleReasons(R(2026, 12, 25, 12, 0), now).join(), /Fri is not a call day/);
  assert.match(slots.ruleReasons(R(2026, 12, 26, 12, 0), now).join(), /Sat is not a call day/);
  assert.deepEqual(slots.ruleReasons(R(2026, 12, 27, 12, 0), now), []);
});

test('17 h 59 min ahead is refused, 18 h is allowed', () => {
  const now = R(2026, 12, 21, 18, 0);
  assert.match(slots.ruleReasons(now + 17 * H + 59 * MIN, now).join(), /18 hours/);
  assert.deepEqual(slots.ruleReasons(now + 18 * H, now), []);
});

test('14 days ahead is allowed, day 15 is refused', () => {
  const now = R(2026, 12, 20, 12, 0);
  assert.deepEqual(slots.ruleReasons(now + 14 * 24 * H, now), []);
  assert.match(slots.ruleReasons(now + 14 * 24 * H + 30 * MIN, now).join(), /14 days/);
  assert.match(slots.ruleReasons(R(2027, 1, 4, 10, 0), now).join(), /14 days/);
});

test('a clash 29 minutes before or after is refused, 30 minutes is allowed', () => {
  const state: slots.BusyState = { intervals: [{ start: R(2026, 12, 24, 12, 0), end: R(2026, 12, 24, 12, 30), source: 'primary' }], allDay: {} };
  assert.deepEqual(slots.clashReasons(R(2026, 12, 24, 13, 0), state), []); // starts 30 min after the entry ends
  assert.match(slots.clashReasons(R(2026, 12, 24, 12, 59), state).join(), /busy 12:00-12:30 Riyadh \(primary\)/); // 29 min after
  assert.deepEqual(slots.clashReasons(R(2026, 12, 24, 11, 0), state), []); // ends 30 min before the entry
  assert.equal(slots.clashReasons(R(2026, 12, 24, 11, 1), state).length, 1); // ends 29 min before
  assert.equal(slots.clashReasons(R(2026, 12, 24, 12, 15), state).length, 1); // overlaps
});

test('an all-day block takes the whole Riyadh day and only that day', () => {
  const state: slots.BusyState = { intervals: [], allDay: { '2026-12-24': ['primary calendar'] } };
  assert.match(slots.clashReasons(R(2026, 12, 24, 9, 0), state).join(), /whole day/);
  assert.match(slots.clashReasons(R(2026, 12, 24, 21, 30), state).join(), /whole day/);
  assert.deepEqual(slots.clashReasons(R(2026, 12, 27, 9, 0), state), []);
});

test('candidate starts are half hours on call days only, from 18 hours ahead', () => {
  const now = R(2026, 12, 21, 9, 10);
  const c = slots.candidateStarts(now, now, 14);
  assert.ok(c.length > 100);
  assert.ok(c.every((t) => t % (30 * MIN) === 0 && t >= now + 18 * H && slots.ruleReasons(t, now).length === 0));
  assert.ok(c.every((t) => ![5, 6].includes(slots.riyadh(t).dow)));
  assert.equal(slots.riyadhLabel(c[0] as number), 'Tue 22 Dec 09:00');
  assert.deepEqual(slots.candidateStarts(now, now, 14, [5, 6]), []);
});

test('free slots are spread over days and parts of the day, at most perDay on a day', () => {
  const now = R(2026, 12, 21, 9, 0);
  const free = slots.candidateStarts(now, now, 14).filter((t) => slots.clashReasons(t, none).length === 0);
  const three = slots.spread(free, 3, 2);
  assert.equal(three.length, 3);
  assert.equal(new Set(three.map((t) => slots.riyadh(t).date)).size, 3);
  assert.deepEqual(three.map(slots.riyadhLabel), ['Tue 22 Dec 09:00', 'Wed 23 Dec 12:00', 'Thu 24 Dec 17:00']);
  const many = slots.spread(free, 25, 2);
  const perDay = new Map<string, number>();
  for (const t of many) perDay.set(slots.riyadh(t).date, (perDay.get(slots.riyadh(t).date) ?? 0) + 1);
  assert.ok([...perDay.values()].every((n) => n <= 2));
  // Ten call days in the window; the last one (Mon 4 Jan) has only its 09:00 slot left inside 14 days.
  assert.equal(perDay.size, 10);
  assert.equal(many.length, 19);
});

test('merging busy intervals keeps every source', () => {
  const m = slots.mergeBusy([
    { start: 10, end: 20, source: 'primary' },
    { start: 15, end: 30, source: 'bookings file' },
    { start: 40, end: 50, source: 'shared' },
  ]);
  assert.deepEqual(m, [
    { start: 10, end: 30, sources: ['primary', 'bookings file'] },
    { start: 40, end: 50, sources: ['shared'] },
  ]);
  assert.deepEqual(slots.subtract([{ start: 0, end: 100, source: 'primary' }, { start: 0, end: 100, source: 'personal' }], 40, 60, 'primary'), [
    { start: 0, end: 40, source: 'primary' },
    { start: 60, end: 100, source: 'primary' },
    { start: 0, end: 100, source: 'personal' },
  ]);
});

// ---- iCalendar ----

test('text values are escaped and unescaped as RFC 5545 says', () => {
  const raw = 'Al-Sample, Sara; PhD \\ note\nsecond line';
  const e = ics.escapeText(raw);
  assert.equal(e, 'Al-Sample\\, Sara\\; PhD \\\\ note\\nsecond line');
  assert.equal(ics.unescapeText(e), raw);
});

test('long lines are folded at 75 octets without splitting a character', () => {
  const line = `SUMMARY:Interview: ${'عبدالرحمن '.repeat(12)}`;
  const folded = ics.fold(line);
  for (const ph of folded.split('\r\n')) assert.ok(Buffer.byteLength(ph, 'utf8') <= 75, ph);
  assert.ok(folded.split('\r\n').slice(1).every((l) => l.startsWith(' ')));
  assert.deepEqual(ics.unfold(folded), [line]);
});

const GOOGLE_EVENT = [
  'BEGIN:VCALENDAR',
  'PRODID:-//Google Inc//Google Calendar 70.9054//EN',
  'VERSION:2.0',
  'BEGIN:VTIMEZONE',
  'TZID:Asia/Riyadh',
  'BEGIN:STANDARD',
  'TZOFFSETFROM:+0300',
  'TZOFFSETTO:+0300',
  'DTSTART:19700101T000000',
  'END:STANDARD',
  'END:VTIMEZONE',
  'BEGIN:VEVENT',
  'DTSTART;TZID=Asia/Riyadh:20261223T110000',
  'DTEND;TZID=Asia/Riyadh:20261223T113000',
  'DTSTAMP:20261220T101010Z',
  'ORGANIZER;CN=farah.example@gmail.com:mailto:farah.example@gmail.com',
  'UID:abc123def@google.com',
  'ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=ACCEPTED;CN=Omar H',
  ' addad;X-NUM-GUESTS=0:mailto:omar@firm.example.com',
  'X-GOOGLE-CONFERENCE:https://meet.google.com/abc-defg-hij',
  'X-MICROSOFT-CDO-OWNERAPPTID:-123456',
  'DESCRIPTION:Join with Google Meet: https://meet.google.com/abc-defg-hij\\n\\nL',
  ' earn more about Meet at: https://support.google.com/a/users/answer/9282720',
  'SEQUENCE:0',
  'STATUS:CONFIRMED',
  'SUMMARY:Interview: Omar Haddad',
  'TRANSP:OPAQUE',
  'BEGIN:VALARM',
  'ACTION:DISPLAY',
  'DESCRIPTION:This is an event reminder',
  'TRIGGER:-P0DT0H10M0S',
  'END:VALARM',
  'END:VEVENT',
  'END:VCALENDAR',
  '',
].join('\r\n');

test('a Google event is read: times in all three forms, guests, Meet link, status', () => {
  const cal = ics.parseCalendar(GOOGLE_EVENT);
  assert.equal(cal.events.length, 1);
  const ev = cal.events[0] as ics.VEvent;
  assert.equal(ev.uid, 'abc123def@google.com');
  assert.equal(ev.summary, 'Interview: Omar Haddad');
  assert.equal(ev.status, 'CONFIRMED');
  assert.equal(ev.transp, 'OPAQUE');
  assert.equal(ev.conference, 'https://meet.google.com/abc-defg-hij');
  assert.equal(ev.organizer, 'farah.example@gmail.com');
  assert.deepEqual(ev.attendees, [{ email: 'omar@firm.example.com', status: 'ACCEPTED', cn: 'Omar Haddad' }]);
  assert.match(ev.description, /^Join with Google Meet: https:\/\/meet.google.com\/abc-defg-hij\n\nLearn more/);
  assert.equal(ev.rrule, null);
  assert.equal(ics.toInstant(ev.start as ics.IcsDate), R(2026, 12, 23, 11, 0));
  // The other two forms.
  const utc = ics.parseDate('20261223T080000Z');
  assert.equal(ics.toInstant(utc as ics.IcsDate), R(2026, 12, 23, 11, 0));
  const allDay = ics.parseDate('20261224', { VALUE: 'DATE' });
  assert.deepEqual(allDay, { date: '20261224' });
  // Other zones go through the zone database, daylight saving included.
  assert.equal(ics.toInstant({ date: '20260701', time: '120000', tzid: 'Europe/London' }), Date.UTC(2026, 6, 1, 11, 0));
  assert.equal(ics.toInstant({ date: '20261201', time: '120000', tzid: 'Europe/London' }), Date.UTC(2026, 11, 1, 12, 0));
  // An unknown zone name falls back to the file's own VTIMEZONE offset.
  assert.equal(ics.toInstant({ date: '20261201', time: '120000', tzid: 'Arab Standard Time' }, { 'Arab Standard Time': 180 }), Date.UTC(2026, 11, 1, 9, 0));
  assert.throws(() => ics.toInstant({ date: '20261201', time: '120000', tzid: 'Nowhere/Zone' }), /time zone/);
});

test('RRULE, EXDATE, RECURRENCE-ID and cancelled status are read', () => {
  const text = ['BEGIN:VCALENDAR', 'BEGIN:VEVENT', 'UID:r1', 'DTSTART;TZID=Asia/Riyadh:20261201T140000', 'DTEND;TZID=Asia/Riyadh:20261201T150000', 'RRULE:FREQ=WEEKLY;BYDAY=TU,TH', 'EXDATE;TZID=Asia/Riyadh:20261224T140000,20261231T140000', 'END:VEVENT', 'BEGIN:VEVENT', 'UID:r1', 'RECURRENCE-ID;TZID=Asia/Riyadh:20261229T140000', 'DTSTART;TZID=Asia/Riyadh:20261229T180000', 'DTEND;TZID=Asia/Riyadh:20261229T190000', 'STATUS:CANCELLED', 'END:VEVENT', 'END:VCALENDAR'].join('\n');
  const [master, override] = ics.parseCalendar(text).events as [ics.VEvent, ics.VEvent];
  assert.equal(master.rrule, 'FREQ=WEEKLY;BYDAY=TU,TH');
  assert.equal(master.exdates.length, 2);
  assert.equal(override.status, 'CANCELLED');
  assert.deepEqual(override.recurrenceId, { date: '20261229', time: '140000', tzid: 'Asia/Riyadh' });
});

test('a new event is built with CRLF, escaped text and folded lines', () => {
  const text = ics.buildEvent({
    uid: 'relay-0123456789ab@relay.local',
    start: R(2026, 12, 23, 10, 0),
    end: R(2026, 12, 23, 10, 30),
    summary: 'Interview: Al-Sample, Sara; PhD',
    location: 'https://meet.google.com/abc-defg-hij',
    description: 'https://meet.google.com/abc-defg-hij\nBring the water questions, please; thanks',
    organizer: { name: 'Farah Example', email: 'farah.example@gmail.com' },
    attendees: [{ email: 'sara@example.com' }],
    stamp: R(2026, 12, 21, 9, 0),
  });
  assert.ok(text.endsWith('END:VCALENDAR\r\n'));
  assert.ok(!/[^\r]\n/.test(text));
  assert.match(text, /\r\nSUMMARY:Interview: Al-Sample\\, Sara\\; PhD\r\n/);
  assert.match(text, /\r\nDTSTART:20261223T070000Z\r\nDTEND:20261223T073000Z\r\n/);
  assert.match(text, /\r\nORGANIZER;CN=Farah Example:mailto:farah.example@gmail.com\r\n/);
  assert.match(ics.unfold(text).join('\n'), /\nATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:sara@example.com\n/);
  const ev = ics.parseCalendar(text).events[0] as ics.VEvent;
  assert.equal(ev.summary, 'Interview: Al-Sample, Sara; PhD');
  assert.equal(ev.description.split('\n')[0], 'https://meet.google.com/abc-defg-hij');
  for (const ph of text.split('\r\n')) assert.ok(Buffer.byteLength(ph) <= 75);
});

test('a text-level edit keeps every other line byte-for-byte', () => {
  const edited = ics.editEvent(GOOGLE_EVENT, { set: { DTSTART: 'DTSTART;TZID=Asia/Riyadh:20261223T113000', DTEND: 'DTEND;TZID=Asia/Riyadh:20261223T120000', SEQUENCE: 'SEQUENCE:1' } });
  const a = GOOGLE_EVENT.split('\r\n');
  const b = edited.split('\r\n');
  assert.equal(a.length, b.length);
  const changed = a.map((l, i) => (l === b[i] ? null : [l, b[i]])).filter(Boolean);
  assert.deepEqual(changed, [
    ['DTSTART;TZID=Asia/Riyadh:20261223T110000', 'DTSTART;TZID=Asia/Riyadh:20261223T113000'],
    ['DTEND;TZID=Asia/Riyadh:20261223T113000', 'DTEND;TZID=Asia/Riyadh:20261223T120000'],
    ['SEQUENCE:0', 'SEQUENCE:1'],
  ]);
  // The VALARM's own DESCRIPTION is not the event's DESCRIPTION.
  const withDesc = ics.editEvent(GOOGLE_EVENT, { set: { LOCATION: 'LOCATION:https://meet.google.com/xyz-abcd-efg' }, add: ['ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:x@y.example.com'] });
  assert.equal(withDesc, GOOGLE_EVENT.replace('END:VEVENT', 'LOCATION:https://meet.google.com/xyz-abcd-efg\r\nATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=\r\n TRUE:mailto:x@y.example.com\r\nEND:VEVENT'));
  // Plain LF files stay LF; unknown lines and odd spacing survive.
  const lf = 'BEGIN:VCALENDAR\nX-ODD;FOO="a:b":  spaced  \nBEGIN:VEVENT\nUID:x\nDTSTART:20261223T070000Z\nX-UNKNOWN:keep me\n  folded oddly\nEND:VEVENT\nEND:VCALENDAR\n';
  assert.equal(ics.editEvent(lf, { set: { DTSTART: 'DTSTART:20261223T080000Z' } }), lf.replace('DTSTART:20261223T070000Z', 'DTSTART:20261223T080000Z'));
});

test('a series with changed instances is not edited', () => {
  const two = 'BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:a\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nUID:a\r\nRECURRENCE-ID:20261201T100000Z\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n';
  assert.throws(() => ics.editEvent(two, { set: { SEQUENCE: 'SEQUENCE:1' } }), /not one single event/);
});

test('free/busy periods are read with their type, by end time or by duration', () => {
  const p = ics.parseFreeBusy('BEGIN:VFREEBUSY\r\nFREEBUSY;FBTYPE=BUSY:20261223T060000Z/20261223T063000Z,20261223T100000Z/PT1H\r\nFREEBUSY;FBTYPE=FREE:20261221T000000Z/20261222T000000Z\r\nFREEBUSY:20261224T120000Z/PT30M\r\nFREEBUSY;FBTYPE=BUSY-TENTATIVE:20261224T130000Z/2026122\r\n 4T140000Z\r\nEND:VFREEBUSY');
  assert.deepEqual(p.map((x) => x.type), ['BUSY', 'BUSY', 'FREE', 'BUSY', 'BUSY-TENTATIVE']);
  assert.equal(p[1]?.end, Date.UTC(2026, 11, 23, 11, 0));
  assert.equal(p[4]?.end, Date.UTC(2026, 11, 24, 14, 0));
  assert.throws(() => ics.parseFreeBusy('FREEBUSY:garbage'), /cannot read/);
});

// ---- Recurrence ----

const ev = (over: Partial<ics.VEvent>): ics.VEvent => ({ uid: 'u', summary: '', status: '', transp: '', start: null, end: null, duration: null, rrule: null, rdates: [], exdates: [], recurrenceId: null, attendees: [], organizer: null, conference: null, location: '', description: '', sequence: 0, ...over });
const riyadhAt = (date: string, time: string): ics.IcsDate => ({ date, time, tzid: 'Asia/Riyadh' });

test('a weekly series is expanded, with exceptions and changed instances left out', () => {
  const series = ev({ start: riyadhAt('20261201', '140000'), end: riyadhAt('20261201', '150000'), rrule: 'FREQ=WEEKLY;BYDAY=TU,TH', exdates: [riyadhAt('20261224', '140000')] });
  const replaced = new Set([String(R(2026, 12, 29, 14, 0))]);
  const occ = occupancy(series, R(2026, 12, 21, 0, 0), R(2027, 1, 4, 0, 0), {}, replaced);
  assert.ok(occ);
  assert.deepEqual(occ.timed.map((t) => slots.riyadhLabel(t.start)), ['Tue 22 Dec 14:00', 'Thu 31 Dec 14:00']);
  assert.ok(occ.timed.every((t) => t.end - t.start === H));
});

test('COUNT, UNTIL, INTERVAL and monthly ordinal weekdays are honoured', () => {
  const win = [R(2026, 1, 1, 0, 0), R(2027, 12, 31, 0, 0)] as const;
  const count = occupancy(ev({ start: riyadhAt('20261201', '100000'), rrule: 'FREQ=DAILY;COUNT=3' }), ...win);
  assert.equal(count?.timed.length, 3);
  const until = occupancy(ev({ start: riyadhAt('20261201', '100000'), rrule: 'FREQ=DAILY;INTERVAL=2;UNTIL=20261207T070000Z' }), ...win);
  assert.deepEqual(until?.timed.map((t) => slots.riyadh(t.start).date), ['2026-12-01', '2026-12-03', '2026-12-05', '2026-12-07']);
  const second = occupancy(ev({ start: riyadhAt('20261208', '100000'), rrule: 'FREQ=MONTHLY;BYDAY=2TU;COUNT=3' }), ...win);
  assert.deepEqual(second?.timed.map((t) => slots.riyadh(t.start).date), ['2026-12-08', '2027-01-12', '2027-02-09']);
  const last = occupancy(ev({ start: riyadhAt('20261225', '100000'), rrule: 'FREQ=MONTHLY;BYDAY=-1FR;COUNT=2' }), ...win);
  assert.deepEqual(last?.timed.map((t) => slots.riyadh(t.start).date), ['2026-12-25', '2027-01-29']);
});

test('a yearly all-day entry occupies its day every year', () => {
  const birthday = ev({ start: { date: '20201227' }, end: { date: '20201228' }, rrule: 'FREQ=YEARLY' });
  const occ = occupancy(birthday, R(2026, 12, 21, 0, 0), R(2027, 1, 4, 0, 0));
  assert.deepEqual(occ, { timed: [], days: ['2026-12-27'] });
  const twoDays = ev({ start: { date: '20261224' }, end: { date: '20261226' } });
  assert.deepEqual(occupancy(twoDays, R(2026, 12, 21, 0, 0), R(2027, 1, 4, 0, 0))?.days, ['2026-12-24', '2026-12-25']);
});

test('a repeat rule Relay does not know gives null instead of a guess', () => {
  assert.equal(occupancy(ev({ start: riyadhAt('20261201', '100000'), rrule: 'FREQ=MONTHLY;BYSETPOS=-1;BYDAY=MO,TU' }), 0, Date.now() * 2), null);
  assert.equal(occupancy(ev({ start: riyadhAt('20261201', '100000'), rrule: 'FREQ=HOURLY' }), 0, Date.now() * 2), null);
  assert.equal(occupancy(ev({ start: riyadhAt('20261201', '100000'), rrule: 'FREQ=YEARLY;BYDAY=1MO' }), 0, Date.now() * 2), null);
});

test('the start of a series counts as its first day even when it does not match the rule', () => {
  // An all-day block that starts on Monday 21 Dec and then repeats on Wednesdays.
  const occ = occupancy(ev({ start: { date: '20261221' }, end: { date: '20261222' }, rrule: 'FREQ=WEEKLY;BYDAY=WE;COUNT=3' }), R(2026, 12, 20, 0, 0), R(2027, 1, 10, 0, 0));
  assert.deepEqual(occ?.days, ['2026-12-21', '2026-12-23', '2026-12-30']);
  const timed = occupancy(ev({ start: riyadhAt('20261221', '100000'), end: riyadhAt('20261221', '110000'), rrule: 'FREQ=WEEKLY;BYDAY=WE' }), R(2026, 12, 20, 0, 0), R(2026, 12, 25, 0, 0));
  assert.deepEqual(timed?.timed.map((t) => t.start), [R(2026, 12, 21, 10, 0), R(2026, 12, 23, 10, 0)]);
  // A start that does match the rule is not counted twice.
  const plain = occupancy(ev({ start: riyadhAt('20261223', '100000'), end: riyadhAt('20261223', '110000'), rrule: 'FREQ=WEEKLY;BYDAY=WE;COUNT=2' }), R(2026, 12, 20, 0, 0), R(2027, 1, 10, 0, 0));
  assert.deepEqual(plain?.timed.map((t) => t.start), [R(2026, 12, 23, 10, 0), R(2026, 12, 30, 10, 0)]);
});
