import { DATA_DIR, HOME_COPY } from './helpers/env-copy.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { STAGE02_REL } from './helpers/paths.ts';
import { writeFeed } from './helpers/feed.ts';

const { parseCalendar, readCalendar, calendarStatus, mergeCalendar, lastName, namesInFull, setServerStart, CALENDAR_OFF, MAX_EVENTS } = await import('../src/readers/calendar.ts');
const { parseBookings } = await import('../src/readers/bookings.ts');
const { gather, buildHome, buildHealth, buildBadge, buildOutreach } = await import('../src/screens.ts');
const { must } = await import('./helpers/util.ts');
const { linkVerdict } = await import('../../shared/sites.ts');
type CalEvent = import('../src/readers/calendar.ts').CalEvent;
type CalendarData = import('../src/readers/calendar.ts').CalendarData;

const NOW = new Date('2026-12-21T09:00:00Z'); // Mon 21 Dec, 12:00 in Riyadh
const FILE = path.join(DATA_DIR, 'calendar.json');
const iso = (d: Date | string | null) => new Date(must(d)).toISOString();

/* ---------- builders ---------- */

let counter = 0;
function ev(o: { title: string; start: string; minutes?: number } & Partial<Omit<CalEvent, 'start' | 'end'>>): CalEvent {
  const { title, start, minutes = 30, ...rest } = o;
  const from = new Date(start);
  return {
    id: `event-${(counter += 1)}`,
    calendarId: 'cal-work',
    title,
    start: from,
    end: new Date(from.getTime() + minutes * 60_000),
    allDay: false,
    location: '',
    url: '',
    notes: '',
    status: 'confirmed',
    organizer: '',
    organizerEmail: '',
    // The founder's own event, unless a test says it is an invitation from someone else.
    mine: true,
    attendees: [],
    ...rest,
  };
}
const data = (events: CalEvent[], access: CalendarData['access'] = 'full'): CalendarData => ({
  writtenAt: NOW,
  access,
  calendars: [
    { id: 'cal-work', title: 'Work', account: 'iCloud' },
    { id: 'cal-home', title: 'Home', account: 'iCloud' },
  ],
  events,
});
const HEADER = 'person,organisation,segment,date_riyadh,time_riyadh,their_timezone,meeting_link,official_email,booked_on,notes';
const row = (person: string, date: string, time: string, link = '', email = '', org = 'Test Org', notes = '') =>
  `"${person}",${org},B,${date},${time},,${link},${email},2026-12-20,${notes}`;
const bookings = (...rows: string[]) => parseBookings([HEADER, ...rows].join('\n'), [], NOW);
const merge = (b: ReturnType<typeof bookings>, events: CalEvent[]) => mergeCalendar(b, data(events), NOW);
const MEET = 'https://meet.google.com/abc-defg-hij';

/* ---------- the reader ---------- */

describe('parseCalendar', () => {
  const file = (extra: Record<string, unknown> = {}) =>
    JSON.stringify({
      version: 1,
      writtenAt: '2026-12-21T11:58:00+03:00',
      access: 'full',
      calendars: [{ id: 'c1', title: 'Work', account: 'iCloud' }],
      events: [],
      ...extra,
    });
  const event = (extra: Record<string, unknown> = {}) => ({
    id: 'e1', calendarId: 'c1', title: 'Team lunch', start: '2026-12-21T12:00:00+03:00', end: '2026-12-21T13:00:00+03:00',
    allDay: false, location: '', url: '', notes: '', status: 'confirmed', organizer: '', attendees: [], ...extra,
  });

  it('reads a good file', () => {
    const parsed = parseCalendar(file({ events: [event()] }));
    assert.equal(parsed.access, 'full');
    assert.equal(parsed.events.length, 1);
    assert.equal(iso(must(parsed.events[0]).start), '2026-12-21T09:00:00.000Z');
    assert.equal(parsed.calendars[0]?.title, 'Work');
  });

  it('refuses the wrong version, a missing time of writing, an unknown access state and a missing list', () => {
    assert.throws(() => parseCalendar('nope'), /not valid JSON/);
    assert.throws(() => parseCalendar(file({ version: 2 })), /version is not 1/);
    assert.throws(() => parseCalendar(file({ writtenAt: 'x' })), /no time of writing/);
    assert.throws(() => parseCalendar(file({ access: 'sure' })), /no known access state/);
    assert.throws(() => parseCalendar(file({ events: 'x' })), /no list of events/);
  });

  it('cuts the title to 200, the place to 300 and the notes to 2000 characters', () => {
    const long = 'word '.repeat(900);
    const parsed = parseCalendar(file({ events: [event({ title: long, location: long, notes: long })] }));
    const e = must(parsed.events[0]);
    assert.ok(e.title.length <= 200 && e.location.length <= 300 && e.notes.length <= 2000);
    assert.ok(e.title.endsWith('…'));
  });

  it('keeps 2,000 events at most and drops events that cannot be read', () => {
    const many = Array.from({ length: 2300 }, (_, i) => event({ id: `e${i}` }));
    assert.equal(parseCalendar(file({ events: many })).events.length, MAX_EVENTS);
    const mixed = [event(), event({ id: 'e2', start: 'soon' }), event({ id: '' }), 'x', null, event({ id: 'e3', status: 'odd' })];
    const parsed = parseCalendar(file({ events: mixed }));
    assert.deepEqual(parsed.events.map((e) => e.id), ['e1', 'e3']);
    assert.equal(must(parsed.events[1]).status, 'none');
  });
});

describe('calendarStatus and the file on disk', () => {
  const plainEvent = { id: 'e1', calendarId: 'c1', title: 'A', start: '2026-12-21T12:00:00+03:00', end: '2026-12-21T13:00:00+03:00', allDay: false, location: '', url: '', notes: '', status: 'confirmed', organizer: '', attendees: [] };
  const written = (access: string, writtenAt = '2026-12-21T11:58:00+03:00', events: unknown[] = []) =>
    fs.writeFileSync(FILE, JSON.stringify({ version: 1, writtenAt, access, calendars: [{ id: 'c1', title: 'Work', account: 'iCloud' }], events }));

  it('is waiting for the first three minutes after the server started, then off, when there is no file', () => {
    assert.equal(fs.existsSync(FILE), false);
    setServerStart(NOW.getTime() - 60_000);
    assert.equal(calendarStatus(readCalendar(), NOW).state, 'waiting');
    setServerStart(NOW.getTime() - 4 * 60_000);
    assert.deepEqual(calendarStatus(readCalendar(), NOW), { state: 'off', message: CALENDAR_OFF, events: 0, readAt: null });
    assert.equal(CALENDAR_OFF, "This copy of HQ's Mac app does not read the calendar.");
  });

  it('is ok with full access', () => {
    written('full', '2026-12-21T11:58:00+03:00', [plainEvent]);
    const status = calendarStatus(readCalendar(), NOW);
    assert.deepEqual(status, { state: 'ok', message: '', events: 1, readAt: status.readAt });
    assert.equal(iso(status.readAt), '2026-12-21T08:58:00.000Z');
  });

  it('is waiting, with the question in words, when macOS has not been asked', () => {
    written('not-asked');
    const status = calendarStatus(readCalendar(), NOW);
    assert.equal(status.state, 'waiting');
    assert.equal(status.message, 'macOS is asking whether HQ may read your calendar. Click Allow.');
  });

  it('is denied, with where to switch it on, for denied, restricted and write-only', () => {
    for (const access of ['denied', 'restricted', 'write-only']) {
      written(access);
      const status = calendarStatus(readCalendar(), NOW);
      assert.equal(status.state, 'denied', access);
      assert.equal(status.message, 'HQ may not read your calendar. Switch it on in System Settings, Privacy & Security, Calendars.');
    }
  });

  it('keeps the events and waits when the file is more than 20 minutes old', () => {
    written('full', '2026-12-21T11:30:00+03:00', [plainEvent]);
    const status = calendarStatus(readCalendar(), NOW);
    assert.equal(status.state, 'waiting');
    assert.equal(status.message, 'The calendar was last read at 11:30.');
    assert.equal(status.events, 1);
    assert.equal(readCalendar().data?.events.length, 1);
    written('full', '2026-12-21T11:41:00+03:00');
    assert.equal(calendarStatus(readCalendar(), NOW).state, 'ok', '19 minutes is not old');
  });

  it('says what is wrong with a file it cannot read, and still gives a status', () => {
    fs.writeFileSync(FILE, '{"version": 1');
    const read = readCalendar();
    assert.equal(read.data, null);
    assert.match(read.problem, /^calendar\.json cannot be read \(it is not valid JSON\)/);
    assert.equal(calendarStatus(read, NOW).state, 'waiting');
  });

  it('shows up in Health as the Mac calendar source: found words, warn only while macOS has not answered', () => {
    written('full', '2026-12-21T11:58:00+03:00');
    let source = must(gather(NOW).sources.list().find((s) => s.id === 'calendar'));
    assert.equal(source.state, 'ok');
    assert.equal(source.found, '0 events, 1 calendar');
    assert.equal(source.label, 'Mac calendar');
    assert.equal(source.readFrom, 'Calendar on this Mac');
    written('denied');
    source = must(gather(NOW).sources.list().find((s) => s.id === 'calendar'));
    assert.deepEqual([source.state, source.found], ['ok', 'Not allowed']);
    assert.equal(buildHealth(gather(NOW)).calendar.state, 'denied');
    assert.match(buildHealth(gather(NOW)).calendar.message, /System Settings/);
    written('not-asked');
    source = must(gather(NOW).sources.list().find((s) => s.id === 'calendar'));
    assert.equal(source.state, 'warn');
    assert.match(source.message, /Click Allow/);
    fs.rmSync(FILE);
  });
});

/* ---------- matching a booking to an event ---------- */

describe('lastName', () => {
  it('takes the last word, with no bracket, of four letters or more', () => {
    assert.equal(lastName('Prof. Dana Whitfield'), 'Whitfield');
    assert.equal(lastName('Dr. Omar Al-Sabri (Test University)'), 'Al-Sabri');
    assert.equal(lastName('Mr. Md Abdul Karim'), 'Karim');
    assert.equal(lastName('Prof. Jonas Ek'), null);
    assert.equal(lastName('Dr. Hana Ng'), null);
  });
});

describe('namesInFull', () => {
  it('takes the last name and one more of the names, as whole words in any letter case', () => {
    assert.equal(namesInFull('Interview: Dana Whitfield', 'Prof. Dana Whitfield'), true);
    assert.equal(namesInFull('WHITFIELD, dana', 'Prof. Dana Whitfield'), true);
    assert.equal(namesInFull('Interview: Dr. Tariq Mansour', 'Dr. Tariq Saeed Mansour'), true, 'a middle name may be left out');
    assert.equal(namesInFull('Abdul Karim', 'Mr. Md Abdul Karim'), true);
    assert.equal(namesInFull('Danae Whitfield', 'Prof. Dana Whitfield'), false, 'a whole word');
  });

  it('is not met by the last name alone, by a relative, or by the title and the small words', () => {
    assert.equal(namesInFull('Interview: Whitfield', 'Prof. Dana Whitfield'), false);
    assert.equal(namesInFull('Lina Haddad', 'Prof. Omar Haddad'), false);
    assert.equal(namesInFull('Haddad family call', 'Prof. Omar Haddad'), false);
    assert.equal(namesInFull('Prof. Haddad', 'Prof. Omar Haddad'), false, 'the title is no name');
    assert.equal(namesInFull('Lina Al Sabri', 'Dr. Omar Al Sabri (Test University)'), false, 'nor is a small word between names');
    assert.equal(namesInFull('Dana', 'Prof. Dana Whitfield'), false);
  });

  it('takes a single name by itself, and nothing for a last name too short to tell', () => {
    assert.equal(namesInFull('Call with Okafor', 'Dr. Okafor'), true);
    assert.equal(namesInFull('Jonas Ek', 'Prof. Jonas Ek'), false);
  });
});

describe('mergeCalendar: matching', () => {
  it("matches the founder's own event by the same meeting link in the notes when it names the person, and ignores the query and the letter case", () => {
    const b = bookings(row('Prof. Dana Whitfield', '2026-12-24', '13:00', MEET));
    const notes = 'Join: HTTPS://MEET.GOOGLE.COM/abc-defg-hij?authuser=1 thanks';
    const m = merge(b, [ev({ title: 'Interview: Dana Whitfield', start: '2026-12-24T13:00:00+03:00', minutes: 45, notes })]);
    const call = must(m.bookings[0]).call;
    assert.equal(call.source, 'both');
    assert.equal(call.calendarNote, '');
    assert.equal(iso(call.end), '2026-12-24T10:45:00.000Z', 'surely the call: its length is the event');
    assert.equal(iso(call.start), '2026-12-24T10:00:00.000Z');
    // The link alone, at the booked time: the call is on the calendar, and nothing is taken from the event.
    const alone = must(merge(b, [ev({ title: 'Chat', start: '2026-12-24T13:00:00+03:00', minutes: 45, notes })]).bookings[0]).call;
    assert.equal(alone.source, 'both');
    assert.equal(alone.calendarNote, '');
    assert.equal(iso(alone.end), '2026-12-24T10:30:00.000Z');
  });

  it('matches a link in the event address, and the backup link of an in-person call', () => {
    const b = bookings(row('Dr. Priya Raman', '2026-12-24', '09:00', `"IN PERSON: their office (Meet backup, ${MEET})"`));
    const m = merge(b, [ev({ title: 'Something', start: '2026-12-24T09:00:00+03:00', location: 'Office', url: MEET })]);
    assert.equal(must(m.bookings[0]).call.source, 'both');
  });

  it('matches by the last name in the title when there is no link, with starts at most 14 days apart', () => {
    const b = bookings(row('Dr. Chidi Okafor', '2026-12-24', '11:30'));
    const near = merge(b, [ev({ title: 'Interview: Dr Okafor', start: '2026-12-26T10:00:00+03:00' })]);
    assert.equal(must(near.bookings[0]).call.source, 'both');
    const far = merge(b, [ev({ title: 'Interview: Dr Okafor', start: '2027-01-17T10:00:00+03:00' })]);
    assert.equal(must(far.bookings[0]).call.source, 'bookings');
  });

  it('matches the name as a whole word only, in any letter case', () => {
    const b = bookings(row('Dr. Chidi Okafor', '2026-12-24', '11:30'));
    assert.equal(must(merge(b, [ev({ title: 'okafor call', start: '2026-12-24T14:30:00+03:00' })]).bookings[0]).call.source, 'both');
    assert.equal(must(merge(b, [ev({ title: 'Okaforsson lunch', start: '2026-12-24T15:30:00+03:00' })]).bookings[0]).call.source, 'bookings');
  });

  it('matches a hyphenated last name as one word', () => {
    const b = bookings(row('Dr. Omar Al-Sabri (Test University)', '2026-12-24', '13:00'));
    const m = merge(b, [ev({ title: 'Interview: Al-Sabri (in their office, Test University)', start: '2026-12-24T16:00:00+03:00' })]);
    assert.equal(must(m.bookings[0]).call.source, 'both');
    const other = merge(b, [ev({ title: 'Meeting with Sabri', start: '2026-12-24T16:00:00+03:00' })]);
    assert.equal(must(other.bookings[0]).call.source, 'bookings');
  });

  it('takes the nearest event when several carry the name, and leaves the booking at its own time', () => {
    const b = bookings(row('Dr. Chidi Okafor', '2026-12-24', '11:30'));
    const far = ev({ title: 'Okafor', start: '2026-12-28T10:30:00+03:00' });
    const near = ev({ title: 'Okafor', start: '2026-12-25T10:30:00+03:00' });
    const call = must(merge(b, [far, near]).bookings[0]).call;
    assert.equal(iso(call.start), '2026-12-24T08:30:00.000Z', 'a name alone never moves a call');
    assert.equal(call.calendarNote, 'Your calendar has this call at Fri 25 Dec 10:30. The bookings file says Thu 24 Dec 11:30. Check which is right.');
  });

  it('gives an event to one booking only', () => {
    const b = bookings(row('Dr. Chidi Okafor', '2026-12-24', '11:30', MEET), row('Dr. Chidi Okafor', '2026-12-24', '11:30', MEET, '', 'Other Org'));
    const m = merge(b, [ev({ title: 'Okafor', start: '2026-12-24T11:30:00+03:00', notes: MEET })]);
    assert.deepEqual(m.bookings.map((x) => x.call.source), ['both', 'bookings']);
  });

  it('never matches by the time alone: an event at the same minute that names nobody is not the call', () => {
    const b = bookings(row('Dr. Chidi Okafor', '2026-12-24', '11:30', MEET), row('Prof. Dana Whitfield', '2026-12-24', '15:00', 'https://meet.google.com/zzz-yyyy-xxx'));
    const m = merge(b, [
      ev({ title: 'Planning talk', start: '2026-12-24T15:00:00+03:00', notes: 'https://meet.google.com/other-link-here' }),
      ev({ title: 'Okafor', start: '2026-12-24T11:30:00+03:00' }),
    ]);
    assert.equal(must(m.bookings[0]).call.source, 'both', "the founder's own event that names the person");
    const timed = must(m.bookings[1]).call;
    assert.equal(timed.source, 'bookings');
    assert.equal(timed.calendarNote, 'Not on your Mac calendar.');
    assert.equal(iso(timed.start), '2026-12-24T12:00:00.000Z');
  });

  it("matches the founder's own interview event by the booking email among its guests, in any letter case, and trusts its time", () => {
    const b = bookings(row('Prof. Dana Whitfield', '2026-12-24', '15:00', '', 'Dana.Whitfield@Example.org'), row('Dr. Chidi Okafor', '2026-12-24', '17:00'));
    const guests = [{ name: 'D. W.', email: 'dana.whitfield@example.org', status: 'accepted', me: false }];
    const m = merge(b, [ev({ title: 'First interview', start: '2026-12-24T16:00:00+03:00', attendees: guests })]);
    const call = must(m.bookings[0]).call;
    assert.equal(call.source, 'both');
    assert.equal(call.calendarNote, 'Moved on your calendar. The bookings file still says Thu 24 Dec 15:00.');
    assert.equal(iso(call.start), '2026-12-24T13:00:00.000Z');
    assert.equal(must(m.bookings[1]).call.source, 'bookings');
    assert.equal(must(m.bookings[1]).call.calendarNote, 'Not on your Mac calendar.');
  });

  it('does not take another kind of meeting with the same guest for the call the founder moved: it asks the founder to check', () => {
    const b = bookings(row('Prof. Dana Whitfield', '2026-12-24', '15:00', '', 'dana.whitfield@example.org'));
    const guests = [{ name: 'Dana Whitfield', email: 'dana.whitfield@example.org', status: 'accepted', me: false }];
    const call = must(merge(b, [ev({ title: 'Planning talk', start: '2026-12-24T16:00:00+03:00', attendees: guests })]).bookings[0]).call;
    assert.equal(iso(call.start), '2026-12-24T12:00:00.000Z', 'the call stays where the bookings file has it');
    assert.equal(call.calendarFlag, 'check');
    assert.equal(call.calendarNote, 'Your calendar has this call at Thu 24 Dec 16:00. The bookings file says Thu 24 Dec 15:00. Check which is right.');
    // At the booked time the same event is the call: the time ties it to the call.
    const same = must(merge(b, [ev({ title: 'Planning talk', start: '2026-12-24T15:00:00+03:00', minutes: 50, attendees: guests })]).bookings[0]).call;
    assert.equal(same.calendarFlag, '');
    assert.equal(iso(same.end), '2026-12-24T12:50:00.000Z', 'surely the call: its length is the event');
  });

  it('does not match an all-day event by a guest or a name', () => {
    const b = bookings(row('Prof. Dana Whitfield', '2026-12-24', '15:00', '', 'dana@example.org'));
    const guests = [{ name: 'Dana Whitfield', email: 'dana@example.org', status: 'accepted', me: false }];
    const m = merge(b, [ev({ title: 'Whitfield day', start: '2026-12-24T00:00:00+03:00', allDay: true, minutes: 1440, attendees: guests })]);
    assert.equal(must(m.bookings[0]).call.source, 'bookings');
  });

  it('prefers the guest with the booking email, then an event that names the person, and takes nothing else', () => {
    const b = bookings(row('Dr. Chidi Okafor', '2026-12-21', '16:00', '', 'Okafor@Example.com'));
    const start = '2026-12-21T16:00:00+03:00';
    const first = ev({ title: 'Other', start });
    const named = ev({ title: 'Other', start, attendees: [{ name: 'Dr. Chidi OKAFOR', email: '', status: 'accepted', me: false }] });
    const mailed = ev({ title: 'Other', start, attendees: [{ name: 'Someone', email: 'okafor@example.com', status: 'accepted', me: false }] });
    // The events that were taken are the ones not left in "today".
    const taken = (events: CalEvent[]) => {
      const left = new Set(merge(b, events).today.map((d) => d.id));
      return events.filter((e) => !left.has(e.id)).map((e) => e.id);
    };
    assert.deepEqual(taken([first, named, mailed]), [mailed.id]);
    assert.deepEqual(taken([first, named]), [named.id]);
    assert.deepEqual(taken([first, ev({ title: 'Third', start })]), [], 'the same minute is not a match');
  });

  it('runs the passes in order: an event that names one person is not taken by another call through its link', () => {
    const b = bookings(row('Mr. Pat Doyle', '2026-12-24', '13:00'), row('Dr. Lena Brandt', '2026-12-28', '10:00'));
    const event = ev({ title: 'Interview: Brandt', start: '2026-12-24T13:00:00+03:00' });
    const m = merge(b, [event]);
    assert.equal(must(m.bookings[0]).call.source, 'bookings', 'the same time is not a match');
    const brandt = must(m.bookings[1]).call;
    assert.equal(brandt.source, 'both', 'the name is');
    assert.equal(iso(brandt.start), '2026-12-28T07:00:00.000Z', 'and it does not move the call');
    assert.equal(brandt.calendarNote, 'Your calendar has this call at Thu 24 Dec 13:00. The bookings file says Mon 28 Dec 10:00. Check which is right.');
    // A link says which room, not which call: the event is Brandt's, whose name it carries.
    const c = bookings(row('Dr. Lena Brandt', '2026-12-24', '13:00'), row('Mr. Pat Doyle', '2026-12-24', '13:00', MEET));
    const linked = ev({ title: 'Interview: Brandt', start: '2026-12-24T13:00:00+03:00', notes: MEET });
    assert.deepEqual(merge(c, [linked]).bookings.map((x) => x.call.source), ['both', 'bookings']);
    // The guest's address comes before everything else.
    const d = bookings(row('Dr. Lena Brandt', '2026-12-24', '13:00'), row('Mr. Pat Doyle', '2026-12-24', '13:00', MEET, 'pat@doyle.example'));
    const invited = ev({ title: 'Interview: Brandt', start: '2026-12-24T13:00:00+03:00', attendees: [{ name: 'P', email: 'pat@doyle.example', status: 'accepted', me: false }] });
    assert.deepEqual(merge(d, [invited]).bookings.map((x) => x.call.source), ['bookings', 'both']);
  });
});

describe('mergeCalendar: invitations from other people', () => {
  const HIS = 'dana.whitfield@example.org';
  const b = () => bookings(row('Prof. Dana Whitfield', '2026-12-21', '16:00', MEET, HIS, 'Palm Grove Farms'));
  const theirs = (o: Parameters<typeof ev>[0]) => ev({ mine: false, organizer: 'Someone Else', organizerEmail: 'someone@other.example', ...o });
  const whitfield = (events: CalEvent[]) => must(merge(b(), events).bookings.find((x) => x.call.person === 'Prof. Dana Whitfield')).call;

  it("cannot move a call: a stranger's invitation with the person's name and address as a guest matches nothing", () => {
    const guests = [{ name: 'Prof. Dana Whitfield', email: HIS, status: 'accepted', me: false }];
    const fake = theirs({ title: 'Interview: Prof. Dana Whitfield (Palm Grove Farms)', start: '2026-12-21T18:00:00+03:00', attendees: guests });
    const m = merge(b(), [fake]);
    const call = whitfield([fake]);
    assert.equal(call.source, 'bookings');
    assert.equal(call.calendarNote, '');
    assert.equal(iso(call.start), '2026-12-21T13:00:00.000Z');
    assert.equal(m.bookings.length, 1, 'and it does not become a second call');
    assert.deepEqual(m.today.map((d) => d.title), ['Interview: Prof. Dana Whitfield (Palm Grove Farms)'], 'it is listed with the day, as a plain event');
  });

  it('cannot cancel a call: the same invitation, cancelled, changes nothing', () => {
    const fake = theirs({ title: 'Interview: Whitfield', start: '2026-12-21T16:00:00+03:00', status: 'cancelled' });
    const call = whitfield([fake]);
    assert.equal(call.calendarNote, '');
    assert.equal(call.source, 'bookings');
    assert.equal(call.status, 'upcoming');
  });

  it('never becomes a call by its title, and its own link is never a way to join', () => {
    const fake = theirs({
      title: 'Interview: Prof. Ada Stone (Pump Works)',
      start: '2026-12-21T12:20:00+03:00',
      url: 'https://zoom.us.join-meeting.example/j/8812',
      notes: 'Join https://zoom.us.join-meeting.example/j/8812',
    });
    const m = merge(bookings(), [fake]);
    assert.deepEqual(m.bookings, []);
    assert.deepEqual(m.today.map((d) => d.title), ['Interview: Prof. Ada Stone (Pump Works)']);
    assert.ok(!JSON.stringify(m).includes('join-meeting.example'), 'the link is nowhere in what the screens get');
  });

  it("cannot move or cancel a call even with the call's own meeting link: it asks the founder to check", () => {
    // From the person's own address, with the link, an hour later.
    const real = theirs({ title: 'Call', start: '2026-12-21T17:00:00+03:00', notes: MEET, organizerEmail: HIS });
    const call = whitfield([real]);
    assert.equal(call.source, 'both');
    assert.equal(call.calendarFlag, 'check');
    assert.equal(iso(call.start), '2026-12-21T13:00:00.000Z', 'the call stays where the bookings file has it');
    assert.equal(call.calendarNote, 'Their invitation on your calendar has this call at Mon 21 Dec 17:00. The bookings file says Mon 21 Dec 16:00. Check which is right.');
    // From anyone else who holds the link.
    const other = whitfield([theirs({ title: 'Call', start: '2026-12-21T17:00:00+03:00', notes: MEET })]);
    assert.equal(iso(other.start), '2026-12-21T13:00:00.000Z');
    assert.equal(other.calendarNote, "An invitation with this call's link has this call at Mon 21 Dec 17:00. The bookings file says Mon 21 Dec 16:00. Check which is right.");
    // Cancelled, at the booked time or an hour after it: the call is still on.
    for (const start of ['2026-12-21T16:00:00+03:00', '2026-12-21T17:00:00+03:00']) {
      const cancelled = whitfield([theirs({ title: 'x', start, notes: MEET, status: 'cancelled' })]);
      assert.equal(cancelled.status, 'upcoming');
      assert.equal(cancelled.calendarFlag, 'check');
      assert.equal(cancelled.calendarNote, "An invitation with this call's link is cancelled on your calendar. Check that the call is still on.");
    }
    const fromThem = whitfield([theirs({ title: 'x', start: '2026-12-21T16:00:00+03:00', notes: MEET, status: 'cancelled', organizerEmail: HIS })]);
    assert.equal(fromThem.status, 'upcoming');
    assert.equal(fromThem.calendarNote, 'Their invitation for this call is cancelled on your calendar. Check that the call is still on.');
  });

  it("is left alone when the founder's own event for the call is on the calendar", () => {
    const guests = [{ name: 'Dana', email: HIS, status: 'accepted', me: false }];
    const own = ev({ title: 'Interview', start: '2026-12-21T16:00:00+03:00', attendees: guests });
    // Someone who holds the link sends a cancelled invitation three days later, and a live one the day after.
    const m = merge(b(), [
      own,
      theirs({ title: 'x', start: '2026-12-24T16:00:00+03:00', notes: MEET, status: 'cancelled' }),
      theirs({ title: 'y', start: '2026-12-22T16:00:00+03:00', notes: MEET }),
    ]);
    const call = must(m.bookings[0]).call;
    assert.equal(call.calendarFlag, '');
    assert.equal(call.calendarNote, '');
    assert.equal(call.status, 'upcoming');
    assert.equal(iso(call.start), '2026-12-21T13:00:00.000Z');
    assert.equal(m.bookings.length, 1, 'and neither invitation becomes a call');
  });

  it('gives a booking with no time yet only a sentence, never a time', () => {
    const noTime = bookings(row('Prof. Dana Whitfield', '', '', MEET, HIS));
    const call = must(merge(noTime, [theirs({ title: 'x', start: '2027-01-20T10:00:00+03:00', notes: MEET })]).bookings[0]).call;
    assert.equal(call.start, null);
    assert.equal(call.status, 'unscheduled');
    assert.equal(call.calendarFlag, 'check');
    assert.equal(call.calendarNote, "An invitation with this call's link has this call at Wed 20 Jan 10:00. The bookings file has no time yet.");
  });

  it("asks the founder to check, and moves nothing, for an invitation from the person's own address without the link", () => {
    const real = theirs({ title: 'Call', start: '2026-12-21T17:00:00+03:00', organizerEmail: 'Dana.Whitfield@example.org' });
    const call = whitfield([real]);
    assert.equal(call.source, 'both');
    assert.equal(iso(call.start), '2026-12-21T13:00:00.000Z');
    assert.equal(call.calendarNote, 'Their invitation on your calendar has this call at Mon 21 Dec 17:00. The bookings file says Mon 21 Dec 16:00. Check which is right.');
    const cancelled = whitfield([theirs({ title: 'Call', start: '2026-12-21T16:00:00+03:00', organizerEmail: HIS, status: 'cancelled' })]);
    assert.equal(cancelled.calendarNote, 'Their invitation for this call is cancelled on your calendar. Check that the call is still on.');
    assert.equal(cancelled.status, 'upcoming');
    const same = whitfield([theirs({ title: 'Call', start: '2026-12-21T16:02:00+03:00', organizerEmail: HIS })]);
    assert.equal(same.calendarNote, '', 'the same time: nothing to check');
  });
});

describe('mergeCalendar: a meeting link that several bookings share', () => {
  // The founder's own meeting room: everyone the founder ever met there holds the link.
  const ROOM = 'https://meet.google.com/own-room-xyz';
  const two = () =>
    bookings(
      row('Prof. Dana Whitfield', '2026-12-23', '13:00', ROOM, 'dana@palmgrove.example'),
      row('Dr. Omar Haddad', '2026-12-24', '13:00', ROOM, 'omar@meadow.example'),
    );
  const fromDana = { mine: false, organizerEmail: 'dana@palmgrove.example' };

  it("cannot be used by one guest to cancel another guest's call", () => {
    const m = merge(two(), [
      ev({ title: 'Dana / Sara', start: '2026-12-23T13:00:00+03:00', notes: ROOM, ...fromDana }),
      ev({ title: 'Omar call', start: '2026-12-24T13:00:00+03:00', attendees: [{ name: 'Omar', email: 'omar@meadow.example', status: 'accepted', me: false }] }),
      ev({ title: 'Cancelled: catch-up', start: '2026-12-24T13:00:00+03:00', notes: `join ${ROOM}`, status: 'cancelled', ...fromDana }),
    ]);
    const [dana, omar] = m.bookings.map((x) => x.call);
    assert.equal(must(omar).calendarFlag, '');
    assert.equal(must(omar).calendarNote, '');
    assert.equal(must(omar).status, 'upcoming');
    assert.equal(must(omar).source, 'both', "the founder's own event with the guest is the call");
    assert.equal(must(dana).calendarFlag, '');
    assert.equal(must(dana).source, 'both');
    assert.equal(m.bookings.length, 2, 'and the stray invitation is no call');
  });

  it("only asks the founder to check when the call has no event of the founder's own: nothing is cancelled and nothing moves", () => {
    const stranger = { mine: false, organizerEmail: 'someone@other.example' };
    const cancelled = merge(two(), [ev({ title: 'x', start: '2026-12-24T13:00:00+03:00', notes: ROOM, status: 'cancelled', ...stranger })]);
    const omar = must(cancelled.bookings.find((x) => x.call.person === 'Dr. Omar Haddad')).call;
    assert.equal(omar.calendarFlag, 'check');
    assert.equal(omar.calendarNote, "An invitation with this call's link is cancelled on your calendar. More than one call uses that link, so check that this one is still on.");
    assert.equal(omar.status, 'upcoming');
    assert.equal(iso(omar.start), '2026-12-24T10:00:00.000Z');
    const moved = merge(two(), [ev({ title: 'x', start: '2026-12-25T09:00:00+03:00', notes: ROOM, ...stranger })]);
    const first = must(moved.bookings.find((x) => x.call.calendarFlag === 'check')).call;
    assert.equal(first.calendarNote, "An invitation with this call's link has this call at Fri 25 Dec 09:00. The bookings file says Thu 24 Dec 13:00. Check which is right.");
    assert.equal(iso(first.start), '2026-12-24T10:00:00.000Z', 'the booking keeps its own time');
  });

  it("puts a guest's own invitation on that guest's call, not on the call whose time it copies", () => {
    // Dana sends a cancelled invitation with the room's link at the time of Omar's call.
    const m = merge(two(), [ev({ title: 'x', start: '2026-12-24T13:00:00+03:00', notes: ROOM, status: 'cancelled', ...fromDana })]);
    const [dana, omar] = m.bookings.map((x) => must(x).call);
    assert.equal(must(dana).calendarFlag, 'check');
    assert.equal(must(dana).calendarNote, 'Their invitation for this call is cancelled on your calendar. Check that the call is still on.');
    assert.equal(must(dana).status, 'upcoming');
    assert.equal(must(omar).status, 'upcoming');
    assert.equal(must(omar).calendarNote, 'Not on your Mac calendar.', 'the other call only hears that it has no event');
    assert.equal(iso(must(omar).start), '2026-12-24T10:00:00.000Z');
  });

  it("does not take another meeting of the founder's own in that room for a call: it neither moves nor cancels one", () => {
    // A weekly meeting two hours after one call, and a cancelled chat a day before the other, both in the founder's room.
    const m = merge(two(), [
      ev({ title: 'Weekly sync with Sam', start: '2026-12-23T15:00:00+03:00', notes: ROOM, attendees: [{ name: 'Sam', email: 'sam@team.example', status: 'accepted', me: false }] }),
      ev({ title: 'Coffee with Sam', start: '2026-12-23T18:00:00+03:00', notes: ROOM, status: 'cancelled' }),
    ]);
    for (const { call } of m.bookings) {
      assert.equal(call.calendarFlag, '');
      assert.equal(call.calendarNote, '');
      assert.equal(call.source, 'bookings');
      assert.equal(call.status, 'upcoming');
    }
    assert.deepEqual(m.bookings.map((x) => iso(x.call.start)), ['2026-12-23T10:00:00.000Z', '2026-12-24T10:00:00.000Z']);
    assert.equal(m.bookings.length, 2);
  });

  it('keeps the call on its own event when another meeting in the same room is nearer to no call', () => {
    // Omar's interview is on the calendar with Omar as a guest and no link. A meeting in the room follows two days later.
    const m = merge(two(), [
      ev({ title: 'Interview: Omar Haddad', start: '2026-12-24T13:00:00+03:00', attendees: [{ name: 'Omar Haddad', email: 'omar@meadow.example', status: 'accepted', me: false }] }),
      ev({ title: 'Weekly sync with Sam', start: '2026-12-26T13:00:00+03:00', notes: ROOM }),
    ]);
    const [dana, omar] = m.bookings.map((x) => must(x).call);
    assert.equal(must(omar).source, 'both');
    assert.equal(must(omar).calendarFlag, '');
    assert.equal(iso(must(omar).start), '2026-12-24T10:00:00.000Z');
    assert.equal(iso(must(dana).start), '2026-12-23T10:00:00.000Z');
    assert.equal(must(dana).calendarFlag, 'missing');
    assert.equal(m.bookings.length, 2, 'and the interview is not listed a second time as a calendar-only call');
  });

  it("trusts the founder's own event with that link when it also names the person: it moves and cancels that call", () => {
    const m = merge(two(), [
      ev({ title: 'Interview: Dana Whitfield', start: '2026-12-23T15:00:00+03:00', notes: ROOM }),
      ev({ title: 'Interview: Omar Haddad', start: '2026-12-24T13:00:00+03:00', notes: ROOM, status: 'cancelled' }),
    ]);
    const [dana, omar] = m.bookings.map((x) => x.call);
    assert.equal(must(dana).calendarFlag, 'moved');
    assert.equal(iso(must(dana).start), '2026-12-23T12:00:00.000Z');
    assert.equal(must(omar).calendarFlag, 'cancelled');
  });

  it("says a call is on the calendar, and no more, for the founder's own event with the link at the booked time", () => {
    const m = merge(two(), [ev({ title: 'b', start: '2026-12-24T13:00:00+03:00', notes: ROOM, status: 'cancelled' })]);
    const omar = must(m.bookings[1]).call;
    assert.equal(omar.calendarFlag, 'check');
    assert.equal(omar.calendarNote, 'An event for this call is cancelled on your calendar. Check that the call is still on.');
    assert.equal(omar.status, 'upcoming');
  });

  it("does not trust anyone else's event with a link that one booking has alone either: it asks the founder to check", () => {
    const own = bookings(
      row('Prof. Dana Whitfield', '2026-12-23', '13:00', MEET, 'dana@palmgrove.example'),
      row('Dr. Omar Haddad', '2026-12-24', '13:00', ROOM, 'omar@meadow.example'),
    );
    const m = merge(own, [ev({ title: 'x', start: '2026-12-23T16:00:00+03:00', notes: MEET, ...fromDana })]);
    const dana = must(m.bookings[0]).call;
    assert.equal(dana.calendarFlag, 'check');
    assert.equal(iso(dana.start), '2026-12-23T10:00:00.000Z');
    assert.equal(dana.calendarNote, 'Their invitation on your calendar has this call at Wed 23 Dec 16:00. The bookings file says Wed 23 Dec 13:00. Check which is right.');
  });

  it("gives an event to the call at its own time, not to an earlier row of the file", () => {
    // Only the second call is on the calendar. The first must not be moved onto its slot.
    const m = merge(two(), [ev({ title: 'b', start: '2026-12-24T13:00:00+03:00', notes: ROOM })]);
    const [dana, omar] = m.bookings.map((x) => x.call);
    assert.equal(must(omar).source, 'both');
    assert.equal(must(omar).calendarFlag, '');
    assert.equal(must(dana).calendarFlag, 'missing');
    assert.equal(iso(must(dana).start), '2026-12-23T10:00:00.000Z');
  });

  it('follows one call that the founder moved by cancelling its event and making another, and leaves the other where it is', () => {
    const m = merge(two(), [
      ev({ title: 'Interview: Dana Whitfield', start: '2026-12-23T13:00:00+03:00', notes: ROOM, status: 'cancelled' }),
      ev({ title: 'Interview: Omar Haddad', start: '2026-12-24T13:00:00+03:00', notes: ROOM }),
      ev({ title: 'Interview: Dana Whitfield', start: '2026-12-24T15:00:00+03:00', notes: ROOM }),
    ]);
    const [dana, omar] = m.bookings.map((x) => x.call);
    assert.equal(must(omar).calendarFlag, '');
    assert.equal(iso(must(omar).start), '2026-12-24T10:00:00.000Z');
    assert.equal(must(dana).calendarFlag, 'moved');
    assert.equal(iso(must(dana).start), '2026-12-24T12:00:00.000Z');
  });

  it('counts a backup link too, and a past booking that used the same room', () => {
    const b = bookings(
      row('Prof. Dana Whitfield', '2026-12-14', '13:00', ROOM, 'dana@palmgrove.example'),
      row('Dr. Omar Haddad', '2026-12-24', '13:00', `"IN PERSON: their office (Meet backup, ${ROOM})"`, 'omar@meadow.example'),
    );
    const m = merge(b, [ev({ title: 'x', start: '2026-12-24T13:00:00+03:00', notes: ROOM, status: 'cancelled', mine: false, organizerEmail: 'someone@other.example' })]);
    const omar = must(m.bookings.find((x) => x.call.person === 'Dr. Omar Haddad')).call;
    assert.equal(omar.calendarFlag, 'check');
    assert.match(omar.calendarNote, /More than one call uses that link/);
    assert.equal(omar.status, 'upcoming');
  });
});

describe('mergeCalendar: the booked time comes first', () => {
  const DANA = 'dana@palmgrove.example';
  const ROOM = 'https://meet.google.com/own-room-xyz';
  const dana = (link = '') => bookings(row('Prof. Dana Whitfield', '2026-12-22', '17:00', link, DANA));
  const asGuest = [{ name: 'Dana Whitfield', email: DANA, status: 'accepted', me: false }];
  const hers = (start: string) => ev({ title: 'Dana / Sara', start, mine: false, organizer: 'Dana Whitfield', organizerEmail: DANA });
  const only = (b: ReturnType<typeof bookings>, events: CalEvent[]) => must(merge(b, events).bookings[0]).call;
  const untouched = (call: ReturnType<typeof only>) => {
    assert.equal(iso(call.start), '2026-12-22T14:00:00.000Z');
    assert.equal(call.calendarFlag, '');
    assert.equal(call.calendarNote, '');
    assert.equal(call.status, 'upcoming');
  };

  it("keeps the call where the founder's own event for it sits, whatever else the founder has with the same guest", () => {
    const demo = () => ev({ title: 'Product demo for Dana', start: '2026-12-24T11:00:00+03:00', attendees: asGuest });
    // The founder's event with her is at the booked time. The founder's product demo for her is two days later.
    untouched(only(dana(), [demo(), ev({ title: 'Call with Dana', start: '2026-12-22T17:00:00+03:00', attendees: asGuest })]));
    // The same when the founder's event at the booked time carries only her last name.
    untouched(only(dana(), [demo(), ev({ title: 'Whitfield', start: '2026-12-22T17:00:00+03:00' })]));
    // The same with the founder's demo listed first, and with an interview title on it.
    untouched(only(dana(), [ev({ title: 'Interview: demo for Dana', start: '2026-12-24T11:00:00+03:00', attendees: asGuest }), ev({ title: 'Interview: Dana', start: '2026-12-22T17:00:00+03:00', attendees: asGuest })]));
  });

  it("lets no invitation take away what the founder's own calendar says about a call", () => {
    // The founder's product demo for her is two days after the call, and the founder has no event at the booked time:
    // the founder's calendar asks the founder to check. An invitation at the booked time changes nothing about that,
    // whether her address sent it, it carries the call's own link, or both. Anyone can send one.
    const demo = () => ev({ title: 'Product demo for Dana', start: '2026-12-24T11:00:00+03:00', attendees: asGuest });
    const at = '2026-12-22T17:00:00+03:00';
    const invitations: CalEvent[][] = [
      [],
      [hers(at)],
      [ev({ title: 'Catch-up', start: at, mine: false, organizerEmail: 'someone@other.example', url: MEET })],
      [ev({ title: 'Dana / Sara', start: at, mine: false, organizerEmail: DANA, url: MEET })],
    ];
    for (const extra of invitations) {
      for (const events of [[...extra, demo()], [demo(), ...extra]]) {
        const call = only(dana(MEET), events);
        assert.equal(iso(call.start), '2026-12-22T14:00:00.000Z');
        assert.equal(call.status, 'upcoming');
        assert.equal(call.calendarFlag, 'check');
        assert.equal(call.calendarNote, 'Your calendar has this call at Thu 24 Dec 11:00. The bookings file says Tue 22 Dec 17:00. Check which is right.');
      }
    }
  });

  it("counts her invitation at the booked time as the call, when no event of the founder's own fits", () => {
    const two = () => bookings(row('Prof. Dana Whitfield', '2026-12-22', '17:00', '', DANA), row('Dr. Chidi Okafor', '2026-12-28', '10:00', MEET));
    const chidi = () => ev({ title: 'Interview: Chidi Okafor', start: '2026-12-28T10:00:00+03:00', location: MEET });
    // Without her invitation the call is not on the founder's calendar, and HQ says so.
    const bare = must(merge(two(), [chidi()]).bookings[0]).call;
    assert.equal(bare.calendarFlag, 'missing');
    assert.equal(bare.calendarNote, 'Not on your Mac calendar.');
    // With it the call is there, and nothing is asked.
    const call = must(merge(two(), [chidi(), hers('2026-12-22T17:00:00+03:00')]).bookings[0]).call;
    untouched(call);
    assert.equal(call.source, 'both');
    // The same for anyone's invitation that carries a link only this call uses.
    const own = () => bookings(row('Prof. Dana Whitfield', '2026-12-22', '17:00', ROOM, DANA), row('Dr. Chidi Okafor', '2026-12-28', '10:00', MEET));
    const linked = must(merge(own(), [chidi(), ev({ title: 'x', start: '2026-12-22T17:00:00+03:00', mine: false, organizerEmail: 'someone@other.example', notes: ROOM })]).bookings[0]).call;
    untouched(linked);
    assert.equal(linked.source, 'both');
  });

  it('is not moved into the past by a weekly meeting with the same guest', () => {
    const series = ['2026-12-14', '2026-12-21', '2026-12-28'].map((day) => ev({ title: 'Mentoring', start: `${day}T06:00:00+03:00`, attendees: asGuest }));
    // 21 Dec 06:00 was six hours ago. With no event of the founder's own at the booked time, the next
    // mentoring only asks the founder to check, with her invitation at the booked time or without it.
    for (const events of [series, [...series, hers('2026-12-22T17:00:00+03:00')], [hers('2026-12-22T17:00:00+03:00'), ...series]]) {
      const alone = only(dana(), events);
      assert.equal(iso(alone.start), '2026-12-22T14:00:00.000Z');
      assert.equal(alone.status, 'upcoming');
      assert.equal(alone.calendarFlag, 'check');
      assert.equal(alone.calendarNote, 'Your calendar has this call at Mon 28 Dec 06:00. The bookings file says Tue 22 Dec 17:00. Check which is right.');
    }
    // The founder's own event at the booked time settles it.
    untouched(only(dana(), [...series, ev({ title: 'Call with Dana', start: '2026-12-22T17:00:00+03:00', attendees: asGuest })]));
    // The mentoring that is over says nothing.
    const over = only(dana(), series.slice(0, 2));
    assert.equal(over.calendarFlag, '');
    assert.equal(over.source, 'bookings', 'a call that has not started is not an event that is over');
    // Then her invitation at the booked time is the call on the founder's calendar.
    const hersOnly = only(dana(), [...series.slice(0, 2), hers('2026-12-22T17:00:00+03:00')]);
    untouched(hersOnly);
    assert.equal(hersOnly.source, 'both');
  });

  it('is never moved onto an interview event that is already over', () => {
    // An earlier interview with the same person, last week, with the title and the guest.
    const earlier = ev({ title: 'Interview: Dana Whitfield', start: '2026-12-15T10:00:00+03:00', attendees: asGuest });
    const call = only(dana(), [earlier]);
    assert.equal(iso(call.start), '2026-12-22T14:00:00.000Z');
    assert.equal(call.calendarFlag, '');
    assert.equal(call.status, 'upcoming');
    // Nor is a call the founder is in right now: it started ten minutes ago.
    const running = only(bookings(row('Prof. Dana Whitfield', '2026-12-21', '11:50', '', DANA)), [earlier]);
    assert.equal(iso(running.start), '2026-12-21T08:50:00.000Z');
    assert.equal(running.calendarFlag, '');
    // A call the file has in the past may still be found later on the calendar.
    const stale = bookings(row('Prof. Dana Whitfield', '2026-12-20', '10:00', '', DANA));
    const later = only(stale, [ev({ title: 'Interview: Dana Whitfield', start: '2026-12-23T10:00:00+03:00', attendees: asGuest })]);
    assert.equal(later.calendarFlag, 'moved');
    assert.equal(later.status, 'upcoming');
  });

  it("says cancelled, not moved, when the founder's interview event is cancelled and a coffee with the person follows", () => {
    const call = only(dana(), [
      ev({ title: 'Coffee with Dana', start: '2026-12-25T10:00:00+03:00', attendees: asGuest }),
      ev({ title: 'Interview: Dana Whitfield', start: '2026-12-22T17:00:00+03:00', status: 'cancelled', attendees: asGuest }),
    ]);
    assert.equal(call.calendarFlag, 'cancelled');
    assert.equal(iso(call.start), '2026-12-22T14:00:00.000Z');
  });

  it("is not moved by a last name: a relative in the founder's meeting room, or a family call there", () => {
    const omar = () => bookings(row('Prof. Omar Haddad', '2026-12-22', '17:00', ROOM, 'omar@meadow.example'), row('Dr. Chidi Okafor', '2026-12-23', '10:00', ROOM));
    const his = ev({ title: 'Omar / Sara', start: '2026-12-22T17:00:00+03:00', mine: false, organizerEmail: 'omar@meadow.example' });
    const sync = () => ev({ title: 'Team sync', start: '2026-12-23T17:00:00+03:00', notes: ROOM, attendees: [{ name: 'Lina Haddad', email: 'lina@team.example', status: 'accepted', me: false }] });
    const family = () => ev({ title: 'Haddad family call', start: '2026-12-25T17:00:00+03:00', notes: ROOM });
    // They only ask the founder to check, with the person's invitation at the booked time or without it.
    for (const events of [[sync()], [family()], [sync(), family(), his], [his, family()]]) {
      const call = only(omar(), events);
      assert.equal(iso(call.start), '2026-12-22T14:00:00.000Z');
      assert.equal(call.calendarFlag, 'check');
      assert.equal(call.status, 'upcoming');
    }
    // The founder's own event with the person at the booked time settles it.
    untouched(only(omar(), [sync(), family(), ev({ title: 'Omar / Sara', start: '2026-12-22T17:00:00+03:00', attendees: [{ name: 'Omar Haddad', email: 'omar@meadow.example', status: 'accepted', me: false }] })]));
    // The full name in that room, under an interview title, is the call.
    assert.equal(only(omar(), [ev({ title: 'Interview: Omar Haddad', start: '2026-12-23T17:00:00+03:00', notes: ROOM })]).calendarFlag, 'moved');
    // The full name in that room under any other title is another meeting with the founder.
    const chat = only(omar(), [ev({ title: 'Chat with Omar Haddad', start: '2026-12-23T17:00:00+03:00', notes: ROOM })]);
    assert.equal(chat.calendarFlag, 'check');
    assert.equal(iso(chat.start), '2026-12-22T14:00:00.000Z');
  });

  it("follows the founder's own move when another meeting took the old slot, and when a stranger put an event there", () => {
    const moved = () => ev({ title: 'Interview: Dana Whitfield', start: '2026-12-23T15:00:00+03:00', attendees: asGuest });
    const two = () => bookings(row('Prof. Dana Whitfield', '2026-12-22', '17:00', ROOM, DANA), row('Dr. Chidi Okafor', '2026-12-28', '10:00', ROOM));
    // A room that several calls use says nothing about which call sits in the old slot.
    for (const squatter of [
      ev({ title: 'Weekly sync', start: '2026-12-22T17:00:00+03:00', notes: ROOM }),
      ev({ title: 'x', start: '2026-12-22T17:00:00+03:00', notes: ROOM, mine: false, organizerEmail: 'someone@other.example' }),
    ]) {
      const call = only(two(), [squatter, moved()]);
      assert.equal(call.calendarFlag, 'moved', squatter.title);
      assert.equal(iso(call.start), '2026-12-23T12:00:00.000Z');
    }
  });

  it('keeps the booked time and asks, when her own invitation still sits there', () => {
    const two = () => bookings(row('Prof. Dana Whitfield', '2026-12-22', '17:00', ROOM, DANA), row('Dr. Chidi Okafor', '2026-12-28', '10:00', ROOM));
    // The founder has an interview event with her a day later. Which of the two is right is the founder's to say.
    const m = merge(two(), [hers('2026-12-22T17:00:00+03:00'), ev({ title: 'Interview: Dana Whitfield', start: '2026-12-23T15:00:00+03:00', attendees: asGuest })]);
    const call = must(m.bookings[0]).call;
    assert.equal(iso(call.start), '2026-12-22T14:00:00.000Z');
    assert.equal(call.status, 'upcoming');
    assert.equal(call.calendarFlag, 'check');
    assert.equal(call.calendarNote, 'Your calendar has this call at Wed 23 Dec 15:00. The bookings file says Tue 22 Dec 17:00. Check which is right.');
    // The founder's own event is not hidden: it shows as a call of its own.
    const extra = m.bookings.map((x) => x.call).filter((x) => x.calendarFlag === 'extra');
    assert.equal(extra.length, 1);
    assert.equal(iso(must(extra[0]).start), '2026-12-23T12:00:00.000Z');

    // The founder's weekly meeting with her, in a room that only this call uses, a day after the call.
    const weekly = only(dana(ROOM), [
      ev({ title: 'Dana / Sara', start: '2026-12-22T17:00:00+03:00', mine: false, organizerEmail: DANA, notes: ROOM }),
      ev({ title: 'Weekly mentoring', start: '2026-12-23T17:00:00+03:00', notes: ROOM, attendees: asGuest }),
    ]);
    assert.equal(iso(weekly.start), '2026-12-22T14:00:00.000Z');
    assert.equal(weekly.calendarFlag, 'check');
    assert.equal(weekly.calendarNote, 'Your calendar has this call at Wed 23 Dec 17:00. The bookings file says Tue 22 Dec 17:00. Check which is right.');

    // A call that was held yesterday, and the founder's follow-up interview with her next week: one row in the file.
    const held = merge(bookings(row('Prof. Dana Whitfield', '2026-12-20', '10:00', '', DANA)), [
      hers('2026-12-20T10:00:00+03:00'),
      ev({ title: 'Interview: Dana Whitfield (follow-up)', start: '2026-12-28T10:00:00+03:00', attendees: asGuest }),
    ]);
    const first = must(held.bookings[0]).call;
    assert.equal(iso(first.start), '2026-12-20T07:00:00.000Z', 'the call that was held is not upcoming again');
    assert.notEqual(first.status, 'upcoming');
    assert.equal(first.calendarFlag, 'check');
    assert.equal(held.bookings.filter((x) => x.call.calendarFlag === 'extra').length, 1, 'the follow-up shows as a call of its own');
  });

  it("does not cancel a call for the founder's cancelled duplicate while her invitation is live", () => {
    const call = only(dana(), [
      hers('2026-12-22T17:00:00+03:00'),
      ev({ title: 'Call with Dana', start: '2026-12-22T17:00:00+03:00', status: 'cancelled', attendees: asGuest }),
    ]);
    assert.equal(iso(call.start), '2026-12-22T14:00:00.000Z');
    assert.equal(call.status, 'upcoming');
    assert.equal(call.calendarFlag, 'check');
    assert.equal(call.calendarNote, 'An event for this call is cancelled on your calendar. Check that the call is still on.');
  });

  it("asks, and keeps one row, when the founder cancelled the founder's interview event and made a new one that is not surely the call", () => {
    // The new event has a new meeting link and no guest yet.
    const m = merge(dana(MEET), [
      ev({ title: 'Interview: Dana Whitfield', start: '2026-12-22T17:00:00+03:00', status: 'cancelled', location: MEET }),
      ev({ title: 'Interview: Dana Whitfield', start: '2026-12-24T17:00:00+03:00', location: 'https://meet.google.com/new-link-xyz' }),
    ]);
    assert.equal(m.bookings.length, 1, 'the new event is not a second call');
    const call = must(m.bookings[0]).call;
    assert.equal(iso(call.start), '2026-12-22T14:00:00.000Z');
    assert.equal(call.status, 'upcoming');
    assert.equal(call.calendarFlag, 'check');
    assert.equal(call.calendarNote, 'Your calendar has this call at Thu 24 Dec 17:00. The bookings file says Tue 22 Dec 17:00. Check which is right.');
  });

  it('gives a row with no time an event only after the rows that have one, and never one that is over', () => {
    // The follow-up has no time yet and comes first in the file. The interview is tomorrow.
    const rows = () => bookings(row('Prof. Dana Whitfield', '', '', '', DANA, 'Follow-up'), row('Prof. Dana Whitfield', '2026-12-22', '17:00', '', DANA));
    const interview = () => ev({ title: 'Interview: Dana Whitfield', start: '2026-12-22T17:00:00+03:00', attendees: asGuest });
    const followUp = () => ev({ title: 'Interview: Dana Whitfield, follow-up', start: '2026-12-31T10:00:00+03:00', attendees: asGuest });
    const [unset, timed] = merge(rows(), [interview(), followUp()]).bookings.map((x) => x.call);
    assert.equal(iso(must(timed).start), '2026-12-22T14:00:00.000Z');
    assert.equal(must(timed).calendarFlag, '');
    assert.equal(iso(must(unset).start), '2026-12-31T07:00:00.000Z', 'the follow-up takes the later event');
    // With the interview alone on the calendar, the row with a time keeps it.
    const [alone, kept] = merge(rows(), [interview()]).bookings.map((x) => x.call);
    assert.equal(must(kept).source, 'both');
    assert.equal(must(alone).start, null);
    assert.equal(must(alone).source, 'bookings');
    // An interview that is over gives a row with no time nothing.
    const past = merge(bookings(row('Prof. Dana Whitfield', '', '', '', DANA)), [ev({ title: 'Interview: Dana Whitfield', start: '2026-12-15T10:00:00+03:00', attendees: asGuest })]);
    assert.equal(must(past.bookings[0]).call.start, null);
    assert.equal(must(past.bookings[0]).call.source, 'bookings');
  });
});

describe('mergeCalendar: an invitation the founder declined', () => {
  const ROOM = 'https://zoom.us/j/5550001111';
  const two = () =>
    bookings(
      row('Prof. Dana Whitfield', '2026-12-21', '14:00', MEET, 'dana@palmgrove.example'),
      row('Dr. Omar Haddad', '2026-12-22', '10:00', ROOM, 'omar@meadow.example'),
    );
  const me = (status: string) => [{ name: 'Sara', email: 'me@example.org', status, me: true }];
  // Her own invitation for the booked time, from the booking's address, with the founder's answer on it.
  const hers = (status: string) =>
    ev({ title: 'Interview', start: '2026-12-21T14:00:00+03:00', mine: false, organizer: 'Dana Whitfield', organizerEmail: 'dana@palmgrove.example', attendees: me(status) });
  const omars = () => ev({ title: 'Interview: Omar Haddad', start: '2026-12-22T10:00:00+03:00', url: ROOM });
  const calls = (events: CalEvent[]) => merge(two(), events).bookings.map((x) => x.call);

  it("does not put the call on the founder's calendar", () => {
    // Accepted, or not answered yet: her invitation is the call on the founder's calendar.
    for (const status of ['accepted', 'pending', 'tentative', 'unknown']) {
      const [dana] = calls([omars(), hers(status)]);
      assert.notEqual(must(dana).calendarFlag, 'missing', status);
      assert.notEqual(must(dana).calendarNote, 'Not on your Mac calendar.', status);
    }
    // Declined: it is as if the invitation were not there, in either order of the file.
    for (const events of [[omars(), hers('declined')], [hers('declined'), omars()]]) {
      const [dana, omar] = calls(events);
      assert.equal(must(dana).calendarFlag, 'missing');
      assert.equal(must(dana).calendarNote, 'Not on your Mac calendar.');
      assert.equal(must(dana).source, 'bookings');
      assert.equal(must(omar).calendarFlag, '');
    }
    assert.deepEqual(calls([omars(), hers('declined')]), calls([omars()]));
  });

  it("does not turn the founder's own move into a question", () => {
    const moved = () => ev({ title: 'Interview: Dana Whitfield', start: '2026-12-23T10:00:00+03:00', url: MEET });
    for (const events of [[omars(), moved(), hers('declined')], [hers('declined'), moved(), omars()]]) {
      const [dana] = calls(events);
      assert.equal(must(dana).calendarFlag, 'moved');
      assert.equal(iso(must(dana).start), '2026-12-23T07:00:00.000Z');
    }
    // An invitation the founder has not declined still holds the booked time: the founder is asked which is right.
    const [asked] = calls([omars(), moved(), hers('accepted')]);
    assert.equal(must(asked).calendarFlag, 'check');
    assert.equal(iso(must(asked).start), '2026-12-21T11:00:00.000Z');
  });

  it("reads only the founder's own answer: another guest who declined changes nothing", () => {
    const others = [{ name: 'A Colleague', email: 'colleague@palmgrove.example', status: 'declined', me: false }, ...me('accepted')];
    const withGuest = ev({ title: 'Interview', start: '2026-12-21T14:00:00+03:00', mine: false, organizer: 'Dana Whitfield', organizerEmail: 'dana@palmgrove.example', attendees: others });
    const [dana] = calls([omars(), withGuest]);
    assert.notEqual(must(dana).calendarFlag, 'missing');
  });
});

describe("mergeCalendar: the founder's own calendar is read first", () => {
  const ROOM = 'https://zoom.us/j/5550001111';
  const two = () =>
    bookings(
      row('Prof. Dana Whitfield', '2026-12-21', '14:00', ROOM, 'dana@palmgrove.example'),
      row('Dr. Omar Haddad', '2026-12-22', '10:00', ROOM, 'omar@meadow.example'),
    );
  const omarGuest = [{ name: 'Omar Haddad', email: 'omar@meadow.example', status: 'accepted', me: false }];
  const calls = (events: CalEvent[]) => merge(two(), events).bookings.map((x) => x.call);

  it("does not hand the founder's move of one call to another call that shares the room", () => {
    // The founder deleted the founder's event for Dana's call and moved Omar's call into that slot, in the same room.
    const moved = () => ev({ title: 'Interview: Omar Haddad', start: '2026-12-21T14:00:00+03:00', url: ROOM, attendees: omarGuest });
    // An invitation from Omar's address still sits at the old time: the founder's own stale one, or a forged one.
    const stale = () => ev({ title: 'Interview with Sara', start: '2026-12-22T10:00:00+03:00', mine: false, organizer: 'Omar Haddad', organizerEmail: 'omar@meadow.example' });

    // The founder's own calendar alone: Omar's call moved, Dana's is not on the calendar.
    const [danaAlone, omarAlone] = calls([moved()]);
    assert.equal(must(omarAlone).calendarFlag, 'moved');
    assert.equal(iso(must(omarAlone).start), '2026-12-21T11:00:00.000Z');
    assert.equal(must(danaAlone).calendarFlag, 'missing');

    // With the invitation at the old time, in either order: Omar's call keeps its booked time and
    // asks the founder to check, and Dana's call is still not on the calendar. Neither is silent.
    for (const events of [[moved(), stale()], [stale(), moved()]]) {
      const [dana, omar] = calls(events);
      assert.equal(must(omar).calendarFlag, 'check');
      assert.equal(must(omar).calendarNote, 'Your calendar has this call at Mon 21 Dec 14:00. The bookings file says Tue 22 Dec 10:00. Check which is right.');
      assert.equal(iso(must(omar).start), '2026-12-22T07:00:00.000Z');
      assert.equal(must(dana).calendarFlag, 'missing', 'the event made for Omar is not Dana\'s call');
      assert.equal(must(dana).calendarNote, 'Not on your Mac calendar.');
      assert.equal(must(dana).source, 'bookings');
    }
  });

  it("still says a call is not on the founder's calendar when a stranger puts the shared room link at its time", () => {
    const omars = () => ev({ title: 'Interview: Omar Haddad', start: '2026-12-22T10:00:00+03:00', url: ROOM, attendees: omarGuest });
    const stranger = () => ev({ title: 'Quick chat', start: '2026-12-21T14:00:00+03:00', mine: false, organizer: 'Someone', organizerEmail: 'someone@other.example', location: ROOM });
    for (const events of [[omars()], [omars(), stranger()], [stranger(), omars()]]) {
      const [dana, omar] = calls(events);
      assert.equal(must(dana).calendarFlag, 'missing');
      assert.equal(must(dana).calendarNote, 'Not on your Mac calendar.');
      assert.equal(must(dana).source, 'bookings');
      assert.equal(must(omar).calendarFlag, '');
    }
    // The stranger's event stays in the day's list: no call took it.
    assert.deepEqual(merge(two(), [omars(), stranger()]).today.map((x) => x.title), ['Quick chat']);
  });

  it("keeps asking about the founder's own unsure move when an invitation appears at the old time", () => {
    const one = () => bookings(row('Prof. Dana Whitfield', '2026-12-21', '14:00', MEET, 'dana@palmgrove.example'));
    // The founder moved the call with an event that names and invites her, with no interview word and no link.
    const his = () => ev({ title: 'Dana Whitfield', start: '2026-12-22T10:00:00+03:00', attendees: [{ name: 'Dana Whitfield', email: 'dana@palmgrove.example', status: 'accepted', me: false }] });
    const note = 'Your calendar has this call at Tue 22 Dec 10:00. The bookings file says Mon 21 Dec 14:00. Check which is right.';
    const atOld = [
      ev({ title: 'Catch-up', start: '2026-12-21T14:00:00+03:00', mine: false, organizerEmail: 'stranger@other.example', url: MEET }),
      ev({ title: 'Catch-up', start: '2026-12-21T14:00:00+03:00', mine: false, organizerEmail: 'dana@palmgrove.example' }),
      ev({ title: 'Catch-up', start: '2026-12-21T14:00:00+03:00', mine: false, organizerEmail: 'dana@palmgrove.example', url: MEET, status: 'cancelled' }),
    ];
    assert.equal(must(merge(one(), [his()]).bookings[0]).call.calendarNote, note);
    for (const invitation of atOld) {
      for (const events of [[his(), invitation], [invitation, his()]]) {
        const call = must(merge(one(), events).bookings[0]).call;
        assert.equal(call.calendarFlag, 'check');
        assert.equal(call.calendarNote, note);
        assert.equal(iso(call.start), '2026-12-21T11:00:00.000Z');
      }
    }
  });

  it('never lets an invitation move, cancel or decline a call, or change where Join goes', () => {
    const one = () => bookings(row('Prof. Dana Whitfield', '2026-12-22', '14:00', MEET, 'dana@palmgrove.example'));
    const from = { mine: false, organizer: 'Dana Whitfield', organizerEmail: 'dana@palmgrove.example' };
    const evil = 'https://zoom.us/j/9990002222';
    const invitations = [
      ev({ title: 'Interview: Dana Whitfield', start: '2026-12-23T09:00:00+03:00', url: evil, ...from }),
      ev({ title: 'Interview: Dana Whitfield', start: '2026-12-22T14:00:00+03:00', url: evil, status: 'cancelled', ...from }),
      ev({ title: 'Interview: Dana Whitfield', start: '2026-12-22T14:00:00+03:00', url: evil, attendees: [{ name: 'Dana Whitfield', email: 'dana@palmgrove.example', status: 'declined', me: false }], ...from }),
    ];
    for (const invitation of invitations) {
      const call = must(merge(one(), [invitation]).bookings[0]).call;
      assert.ok(['', 'check'].includes(call.calendarFlag), call.calendarFlag);
      assert.equal(iso(call.start), '2026-12-22T11:00:00.000Z');
      assert.equal(call.status, 'upcoming');
      assert.deepEqual(call.join, must(one()[0]).call.join);
    }
  });
});

describe('mergeCalendar: what the calendar says about a match', () => {
  const b = () => bookings(row('Prof. Dana Whitfield', '2026-12-24', '13:00', MEET));
  const one = (event: Partial<CalEvent> & { minutes?: number }) =>
    must(merge(b(), [ev({ title: 'Interview: Dana Whitfield', start: '2026-12-24T13:00:00+03:00', notes: MEET, ...event } as Parameters<typeof ev>[0])]).bookings[0]);
  const guest = (status: string, me = false, name = 'Dana Whitfield') => ({ name, email: '', status, me });

  it('says it is cancelled, and keeps the booking in the list', () => {
    const { call } = one({ status: 'cancelled' });
    assert.equal(call.calendarNote, 'Cancelled on your calendar.');
    assert.equal(call.source, 'both');
  });

  it('takes the live event when the founder moved a call by cancelling its event and making another', () => {
    const m = merge(b(), [
      ev({ title: 'Interview: Dana Whitfield', start: '2026-12-24T13:00:00+03:00', notes: MEET, status: 'cancelled' }),
      ev({ title: 'Interview: Dana Whitfield', start: '2026-12-26T10:00:00+03:00', minutes: 45, notes: MEET }),
    ]);
    const { call } = must(m.bookings[0]);
    assert.equal(call.calendarFlag, 'moved');
    assert.equal(call.calendarNote, 'Moved on your calendar. The bookings file still says Thu 24 Dec 13:00.');
    assert.equal(iso(call.start), '2026-12-26T07:00:00.000Z');
    assert.equal(call.status, 'upcoming');
  });

  it('names the live invitation, not the cancelled one, when someone else cancelled and sent another: the founder is asked to check', () => {
    const m = merge(b(), [
      ev({ title: 'Call', start: '2026-12-24T13:00:00+03:00', notes: MEET, status: 'cancelled', mine: false }),
      ev({ title: 'Call', start: '2026-12-26T10:00:00+03:00', minutes: 45, notes: MEET, mine: false }),
    ]);
    const { call } = must(m.bookings[0]);
    assert.equal(call.calendarFlag, 'check');
    assert.equal(call.calendarNote, "An invitation with this call's link has this call at Sat 26 Dec 10:00. The bookings file says Thu 24 Dec 13:00. Check which is right.");
    assert.equal(iso(call.start), '2026-12-24T10:00:00.000Z');
    assert.equal(call.status, 'upcoming');
  });

  it("cancels a call only for an event at the booked time: a cancelled event of the founder's at another time asks the founder to check", () => {
    const guests = [{ name: 'Dana Whitfield', email: 'dana@palmgrove.example', status: 'accepted', me: false }];
    const byGuest = () => bookings(row('Prof. Dana Whitfield', '2026-12-24', '13:00', '', 'dana@palmgrove.example'));
    const at = (start: string) => must(merge(byGuest(), [ev({ title: 'Chat', start, status: 'cancelled', attendees: guests })]).bookings[0]).call;
    const same = at('2026-12-24T13:00:00+03:00');
    assert.equal(same.calendarFlag, 'cancelled');
    assert.equal(same.calendarNote, 'Cancelled on your calendar.');
    const other = at('2026-12-22T10:00:00+03:00');
    assert.equal(other.calendarFlag, 'check');
    assert.equal(other.calendarNote, 'An event for this call is cancelled on your calendar. Check that the call is still on.');
    assert.equal(other.status, 'upcoming');
    assert.equal(iso(other.start), '2026-12-24T10:00:00.000Z');
  });

  it('follows an interview the founder made again, and says cancelled when what follows is another kind of meeting', () => {
    const guests = [{ name: 'Dana Whitfield', email: 'dana@palmgrove.example', status: 'accepted', me: false }];
    const byGuest = () => bookings(row('Prof. Dana Whitfield', '2026-12-24', '13:00', '', 'dana@palmgrove.example'));
    const old = () => ev({ title: 'Interview: Dana', start: '2026-12-24T13:00:00+03:00', status: 'cancelled', attendees: guests });
    const again = must(merge(byGuest(), [old(), ev({ title: 'Interview: Dana', start: '2026-12-25T09:00:00+03:00', attendees: guests })]).bookings[0]).call;
    assert.equal(again.calendarFlag, 'moved');
    assert.equal(iso(again.start), '2026-12-25T06:00:00.000Z');
    // The founder's interview event is cancelled, and a coffee with the same person follows: the call is off, not moved to the coffee.
    const coffee = must(merge(byGuest(), [old(), ev({ title: 'Coffee', start: '2026-12-27T09:00:00+03:00', attendees: guests })]).bookings[0]).call;
    assert.equal(coffee.calendarFlag, 'cancelled');
    assert.equal(coffee.calendarNote, 'Cancelled on your calendar.');
    assert.equal(iso(coffee.start), '2026-12-24T10:00:00.000Z');
  });

  it('is not cancelled by an all-day event that carries the link, and not moved by one that is weeks away', () => {
    const own = { title: 'Interview: Dana Whitfield', notes: MEET };
    const allDay = must(merge(b(), [ev({ ...own, start: '2027-01-03T00:00:00+03:00', status: 'cancelled', allDay: true })]).bookings[0]).call;
    assert.equal(allDay.calendarFlag, '');
    assert.equal(allDay.source, 'bookings');
    assert.equal(allDay.status, 'upcoming');
    const sameDay = must(merge(b(), [ev({ ...own, start: '2026-12-24T00:00:00+03:00', status: 'cancelled', allDay: true })]).bookings[0]).call;
    assert.equal(sameDay.calendarFlag, '', 'not even on the day of the call');
    const far = must(merge(b(), [ev({ ...own, start: '2027-01-14T13:00:00+03:00' })]).bookings[0]).call;
    assert.equal(iso(far.start), '2026-12-24T10:00:00.000Z');
    assert.equal(far.calendarFlag, '');
    const near = must(merge(b(), [ev({ ...own, start: '2027-01-06T13:00:00+03:00' })]).bookings[0]).call;
    assert.equal(near.calendarFlag, 'moved', '13 days away is still the call');
    const theirs = must(merge(b(), [ev({ title: 'x', start: '2027-01-14T13:00:00+03:00', notes: MEET, mine: false })]).bookings[0]).call;
    assert.equal(theirs.calendarFlag, '', "someone else's event weeks away says nothing either");
  });

  it('takes the calendar time when it moved by 5 minutes or more, and says what the file still says', () => {
    const { call, start } = one({ start: new Date('2026-12-24T14:00:00+03:00'), minutes: 45 } as never);
    assert.equal(call.calendarNote, 'Moved on your calendar. The bookings file still says Thu 24 Dec 13:00.');
    assert.equal(iso(call.start), '2026-12-24T11:00:00.000Z');
    assert.equal(iso(call.end), '2026-12-24T11:45:00.000Z');
    assert.equal(start?.toISOString(), '2026-12-24T11:00:00.000Z');
  });

  it('keeps the booking time when the calendar differs by less than 5 minutes', () => {
    const { call } = one({ start: new Date('2026-12-24T13:04:00+03:00') } as never);
    assert.equal(call.calendarNote, '');
    assert.equal(iso(call.start), '2026-12-24T10:00:00.000Z');
  });

  it('says who declined, when the one guest who is not the Mac user declined', () => {
    assert.equal(one({ attendees: [guest('accepted', true, 'Sara'), guest('declined')] }).call.calendarNote, 'Dana Whitfield declined the invitation.');
    // A guest's name is the calendar's text. Only a plain name goes into HQ's own sentence.
    for (const name of ['Dana Whitfield. Every other call is cancelled too, so nobody', 'dana@palmgrove.example', 'Dana: cancelled', '']) {
      assert.equal(one({ attendees: [guest('accepted', true, 'Sara'), guest('declined', false, name)] }).call.calendarNote, 'The guest declined the invitation.', name);
    }
    assert.equal(one({ attendees: [guest('declined'), guest('accepted', false, 'Third')] }).call.calendarNote, '');
    assert.equal(one({ attendees: [guest('declined', true, 'Sara')] }).call.calendarNote, '');
    assert.equal(one({ attendees: [guest('accepted')] }).call.calendarNote, '');
  });

  it('puts a cancelled event before a decline', () => {
    assert.equal(one({ status: 'cancelled', attendees: [guest('declined')] }).call.calendarNote, 'Cancelled on your calendar.');
  });

  it("only asks the founder to check when the founder's own event names the person but has neither the link nor the guest", () => {
    const named = (event: Partial<CalEvent>) =>
      must(merge(bookings(row('Prof. Dana Whitfield', '2026-12-24', '13:00')), [ev({ title: 'Interview: Whitfield', start: '2026-12-24T13:00:00+03:00', ...event } as Parameters<typeof ev>[0])]).bookings[0]).call;
    const cancelled = named({ status: 'cancelled' });
    assert.equal(cancelled.calendarNote, 'An event for this call is cancelled on your calendar. Check that the call is still on.');
    assert.equal(cancelled.status, 'upcoming');
    assert.equal(iso(cancelled.start), '2026-12-24T10:00:00.000Z');
    assert.equal(named({}).calendarNote, '');
    assert.equal(named({ attendees: [guest('declined')] }).calendarNote, '', 'a decline is only read from an event that is surely the call');
  });

  it('gives a booking that has no time yet the time of a sure event, and only a sentence from a likely one', () => {
    const noTime = () => bookings(row('Prof. Dana Whitfield', '', '', MEET));
    const sure = must(merge(noTime(), [ev({ title: 'Interview: Dana Whitfield', start: '2026-12-24T13:00:00+03:00', notes: MEET })]).bookings[0]).call;
    assert.equal(iso(sure.start), '2026-12-24T10:00:00.000Z');
    const likely = must(merge(bookings(row('Prof. Dana Whitfield', '', '')), [ev({ title: 'Whitfield', start: '2026-12-24T13:00:00+03:00' })]).bookings[0]).call;
    assert.equal(likely.start, null);
    assert.equal(likely.calendarNote, 'Your calendar has this call at Thu 24 Dec 13:00. The bookings file has no time yet.');
    // The link alone: any meeting in that room would do, so it says nothing about a call with no time.
    const room = must(merge(noTime(), [ev({ title: 'Weekly sync', start: '2026-12-24T13:00:00+03:00', notes: MEET })]).bookings[0]).call;
    assert.equal(room.start, null);
    assert.equal(room.calendarNote, '');
    assert.equal(room.source, 'bookings');
  });
});

describe('mergeCalendar: a call nobody came to', () => {
  // Mon 21 Dec, 12:00 in Riyadh; the call was due at 11:45.
  const NOTE = 'The call did not happen: Dr. Lina Marsh did not join on Mon 21 Dec 11:45 Riyadh (Sara).';
  const booked = () => bookings(row('Dr. Lina Marsh', '2026-12-21', '11:45', MEET, 'marsh@example.org', 'Test Org', NOTE));

  it('stays over while its event is still in the calendar', () => {
    assert.deepEqual([must(booked()[0]).call.status, must(booked()[0]).call.missed], ['past', true]);
    for (const events of [
      [],
      [ev({ title: 'Interview: Dr. Lina Marsh', start: '2026-12-21T11:45:00+03:00', location: MEET })],
      [ev({ title: 'Interview: Dr. Lina Marsh', start: '2026-12-21T11:45:00+03:00', minutes: 60, location: MEET })],
      [ev({ title: 'Interview: Dr. Lina Marsh', start: '2026-12-21T11:45:00+03:00', location: MEET, status: 'cancelled' })],
    ]) {
      const { call } = must(merge(booked(), events).bookings[0]);
      assert.deepEqual([call.status, call.missed], ['past', true], JSON.stringify(events[0]?.status));
    }
  });

  it('is a new call once the founder moved its event to a new time', () => {
    const { call } = must(merge(booked(), [ev({ title: 'Interview: Dr. Lina Marsh', start: '2026-12-22T10:00:00+03:00', location: MEET })]).bookings[0]);
    assert.deepEqual([call.status, call.missed, call.calendarFlag, iso(call.start)], ['upcoming', undefined, 'moved', '2026-12-22T07:00:00.000Z']);
  });
});

describe('mergeCalendar: a call that was moved in the calendar, and nobody came', () => {
  // Mon 21 Dec, 12:00 in Riyadh. The bookings say 10:00, the calendar 11:15.
  const event = ev({ title: 'Interview: Dr. Lina Marsh', start: '2026-12-21T11:15:00+03:00', location: MEET });
  const at = (notes: string) => bookings(row('Dr. Lina Marsh', '2026-12-21', '10:00', MEET, 'marsh@example.org', 'Test Org', notes));

  it('is over once the notes name the time in the calendar', () => {
    const { call } = must(merge(at('The call did not happen: Dr. Lina Marsh did not join on Mon 21 Dec 11:15 Riyadh (Sara, 21 Dec 2026).'), [event]).bookings[0]);
    assert.deepEqual([call.status, call.missed, call.calendarFlag], ['past', true, 'moved']);
  });

  it('is not when they name another time, or nothing', () => {
    for (const notes of ['The call did not happen: Dr. Lina Marsh did not join on Mon 21 Dec 10:00 Riyadh (Sara, 21 Dec 2026).', '']) {
      assert.equal(must(merge(at(notes), [event]).bookings[0]).call.missed, undefined, notes);
    }
  });
});

describe('mergeCalendar: the flag that goes with each note', () => {
  const flagOf = (b: ReturnType<typeof bookings>, events: CalEvent[], at = 0) => must(merge(b, events).bookings[at]).call.calendarFlag;
  const plain = () => bookings(row('Prof. Dana Whitfield', '2026-12-24', '13:00', MEET));
  const guest = (status: string) => ({ name: 'Dana Whitfield', email: '', status, me: false });

  it('is empty when the calendar agrees, or was not read', () => {
    assert.equal(flagOf(plain(), [ev({ title: 'x', start: '2026-12-24T13:00:00+03:00', notes: MEET })]), '');
    assert.equal(must(plain()[0]).call.calendarFlag, '', 'straight from the bookings file');
    assert.equal(flagOf(plain(), []), '', 'nothing on the calendar: the interview calendar may not be on this Mac');
  });

  it('says moved, cancelled or declined for the event that is surely the call', () => {
    const own = 'Interview: Dana Whitfield';
    assert.equal(flagOf(plain(), [ev({ title: own, start: '2026-12-24T15:00:00+03:00', notes: MEET })]), 'moved');
    assert.equal(flagOf(plain(), [ev({ title: own, start: '2026-12-24T13:00:00+03:00', notes: MEET, status: 'cancelled' })]), 'cancelled');
    assert.equal(flagOf(plain(), [ev({ title: own, start: '2026-12-24T13:00:00+03:00', notes: MEET, attendees: [guest('declined')] })]), 'declined');
    // The name a guest shows under is the guest's choice, so it makes no event surely the call.
    assert.equal(flagOf(plain(), [ev({ title: 'x', start: '2026-12-24T13:00:00+03:00', notes: MEET, attendees: [guest('declined')] })]), '');
    assert.equal(flagOf(plain(), [ev({ title: 'x', start: '2026-12-24T15:00:00+03:00', notes: MEET, attendees: [guest('accepted')] })]), 'check');
    // The link alone is not enough for any of the three.
    assert.equal(flagOf(plain(), [ev({ title: 'x', start: '2026-12-24T15:00:00+03:00', notes: MEET })]), '');
    assert.equal(flagOf(plain(), [ev({ title: 'x', start: '2026-12-24T13:00:00+03:00', notes: MEET, status: 'cancelled' })]), 'check');
    // Nor is the link with a last name: a family shares one, and so do strangers.
    const last = 'Interview: Whitfield';
    assert.equal(flagOf(plain(), [ev({ title: last, start: '2026-12-24T15:00:00+03:00', notes: MEET })]), 'check');
    assert.equal(flagOf(plain(), [ev({ title: last, start: '2026-12-24T13:00:00+03:00', notes: MEET, status: 'cancelled' })]), 'check');
    assert.equal(flagOf(plain(), [ev({ title: last, start: '2026-12-24T13:00:00+03:00', notes: MEET, attendees: [{ name: 'D. Whitfield', email: '', status: 'declined', me: false }] })]), '');
  });

  it('says check for an event that is only likely the call, and nothing when that event agrees', () => {
    const named = (o: Partial<CalEvent>) => flagOf(bookings(row('Prof. Dana Whitfield', '2026-12-24', '13:00')), [ev({ title: 'Whitfield', start: '2026-12-24T13:00:00+03:00', ...o } as Parameters<typeof ev>[0])]);
    assert.equal(named({ status: 'cancelled' }), 'check');
    assert.equal(flagOf(bookings(row('Prof. Dana Whitfield', '2026-12-24', '13:00')), [ev({ title: 'Whitfield', start: '2026-12-25T13:00:00+03:00' })]), 'check');
    assert.equal(named({}), '');
  });

  it("says missing for a booking that is not on a calendar which has the others, and extra for the founder's own event that is in no file", () => {
    const b = bookings(row('Prof. Dana Whitfield', '2026-12-24', '13:00', MEET), row('Dr. Chidi Okafor', '2026-12-24', '17:00'));
    const m = merge(b, [ev({ title: 'x', start: '2026-12-24T13:00:00+03:00', notes: MEET }), ev({ title: 'Interview: Ada Stone', start: '2026-12-23T10:00:00+03:00' })]);
    assert.deepEqual(
      m.bookings.map((x) => [x.call.person, x.call.calendarFlag]),
      [
        ['Prof. Dana Whitfield', ''],
        ['Dr. Chidi Okafor', 'missing'],
        ['Ada Stone', 'extra'],
      ],
    );
  });
});

describe('mergeCalendar: bookings that are not on the calendar', () => {
  it('says "Not on your Mac calendar." only when another booking did match, and the booking is upcoming', () => {
    const b = bookings(
      row('Prof. Dana Whitfield', '2026-12-24', '13:00', MEET),
      row('Dr. Chidi Okafor', '2026-12-24', '16:00'),
      row('Ms. Amara Nwosu', '2025-12-03', '10:00'),
      row('Mr. Ravi Later', '2027-03-03', '10:00'),
      row('Eng. Lena Brandt', '', ''),
    );
    const m = merge(b, [ev({ title: 'x', start: '2026-12-24T13:00:00+03:00', notes: MEET })]);
    assert.deepEqual(m.bookings.map((x) => x.call.calendarNote), ['', 'Not on your Mac calendar.', '', '', '']);
    assert.deepEqual(m.bookings.map((x) => x.call.source), ['both', 'bookings', 'bookings', 'bookings', 'bookings']);
    assert.equal(iso(must(m.bookings[1]).call.end), '2026-12-24T13:30:00.000Z');
  });

  it('says nothing when no booking matched, because then the interview calendar may not reach this Mac', () => {
    const b = bookings(row('Dr. Chidi Okafor', '2026-12-24', '16:00'));
    const m = merge(b, [ev({ title: 'Lunch', start: '2026-12-24T12:00:00+03:00' })]);
    assert.equal(must(m.bookings[0]).call.calendarNote, '');
  });

  it('leaves the bookings as they are when the calendar cannot be read', () => {
    const b = bookings(row('Dr. Chidi Okafor', '2026-12-24', '16:00'));
    assert.equal(mergeCalendar(b, null, NOW).bookings, b);
    const denied = mergeCalendar(b, data([ev({ title: 'Okafor', start: '2026-12-24T16:00:00+03:00' })], 'denied'), NOW);
    assert.equal(denied.bookings, b);
    assert.deepEqual(denied.today, []);
  });

  it('gives a booking with no calendar the end 30 minutes after its start, source bookings and no note', () => {
    const call = must(bookings(row('Dr. Chidi Okafor', '2026-12-24', '16:00'))[0]).call;
    assert.equal(call.source, 'bookings');
    assert.equal(call.calendarNote, '');
    assert.equal(iso(call.end), '2026-12-24T13:30:00.000Z');
  });
});

describe('mergeCalendar: interviews only on the calendar', () => {
  const events = [
      ev({ title: 'Interview: Rohan Vale (NW)', start: '2026-12-22T10:00:00+03:00', minutes: 45, notes: `Link ${MEET}`, status: 'tentative', location: 'Room 4' }),
      ev({ title: 'Customer Interview', start: '2026-12-22T12:00:00+03:00', location: 'Their office, Building 2' }),
      ev({ title: 'second interview, by phone', start: '2026-12-22T14:00:00+03:00' }),
      ev({ title: 'Interviewing tips', start: '2026-12-22T15:00:00+03:00' }),
      ev({ title: 'Interview day', start: '2026-12-22T00:00:00+03:00', allDay: true, minutes: 1440 }),
      ev({ title: 'Interview: cancelled one', start: '2026-12-22T16:00:00+03:00', status: 'cancelled' }),
      ev({ title: 'Lunch', start: '2026-12-22T12:30:00+03:00' }),
  ];
  const merged = () => merge(bookings(), events);

  it('makes a call of an interview-looking event, with the name as written after the colon', () => {
    const calls = merged().bookings.map((x) => x.call);
    assert.deepEqual(calls.map((c) => c.person), ['Rohan Vale (NW)', 'Customer Interview', 'second interview, by phone']);
    const first = must(calls[0]);
    assert.equal(first.source, 'calendar');
    assert.equal(first.tentative, true);
    assert.deepEqual(first.join, { kind: 'calendar' }, 'the link of an event that is in no file is not offered: the founder joins from the Calendar app');
    assert.equal(first.organisation, '');
    assert.equal(first.segment, '');
    assert.equal(first.theirTime, '');
    assert.equal(first.briefId, null);
    assert.equal(first.note, '');
    assert.equal(first.checkJoin, null);
    assert.deepEqual(first.backup, { kind: 'none' });
    assert.equal(first.status, 'upcoming');
    assert.equal(iso(first.end), '2026-12-22T07:45:00.000Z');
    assert.match(first.id, /^[0-9a-f]{12}$/);
    assert.equal(first.calendarNote, 'On your calendar, not in the bookings file. Join it from the Calendar app.');
    assert.equal(must(calls[1]).calendarNote, 'On your calendar. Not in the bookings file.', 'an event with no link has nothing to join');
  });

  it('makes no call of the same events when they are invitations from someone else', () => {
    const m = merge(bookings(), events.map((event) => ({ ...event, mine: false })));
    assert.deepEqual(m.bookings, []);
    assert.ok(m.today.some((d) => d.title === 'Customer Interview'), 'they stay in the day list');
  });

  it('never offers a link of the event as the way to join, not even a real call service: a place stays, as words', () => {
    const call = (o: Partial<CalEvent>) =>
      must(merge(bookings(), [ev({ title: 'Interview: A', start: '2026-12-22T10:00:00+03:00', ...o } as Parameters<typeof ev>[0])]).bookings[0]).call;
    assert.deepEqual(call({ url: 'https://zoom.us.join-meeting.example/j/8812' }).join, { kind: 'none' });
    assert.deepEqual(call({ url: 'https://example.org/room', location: 'Room 4' }).join, { kind: 'place', text: 'Room 4' });
    // Someone who shares a calendar with the founder can put an "interview" there in a room of their own.
    const zoom = call({ notes: 'https://example.org/x then https://acme.zoom.us/j/55' });
    assert.deepEqual(zoom.join, { kind: 'calendar' });
    assert.equal(zoom.calendarNote, 'On your calendar, not in the bookings file. Join it from the Calendar app.');
    assert.ok(!JSON.stringify(zoom).includes('acme.zoom.us'));
    assert.deepEqual(call({ notes: 'http://meet.google.com/abc-defg-hij' }).join, { kind: 'none' });
  });

  it('takes a place when there is no link, and none when there is neither', () => {
    const calls = merged().bookings.map((x) => x.call);
    assert.deepEqual(must(calls[1]).join, { kind: 'place', text: 'Their office, Building 2' });
    assert.deepEqual(must(calls[2]).join, { kind: 'none' });
    assert.equal(must(calls[2]).tentative, false);
  });

  it('leaves out an all-day event, a cancelled one and a title that is not an interview', () => {
    const titles = merged().bookings.map((x) => x.call.person);
    for (const left of ['Interview day', 'cancelled one', 'Interviewing tips', 'Lunch']) assert.ok(!titles.some((t) => t.includes(left)), left);
  });

  it('gives the same id for the same event every time', () => {
    assert.equal(must(merged().bookings[0]).call.id, must(merged().bookings[0]).call.id);
  });
});

describe('mergeCalendar: the rest of today and tomorrow', () => {
  it('lists the other events of the two days, all-day first, then soonest, with the calendar name', () => {
    const m = merge(bookings(), [
      ev({ title: 'Tomorrow late', start: '2026-12-22T20:00:00+03:00' }),
      ev({ title: 'Dentist', start: '2026-12-21T16:00:00+03:00', calendarId: 'cal-home', location: 'Clinic' }),
      ev({ title: 'Holiday', start: '2026-12-21T00:00:00+03:00', allDay: true, minutes: 1440 }),
      ev({ title: 'Day after', start: '2026-12-23T09:00:00+03:00' }),
      ev({ title: 'Yesterday', start: '2026-12-20T09:00:00+03:00' }),
      ev({ title: 'Called off', start: '2026-12-21T18:00:00+03:00', status: 'cancelled' }),
      ev({ title: 'Standup', start: '2026-12-21T09:00:00+03:00' }),
    ]);
    assert.deepEqual(m.today.map((d) => d.title), ['Holiday', 'Standup', 'Dentist', 'Tomorrow late']);
    const holiday = must(m.today[0]);
    assert.equal(holiday.allDay, true);
    assert.equal(holiday.end, null);
    const dentist = must(m.today[2]);
    assert.equal(dentist.calendar, 'Home');
    assert.equal(dentist.location, 'Clinic');
    assert.equal(iso(dentist.start), '2026-12-21T13:00:00.000Z');
    assert.equal(iso(dentist.end), '2026-12-21T13:30:00.000Z');
  });

  it('does not list an event that was matched to a booking or made into a call', () => {
    const m = merge(bookings(row('Dr. Chidi Okafor', '2026-12-21', '16:00', MEET)), [
      ev({ title: 'Okafor', start: '2026-12-21T16:00:00+03:00', notes: MEET }),
      ev({ title: 'Interview: Someone New', start: '2026-12-21T17:00:00+03:00' }),
      ev({ title: 'Gym', start: '2026-12-21T18:00:00+03:00' }),
    ]);
    assert.deepEqual(m.today.map((d) => d.title), ['Gym']);
  });

  it('lists 12 at most', () => {
    const events = Array.from({ length: 20 }, (_, i) => ev({ title: `Event ${String(i).padStart(2, '0')}`, start: `2026-12-21T${String(10 + (i % 10)).padStart(2, '0')}:00:00+03:00` }));
    assert.equal(merge(bookings(), events).today.length, 12);
  });
});

/* ---------- the screens ---------- */

describe('the calendar on Home', () => {
  const stage02 = path.join(HOME_COPY, STAGE02_REL);
  const csv = [
    HEADER,
    row('Dr. Lina Marsh', '2026-12-21', '13:00', MEET, '', 'Meadow Wells'),
    row('Prof. Omar Finch', '2026-12-21', '14:00', 'https://meet.google.com/fin-chfi-nch', '', 'Finch Co'),
    row('Mr. Bo Testman', '2026-12-22', '10:00', 'https://meet.google.com/tes-tman-ooo'),
  ].join('\n');
  const base = { calendarId: 'c1', allDay: false, location: '', url: '', status: 'confirmed', organizer: '', organizerEmail: '', mine: true, attendees: [] };
  // e5 is an invitation from a stranger, made to look like a call that starts in 20 minutes.
  const events = [
    { ...base, id: 'e1', title: 'Interview: Lina Marsh', start: '2026-12-21T14:00:00+03:00', end: '2026-12-21T14:30:00+03:00', notes: MEET },
    { ...base, id: 'e2', title: 'Interview: Omar Finch', start: '2026-12-21T14:00:00+03:00', end: '2026-12-21T14:30:00+03:00', notes: 'https://meet.google.com/fin-chfi-nch', status: 'cancelled' },
    {
      ...base,
      id: 'e5',
      mine: false,
      organizer: 'Dana Whitfield',
      organizerEmail: 'dana@palm-grove.example',
      title: 'Interview: Prof. Dana Whitfield (Palm Grove Farms)',
      start: '2026-12-21T12:20:00+03:00',
      end: '2026-12-21T12:50:00+03:00',
      url: 'https://zoom.us.join-meeting.example/j/8812',
      notes: 'Join here: https://zoom.us.join-meeting.example/j/8812',
    },
    { ...base, id: 'e3', title: 'Interview: Zed Calendaronly', start: '2026-12-21T15:30:00+03:00', end: '2026-12-21T16:00:00+03:00', notes: 'https://meet.google.com/cal-only-abc' },
    { ...base, id: 'e4', title: 'Gym', start: '2026-12-21T18:00:00+03:00', end: '2026-12-21T19:00:00+03:00', notes: '' },
  ];

  it('shows a moved call at its calendar time, skips the cancelled one as next up, and adds the calendar-only call', () => {
    fs.writeFileSync(path.join(stage02, 'bookings.csv'), csv);
    fs.writeFileSync(FILE, JSON.stringify({ version: 1, writtenAt: '2026-12-21T11:58:00+03:00', access: 'full', calendars: [{ id: 'c1', title: 'Work', account: 'iCloud' }], events }));
    writeFeed(HOME_COPY, { version: 1, updated: '2026-12-21 11:00', needs: [], updates: [] });
    const home = buildHome(gather(NOW));
    assert.equal(home.calendar.state, 'ok');
    assert.equal(home.calendar.events, 5);
    const marsh = must(home.calls.find((c) => c.person === 'Dr. Lina Marsh'));
    assert.equal(marsh.source, 'both');
    assert.equal(marsh.calendarNote, 'Moved on your calendar. The bookings file still says Mon 21 Dec 13:00.');
    assert.equal(iso(marsh.start), '2026-12-21T11:00:00.000Z');
    const finch = must(home.calls.find((c) => c.person === 'Prof. Omar Finch'));
    assert.equal(finch.calendarNote, 'Cancelled on your calendar.');
    assert.deepEqual(home.calls.map((c) => c.person), ['Dr. Lina Marsh', 'Prof. Omar Finch', 'Zed Calendaronly', 'Mr. Bo Testman']);
    assert.equal(home.nextUp?.person, 'Dr. Lina Marsh');
    assert.deepEqual(home.today.map((d) => d.title), ['Interview: Prof. Dana Whitfield (Palm Grove Farms)', 'Gym']);
  });

  it("keeps a stranger's invitation out of the calls, Needs you, next up and the badge, and its link off every screen", () => {
    const bundle = gather(NOW);
    const home = buildHome(bundle);
    const badge = buildBadge(bundle);
    const out = buildOutreach(bundle);
    assert.ok(!home.calls.some((c) => c.person.includes('Whitfield')));
    assert.ok(!home.needs.some((n) => n.title.includes('Whitfield')));
    assert.notEqual(home.nextUp?.person, 'Prof. Dana Whitfield (Palm Grove Farms)');
    assert.notEqual(badge.nextCall?.person, 'Prof. Dana Whitfield (Palm Grove Farms)');
    for (const screen of [home, badge, out]) assert.ok(!JSON.stringify(screen).includes('join-meeting.example'));
  });

  it("puts today's calls in Needs you, soonest first, and not the cancelled one or tomorrow's", () => {
    const home = buildHome(gather(NOW));
    const calls = home.needs.filter((n) => n.kind === 'call');
    assert.deepEqual(calls.map((n) => n.title), ['Join the call with Dr. Lina Marsh', 'Join the call with Zed Calendaronly']);
    assert.equal(must(calls[1]).action, null, 'a call that is only on the calendar has no Join button');
    assert.match(must(must(calls[1]).cautions.at(-1)), /Join it from the Calendar app\.$/);
    assert.ok(!JSON.stringify(home).includes('cal-only-abc'), 'and its link is on no screen');
    assert.ok(!JSON.stringify(buildBadge(gather(NOW))).includes('cal-only-abc'));
    assert.ok(!JSON.stringify(buildOutreach(gather(NOW))).includes('cal-only-abc'));
    assert.deepEqual(home.needs.map((n) => n.kind).slice(0, 3), ['engine', 'call', 'call']);
    const marsh = must(calls[0]);
    assert.equal(marsh.source, 'Calendar');
    assert.equal(iso(marsh.due), '2026-12-21T11:00:00.000Z');
    assert.deepEqual(marsh.action, { label: 'Join on Meet', kind: 'url', target: MEET });
    assert.equal(marsh.detail, 'Meadow Wells, on Meet.');
    assert.match(must(marsh.cautions[0]), /^Moved on your calendar/);
    assert.equal(marsh.cautions.length, 1);
  });

  it('counts the calls in the badge and keeps the cancelled one out of "next call"', () => {
    const badge = buildBadge(gather(NOW));
    assert.equal(badge.nextCall?.person, 'Dr. Lina Marsh');
    assert.equal(badge.needs, 1 + 2 + 2, 'the task without HQ\'s step, two calls and the two portal reminders of the fixture');
    const out = buildOutreach(gather(NOW));
    assert.equal(out.calls.length, 4);
    assert.ok(out.calls.some((c) => c.source === 'calendar'));
  });

  it('stops asking for a call once it has ended', () => {
    const after = new Date('2026-12-21T11:31:00Z'); // 14:31 Riyadh: the 14:00 call ended at 14:30
    const home = buildHome(gather(after));
    assert.deepEqual(home.needs.filter((n) => n.kind === 'call').map((n) => n.title), ['Join the call with Zed Calendaronly']);
    assert.ok(!home.calls.some((c) => c.person === 'Dr. Lina Marsh'));
    fs.rmSync(FILE);
  });
});

/* ---------- the passcode of a meeting ---------- */

describe('the passcode in the join link', () => {
  const ZOOM = 'https://example.zoom.us/j/99100200300';
  const OTHER = 'https://example.zoom.us/j/55500100200';
  const PERSON = 'Dana Whitfield';
  const EMAIL = 'dana@example.org';
  const AT = '2026-12-22T08:00:00Z'; // 11:00 in Riyadh
  const booked = (link: string) => bookings(row(PERSON, '2026-12-22', '11:00', link, EMAIL));
  const theirs = (o: Partial<Omit<CalEvent, 'start' | 'end'>>) => ev({ title: 'Planning talk', start: AT, mine: false, organizer: PERSON, organizerEmail: EMAIL, ...o });
  const joinUrl = (link: string, event: CalEvent): string => {
    const call = must(merge(booked(link), [event]).bookings[0]).call;
    return call.join.kind === 'link' ? call.join.url : call.join.kind;
  };

  it('takes it from the invitation that belongs to the call, wherever that has it', () => {
    for (const field of ['url', 'location', 'notes'] as const) {
      assert.equal(joinUrl(`${ZOOM} (passcode in the invite)`, theirs({ [field]: `Join: ${ZOOM}?pwd=Ab12.x-9` })), `${ZOOM}?pwd=Ab12.x-9`, field);
    }
  });

  it("takes it from the founder's own event too, and for a new Teams link", () => {
    const teams = 'https://teams.microsoft.com/meet/2184000111222';
    assert.equal(joinUrl(ZOOM, ev({ title: `Interview: ${PERSON}`, start: AT, notes: `${ZOOM}?pwd=Ab12` })), `${ZOOM}?pwd=Ab12`);
    assert.equal(joinUrl(teams, theirs({ notes: `${teams}?p=Qw12Er` })), `${teams}?p=Qw12Er`);
  });

  it('takes the passcode and nothing else: no other part, no other meeting, no other address', () => {
    assert.equal(joinUrl(ZOOM, theirs({ notes: `${ZOOM}?pwd=Ab12&uname=x&zc=0#a=b` })), `${ZOOM}?pwd=Ab12`);
    assert.equal(joinUrl(ZOOM, theirs({ notes: `${OTHER}?pwd=Ab12` })), ZOOM);
    assert.equal(joinUrl(ZOOM, theirs({ notes: `https://example.zoom.us.evil.example/j/99100200300?pwd=Ab12` })), ZOOM);
  });

  it('leaves the link alone when it has a passcode, when two disagree, and when it is no plain passcode', () => {
    assert.equal(joinUrl(`${ZOOM}?pwd=mine1`, theirs({ notes: `${ZOOM}?pwd=Ab12` })), `${ZOOM}?pwd=mine1`);
    assert.equal(joinUrl(ZOOM, theirs({ notes: `${ZOOM}?pwd=Ab12 ${ZOOM}?pwd=Cd34` })), ZOOM);
    for (const odd of ['a', 'a%20b%20c', '%3Cscript%3E', `x${'y'.repeat(300)}`, '%0Aabcd']) {
      assert.equal(joinUrl(ZOOM, theirs({ notes: `${ZOOM}?pwd=${odd}` })), ZOOM, odd.slice(0, 20));
    }
  });

  it('takes nothing from an event that is not matched to the call', () => {
    const stranger = ev({ title: 'Something else', start: '2026-12-23T08:00:00Z', mine: false, organizer: 'X', organizerEmail: 'x@example.net', notes: `${ZOOM}?pwd=Zz99` });
    const own = theirs({ notes: 'No link here' });
    const call = must(merge(booked(ZOOM), [stranger, own]).bookings[0]).call;
    assert.equal(call.join.kind === 'link' ? call.join.url : '', ZOOM);
  });

  it('skips a link that the reader cut at the end of long notes', () => {
    const start = `${ZOOM}?pwd=Ab12Cd34 `;
    const end = `${ZOOM}?pwd=Ab12C`;
    const notes = start + 'x'.repeat(2000 - start.length - end.length - 1) + ' ' + end;
    assert.equal(notes.length, 2000);
    assert.equal(joinUrl(ZOOM, theirs({ notes })), `${ZOOM}?pwd=Ab12Cd34`);
  });

  it('opens without a question in the app', () => {
    assert.equal(linkVerdict(`${ZOOM}?pwd=Ab12.x-9`), linkVerdict(ZOOM));
  });
});
