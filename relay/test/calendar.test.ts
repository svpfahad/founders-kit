// The calendar actions against a fake CalDAV server: reading busy times (fail closed), free slots, and
// booking, moving, cancelling and adding guests, in watch and live mode. No network.
import './env.ts';
import { PERSONAL, HOLIDAY, SHARED, USER, fake, resetFake, seed, writes } from './calendar-fake.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { resetConfig } from '../src/config.ts';
import { writeMode } from '../src/control.ts';
import * as cal from '../src/calendar/book.ts';
import * as caldav from '../src/calendar/caldav.ts';
import { riyadhInstant as R, riyadhLabel } from '../src/calendar/slots.ts';
import * as ics from '../src/calendar/ics.ts';
import { CONFIG_FILE, ROOT, RUNNING, STAGE, setControl, write } from './env.ts';

const NOW = R(2026, 12, 21, 9, 0); // Monday 09:00 Riyadh
const L1 = 'https://meet.google.com/aaa-bbbb-ccc';
const L2 = 'https://meet.google.com/ddd-eeee-fff';
const HEADER = 'person,organisation,segment,date_riyadh,time_riyadh,their_timezone,meeting_link,official_email,booked_on,notes\n';

const VT = ['BEGIN:VTIMEZONE', 'TZID:Asia/Riyadh', 'BEGIN:STANDARD', 'TZOFFSETFROM:+0300', 'TZOFFSETTO:+0300', 'TZNAME:+03', 'DTSTART:19700101T000000', 'END:STANDARD', 'END:VTIMEZONE'];
const obj = (...events: string[][]) => ['BEGIN:VCALENDAR', 'PRODID:-//Google Inc//Google Calendar 70.9054//EN', 'VERSION:2.0', ...VT, ...events.flat(), 'END:VCALENDAR', ''].join('\r\n');
const timed = (uid: string, start: string, end: string, extra: string[] = []) => ['BEGIN:VEVENT', `UID:${uid}`, `DTSTART;TZID=Asia/Riyadh:${start}`, `DTEND;TZID=Asia/Riyadh:${end}`, 'SUMMARY:Private dentist appointment', ...extra, 'END:VEVENT'];
const allDay = (uid: string, date: string, end: string, extra: string[] = []) => ['BEGIN:VEVENT', `UID:${uid}`, `DTSTART;VALUE=DATE:${date}`, `DTEND;VALUE=DATE:${end}`, 'SUMMARY:Private day off', 'TRANSP:TRANSPARENT', ...extra, 'END:VEVENT'];

function omarEvent(start = '20261223T110000', end = '20261223T113000', extra: string[] = []): string {
  return obj([
    'BEGIN:VEVENT',
    `DTSTART;TZID=Asia/Riyadh:${start}`,
    `DTEND;TZID=Asia/Riyadh:${end}`,
    'DTSTAMP:20261220T101010Z',
    'ORGANIZER;CN=farah.example@gmail.com:mailto:farah.example@gmail.com',
    'UID:abc123def@google.com',
    'ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=ACCEPTED;CN=Omar H',
    ' addad;X-NUM-GUESTS=0:mailto:omar@firm.example.com',
    'ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=ACCEPTED;CN=farah.ex',
    ' ample@gmail.com;X-NUM-GUESTS=0:mailto:farah.example@gmail.com',
    'X-GOOGLE-CONFERENCE:https://meet.google.com/abc-defg-hij',
    'X-MICROSOFT-CDO-OWNERAPPTID:-123456',
    'DESCRIPTION:Join with Google Meet: https://meet.google.com/abc-defg-hij\\n\\nL',
    ' earn more about Meet at: https://support.google.com/a/users/answer/9282720',
    'SEQUENCE:0',
    'STATUS:CONFIRMED',
    'SUMMARY:Interview: Omar Haddad',
    'TRANSP:OPAQUE',
    ...extra,
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    'DESCRIPTION:This is an event reminder',
    'TRIGGER:-P0DT0H10M0S',
    'END:VALARM',
    'END:VEVENT',
  ]);
}

const puts = () => fake.requests.filter((r) => r.method === 'PUT');
const logLines = () => (fs.existsSync(cal.LOG_FILE) ? fs.readFileSync(cal.LOG_FILE, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>) : []);

test.beforeEach(() => {
  resetFake();
  cal.clock.now = () => NOW;
  cal.clock.sleep = async () => {};
  write('bookings.csv', HEADER);
  fs.rmSync(cal.POOL_FILE, { force: true });
  setControl(RUNNING);
  writeMode('watch');
});

// ---- Reading busy times ----

test('a clash on the primary calendar is refused with its time and source, never its title', async () => {
  seed(USER, 'dentist.ics', obj(timed('dentist', '20261223T120000', '20261223T123000')));
  const c = await cal.check('2026-12-23 12:30');
  assert.equal(c.free, false);
  assert.match(c.reasons.join(), /busy 12:00-12:30 Riyadh \(primary\)/);
  assert.ok(!JSON.stringify(c).includes('dentist'));
  assert.deepEqual(await cal.check('2026-12-23 13:00'), { free: true, reasons: [], start: new Date(R(2026, 12, 23, 13, 0)).toISOString(), riyadh: 'Wed 23 Dec 13:00' });
  assert.equal((await cal.check(new Date(R(2026, 12, 23, 11, 0)))).free, true);
});

test('check covers every fixed rule as well', async () => {
  const c = await cal.check('2026-12-25T09:00:00Z');
  assert.match(c.reasons.join(), /Fri is not a call day/);
  assert.match((await cal.check('2026-12-21 20:00')).reasons.join(), /18 hours/);
  assert.match((await cal.check('2027-01-05 10:00')).reasons.join(), /14 days/);
  assert.match((await cal.check('2026-12-24 21:31')).reasons.join(), /09:00-22:00/);
  assert.equal((await cal.check('2026-12-24 21:30')).free, true);
  await assert.rejects(cal.check('next tuesday'), /ISO time/);
});

test('the public-holidays calendar is never read and never counts', async () => {
  seed(HOLIDAY, 'h1.ics', obj(timed('h1', '20261223T150000', '20261223T160000')));
  seed(HOLIDAY, 'h2.ics', obj(allDay('h2', '20261224', '20261225')));
  assert.equal((await cal.check('2026-12-23 15:00')).free, true);
  assert.equal((await cal.check('2026-12-24 15:00')).free, true);
  assert.ok(!fake.requests.some((r) => r.url.includes(encodeURIComponent(HOLIDAY))));
  const b = await cal.busy(new Date(NOW), new Date(NOW + 14 * 86_400_000));
  assert.deepEqual(b.busy, []);
  assert.deepEqual(b.calendars, ['primary', 'personal', 'shared', 'shared', 'bookings file']);
});

test('a cancelled event does not block; a "free" (transparent) one does', async () => {
  seed(USER, 'c.ics', obj(timed('c', '20261223T170000', '20261223T173000', ['STATUS:CANCELLED'])));
  seed(USER, 't.ics', obj(timed('t', '20261223T190000', '20261223T193000', ['TRANSP:TRANSPARENT'])));
  assert.equal((await cal.check('2026-12-23 17:00')).free, true);
  assert.equal((await cal.check('2026-12-23 19:00')).free, false);
});

test('the Personal calendar blocks too, with its own source name', async () => {
  seed(PERSONAL, 'f.ics', obj(timed('f', '20261223T100000', '20261223T110000')));
  assert.match((await cal.check('2026-12-23 11:15')).reasons.join(), /\(personal\)/);
});

test('an all-day entry on the primary calendar blocks the whole day; one on Personal does not', async () => {
  seed(USER, 'a.ics', obj(allDay('a', '20261224', '20261225')));
  seed(PERSONAL, 'b.ics', obj(allDay('b', '20261227', '20261228')));
  assert.match((await cal.check('2026-12-24 21:00')).reasons.join(), /whole day is blocked by an all-day entry \(primary calendar\)/);
  assert.equal((await cal.check('2026-12-27 12:00')).free, true);
  const b = await cal.busy(new Date(NOW), new Date(NOW + 14 * 86_400_000));
  assert.deepEqual(b.allDay, [{ date: '2026-12-24', sources: ['primary calendar'] }]);
  assert.match(b.notes.join(), /all-day day\(s\) on the personal calendar do not block/);
});

test('recurring events are expanded: instances block, exceptions and moved instances do not', async () => {
  seed(
    USER,
    'series.ics',
    obj(
      timed('series', '20261201T140000', '20261201T150000', ['RRULE:FREQ=WEEKLY;BYDAY=TU,TH', 'EXDATE;TZID=Asia/Riyadh:20261224T140000']),
      ['BEGIN:VEVENT', 'UID:series', 'RECURRENCE-ID;TZID=Asia/Riyadh:20261229T140000', 'DTSTART;TZID=Asia/Riyadh:20261229T180000', 'DTEND;TZID=Asia/Riyadh:20261229T190000', 'SUMMARY:moved', 'END:VEVENT'],
    ),
  );
  seed(USER, 'birthday.ics', obj(allDay('birthday', '20201227', '20201228', ['RRULE:FREQ=YEARLY'])));
  assert.equal((await cal.check('2026-12-22 14:00')).free, false);
  assert.equal((await cal.check('2026-12-24 14:00')).free, true);
  assert.equal((await cal.check('2026-12-29 14:00')).free, true);
  assert.equal((await cal.check('2026-12-29 18:00')).free, false);
  assert.match((await cal.check('2026-12-27 12:00')).reasons.join(), /whole day/);
});

test('a repeat rule Relay cannot expand: timed busy entries rely on free/busy, all-day ones fail closed', async () => {
  seed(USER, 'odd.ics', obj(timed('odd', '20261201T160000', '20261201T170000', ['RRULE:FREQ=MONTHLY;BYSETPOS=-1;BYDAY=MO,TU,WE'])));
  fake.freeBusy[USER] = ['FREEBUSY;FBTYPE=BUSY:20261230T130000Z/20261230T140000Z'];
  assert.equal((await cal.check('2026-12-30 16:00')).free, false);
  assert.match((await cal.busy(new Date(NOW), new Date(NOW + 86_400_000))).notes.join(), /free\/busy answer/);
  seed(USER, 'odd2.ics', obj(allDay('odd2', '20261201', '20261202', ['RRULE:FREQ=MONTHLY;BYSETPOS=-1;BYDAY=MO,TU,WE'])));
  await assert.rejects(cal.check('2026-12-23 12:00'), (e: Error & { code?: string }) => e.code === 'calendar_unreadable' && /BYSETPOS/.test(e.message) && !e.message.includes('day off'));
});

test('free/busy answers: every type but FREE blocks, the shared calendars count', async () => {
  fake.freeBusy[SHARED[0] as string] = ['FREEBUSY;FBTYPE=FREE:20261221T000000Z/20261222T000000Z', 'FREEBUSY;FBTYPE=BUSY:20261223T060000Z/20261223T063000Z'];
  fake.freeBusy[SHARED[1] as string] = ['FREEBUSY;FBTYPE=BUSY-TENTATIVE:20261224T120000Z/PT1H'];
  assert.match((await cal.check('2026-12-23 09:30')).reasons.join(), /busy 09:00-09:30 Riyadh \(shared\)/);
  assert.equal((await cal.check('2026-12-23 10:00')).free, true);
  assert.equal((await cal.check('2026-12-24 15:30')).free, false);
  assert.equal((await cal.check('2026-12-22 12:00')).free, true);
  const post = fake.requests.find((r) => r.method === 'POST') as { body: string };
  assert.match(post.body, /METHOD:REQUEST/);
  for (const who of [USER, PERSONAL, ...SHARED]) assert.match(post.body, new RegExp(`ATTENDEE:mailto:${who.replace(/[.]/g, '\\.')}`));
  assert.ok(!post.body.includes(HOLIDAY));
});

test('fail closed: a shared calendar without authority, a failing calendar or no network throws', async () => {
  fake.fbStatus[SHARED[1] as string] = '3.8;No authority';
  await assert.rejects(cal.check('2026-12-23 12:00'), { code: 'calendar_unreadable' });
  await assert.rejects(cal.freeSlots(), { code: 'calendar_unreadable' });
  resetFake();
  fake.failReport.add(PERSONAL);
  await assert.rejects(cal.freeSlots(), /Cannot read the personal calendar \(HTTP 500\)/);
  assert.equal(fake.requests.filter((r) => r.method === 'REPORT' && r.url.includes('personal123')).length, 2, 'a read is retried once');
  resetFake();
  fake.networkDown.add('PROPFIND');
  await assert.rejects(cal.busy(new Date(NOW), new Date(NOW + 86_400_000)), { code: 'calendar_unreadable' });
  resetFake();
  fs.rmSync(path.join(STAGE, 'bookings.csv'));
  await assert.rejects(cal.check('2026-12-23 12:00'), /Cannot read bookings.csv/);
});

test('bookings.csv blocks: by date and time, a whole day when the time is unreadable, rows without a date ignored', async () => {
  write('bookings.csv', HEADER + 'A,Org,seg,2026-12-23,16:00,UTC+3,,,2026-12-20,\nB,Org,seg,,,,,,,no date yet\nC,Org,seg,2026-12-31,TBD,,,,,\n');
  assert.match((await cal.check('2026-12-23 16:30')).reasons.join(), /busy 16:00-16:30 Riyadh \(bookings file\)/);
  assert.equal((await cal.check('2026-12-23 17:00')).free, true);
  assert.match((await cal.check('2026-12-31 20:00')).reasons.join(), /whole day.*bookings file/);
  const b = await cal.busy(new Date(NOW), new Date(NOW + 14 * 86_400_000));
  assert.deepEqual(b.busy.map((x) => x.sources), [['bookings file']]);
});

test('freeSlots offers a few spread-out times that all pass check', async () => {
  seed(USER, 'x.ics', obj(timed('x', '20261222T090000', '20261222T100000')));
  const f = await cal.freeSlots();
  assert.equal(f.slots.length, 3);
  assert.equal(new Set(f.slots.map((s) => s.riyadh.slice(0, 10))).size, 3);
  for (const s of f.slots) {
    assert.match(s.riyadh, /^(Sun|Mon|Tue|Wed|Thu) \d{1,2} [A-Z][a-z]{2} \d{2}:\d{2}$/);
    assert.equal(riyadhLabel(Date.parse(s.start)), s.riyadh);
    assert.equal((await cal.check(s.start)).free, true);
  }
  assert.equal(f.slots[0]?.riyadh, 'Tue 22 Dec 10:30');
  const many = await cal.freeSlots({ count: 8, daysOfWeek: [0, 5, 6] });
  assert.ok(many.slots.every((s) => s.riyadh.startsWith('Sun')));
  assert.ok(many.slots.length <= 4);
});

// ---- Writes ----

test('watch mode: a booking writes nothing to the calendar and says what it would do', async () => {
  await cal.poolAdd([L1]);
  const r = await cal.book({ name: 'Sara Al-Sample', start: '2026-12-23 10:00', guestEmail: 'Sara@Example.com' });
  assert.equal(r.mode, 'watch');
  assert.match(String((r as { would?: string }).would), /create "Interview: Sara Al-Sample" on Wed 23 Dec 10:00 Riyadh/);
  assert.equal(writes().length, 0);
  assert.equal(cal.poolStatus().free, 1);
  const log = logLines().at(-1);
  assert.equal(log?.mode, 'watch');
  assert.equal(log?.action, 'book');
  assert.equal(fs.statSync(cal.LOG_FILE).mode & 0o777, 0o600);
  seed(USER, 'abc123def@google.com.ics', omarEvent());
  for (const w of [cal.move({ name: 'Omar Haddad' }, '2026-12-23 13:00'), cal.cancel({ name: 'omar haddad' }), cal.addWitness({ uid: 'abc123def@google.com' }), cal.addGuest({ name: 'Omar Haddad' }, 'second@firm.example.com').catch((e: Error) => ({ refused: e.message }))]) {
    const res = (await w) as Record<string, unknown>;
    assert.ok(res.would || res.refused, JSON.stringify(res));
  }
  assert.equal(writes().length, 0);
});

test('live mode: writes are held while the dashboard is paused or unreadable', async () => {
  writeMode('live');
  await cal.poolAdd([L1]);
  setControl('Autopilot: PAUSED until Farah resumes\n');
  await assert.rejects(cal.book({ name: 'Sara', start: '2026-12-23 10:00' }), { code: 'blocked' });
  fs.rmSync(path.join(STAGE, 'dashboard-control.md'));
  seed(USER, 'abc123def@google.com.ics', omarEvent());
  await assert.rejects(cal.cancel({ name: 'Omar Haddad' }), { code: 'blocked' });
  assert.equal(writes().length, 0);
  assert.equal(cal.poolStatus().free, 1);
});

test('live booking: one PUT with the pool link, the guest and a deterministic uid; a repeat creates nothing', async () => {
  writeMode('live');
  await cal.poolAdd([L1, L2]);
  fake.conferenceOnCreate = 'https://meet.google.com/zzz-zzzz-zzz';
  const r = await cal.book({ name: 'Sara Al-Sample', start: '2026-12-23 10:00', guestEmail: 'Sara@Example.com', note: 'Asked about water tanks' });
  const uid = cal.bookingUid('Sara Al-Sample', '2026-12-23T07:00:00.000Z');
  assert.match(uid, /^relay-[0-9a-f]{12}@relay\.local$/);
  assert.deepEqual(r, { ok: true, uid, start: '2026-12-23T07:00:00.000Z', riyadh: 'Wed 23 Dec 10:00', meetLink: L1, guests: ['sara@example.com'], mode: 'live', attachedLink: 'https://meet.google.com/zzz-zzzz-zzz' });
  const [put] = puts();
  assert.equal(puts().length, 1);
  assert.ok(put?.url.endsWith(`/calendar/dav/${encodeURIComponent(USER)}/events/${encodeURIComponent(uid)}.ics`));
  assert.equal(put?.headers?.['If-None-Match'], '*');
  const ev = ics.parseCalendar(put?.body ?? '').events[0] as ics.VEvent;
  assert.equal(ev.summary, 'Interview: Sara Al-Sample');
  assert.equal(ev.location, L1);
  assert.equal(ev.description, `${L1}\nAsked about water tanks`);
  assert.equal(ev.organizer, USER);
  assert.deepEqual(ev.attendees, [{ email: 'sara@example.com', status: 'NEEDS-ACTION', cn: '' }]);
  assert.equal(ics.toInstant(ev.end as ics.IcsDate) - ics.toInstant(ev.start as ics.IcsDate), 30 * 60_000);
  assert.deepEqual(cal.poolStatus(), { ok: true, total: 2, free: 1, used: 1 });
  // The same booking again: found, nothing new.
  const again = await cal.book({ name: 'sara al-sample', start: '2026-12-23T07:00:00Z', guestEmail: 'sara@example.com' });
  assert.equal((again as { already?: boolean }).already, true);
  assert.equal(again.uid, uid);
  assert.equal(puts().length, 1);
  assert.equal(cal.poolStatus().free, 1);
  assert.equal(logLines().filter((l) => l.action === 'book' && l.mode === 'live').length, 1);
});

test('a 412 on create means the booking exists: it is returned with already, and the link goes back', async () => {
  writeMode('live');
  await cal.poolAdd([L1, L2]);
  const uid = cal.bookingUid('Sara', '2026-12-23T07:00:00.000Z');
  seed(USER, `${uid}.ics`, obj(['BEGIN:VEVENT', `UID:${uid}`, 'DTSTART:20261223T070000Z', 'DTEND:20261223T073000Z', 'SUMMARY:Interview: Sara', `LOCATION:${L2}`, 'END:VEVENT']));
  // Another process creates the same booking between our look and our PUT: the server answers 412.
  const stored = fake.calendars[USER]?.get(`${uid}.ics`);
  fake.calendars[USER]?.delete(`${uid}.ics`);
  const origSend = caldav.seams.send;
  caldav.seams.send = async (req) => {
    if (req.method === 'PUT' && stored) fake.calendars[USER]?.set(`${uid}.ics`, stored);
    return origSend(req);
  };
  try {
    const r = await cal.book({ name: 'Sara', start: '2026-12-23 10:00' });
    assert.equal((r as { already?: boolean }).already, true);
    assert.equal(r.meetLink, L2);
    assert.equal(cal.poolStatus().free, 2);
  } finally {
    caldav.seams.send = origSend;
  }
});

test('pool: only Meet links are accepted, a uid keeps its link, an empty pool stops a booking before anything is written', async () => {
  await assert.rejects(cal.poolAdd([L1, 'https://meet.google.com/abc-defg-hij?x=1']), /1 link\(s\)/);
  await assert.rejects(cal.poolAdd(['https://evil.example/aaa-bbbb-ccc']), { code: 'bad_input' });
  assert.equal(cal.poolStatus().total, 0);
  assert.deepEqual(await cal.poolAdd([L1, L1, L2]), { ok: true, added: 2, alreadyThere: 0, total: 2, free: 2 });
  assert.equal((await cal.poolAdd([L1])).alreadyThere, 1);
  const a = await cal.poolTake('u1');
  assert.equal(await cal.poolTake('u1'), a);
  const b = await cal.poolTake('u2');
  assert.notEqual(a, b);
  await assert.rejects(cal.poolTake('u3'), { code: 'no_meet_link' });
  assert.equal(fs.statSync(cal.POOL_FILE).mode & 0o777, 0o600);
  writeMode('live');
  await assert.rejects(cal.book({ name: 'Sara', start: '2026-12-23 10:00' }), { code: 'no_meet_link' });
  assert.equal(writes().length, 0);
  writeMode('watch');
  await assert.rejects(cal.book({ name: 'Sara', start: '2026-12-23 10:00' }), { code: 'no_meet_link' });
});

test('a failed create gives the link back; a lost answer is settled by reading the event', async () => {
  writeMode('live');
  await cal.poolAdd([L1]);
  fake.nextPut = 500;
  await assert.rejects(cal.book({ name: 'Sara', start: '2026-12-23 10:00' }), { code: 'calendar_write_failed' });
  assert.equal(cal.poolStatus().free, 1);
  fake.nextPut = 'timeout-before';
  await assert.rejects(cal.book({ name: 'Sara', start: '2026-12-23 10:00' }), { code: 'calendar_network' });
  assert.equal(cal.poolStatus().free, 1);
  assert.equal(puts().length, 2, 'a PUT is never repeated by itself');
  fake.nextPut = 'timeout-after';
  const r = await cal.book({ name: 'Sara', start: '2026-12-23 10:00' });
  assert.equal(r.meetLink, L1);
  assert.equal(puts().length, 3);
  assert.equal(fake.calendars[USER]?.size, 1);
});

test("auto mode: Google's own link when it comes, else a pool link in a second PUT, else the event is removed", async () => {
  const file = path.join(ROOT, 'auto.config.json');
  const base = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')) as Record<string, unknown>;
  fs.writeFileSync(file, JSON.stringify({ ...base, calendar: { meet: 'auto' } }));
  const before = process.env.RELAY_CONFIG;
  process.env.RELAY_CONFIG = file;
  resetConfig();
  try {
    writeMode('live');
    fake.conferenceOnCreate = 'https://meet.google.com/ggg-hhhh-iii';
    // Auto mode starts only with a pool link to fall back on: an event made first and then deleted for want of a
    // link would already have sent its invitation.
    await assert.rejects(cal.book({ name: 'Zero', start: '2026-12-23 10:00' }), { code: 'no_meet_link' });
    assert.equal(puts().length, 0);
    await cal.poolAdd([L1]);
    const a = await cal.book({ name: 'One', start: '2026-12-23 10:00' });
    assert.equal(a.meetLink, 'https://meet.google.com/ggg-hhhh-iii');
    assert.equal(puts().length, 1);
    assert.ok(!/LOCATION/.test(puts()[0]?.body ?? ''));
    assert.equal(cal.poolStatus().free, 1); // Google's link was used: the pool link stays free
    fake.conferenceOnCreate = null;
    const b = await cal.book({ name: 'Two', start: '2026-12-27 10:00' });
    assert.equal(b.meetLink, L1);
    assert.equal(puts().length, 3);
    assert.ok(puts()[2]?.headers?.['If-Match']);
    const stored = ics.parseCalendar([...(fake.calendars[USER]?.values() ?? [])].map((o) => o.text).find((t) => t.includes('Two')) ?? '').events[0];
    assert.equal(stored?.location, L1);
    assert.equal(stored?.description.split('\n')[0], L1);
    // With the one pool link on an upcoming call, a third booking stops before anything is created.
    await assert.rejects(cal.book({ name: 'Three', start: '2026-12-28 10:00' }), { code: 'no_meet_link' });
    assert.equal(puts().length, 3);
    assert.equal(fake.requests.filter((r) => r.method === 'DELETE').length, 0);
    assert.ok(![...(fake.calendars[USER]?.values() ?? [])].some((o) => o.text.includes('Three')));
  } finally {
    process.env.RELAY_CONFIG = before;
    resetConfig();
  }
});

test('findBookings lists upcoming interview events, old Google-made ones included', async () => {
  seed(USER, 'abc123def@google.com.ics', omarEvent());
  seed(USER, 'past.ics', obj(['BEGIN:VEVENT', 'UID:past', 'DTSTART:20261220T070000Z', 'DTEND:20261220T073000Z', 'SUMMARY:Interview: Old', 'END:VEVENT']));
  seed(USER, 'other.ics', obj(timed('other', '20261223T150000', '20261223T160000')));
  const f = await cal.findBookings();
  assert.deepEqual(f, { ok: true, count: 1, bookings: [{ uid: 'abc123def@google.com', name: 'Omar Haddad', start: '2026-12-23T08:00:00.000Z', riyadh: 'Wed 23 Dec 11:00', meetLink: 'https://meet.google.com/abc-defg-hij', guests: [{ email: 'omar@firm.example.com', status: 'accepted' }] }] });
  assert.equal((await cal.findBookings({ name: 'omar' })).count, 1);
  assert.equal((await cal.findBookings({ name: 'nobody' })).count, 0);
});

test('move keeps every other line, raises SEQUENCE, writes to the href the server gave and ignores its own old time', async () => {
  writeMode('live');
  seed(USER, 'abc123def@google.com.ics', omarEvent());
  fake.freeBusy[USER] = ['FREEBUSY;FBTYPE=BUSY:20261223T080000Z/20261223T083000Z'];
  write('bookings.csv', HEADER + 'Omar Haddad,Firm,seg,2026-12-23,11:00,UTC+3,,,2026-12-20,\n');
  const before = fake.calendars[USER]?.get('abc123def@google.com.ics');
  const r = await cal.move({ name: 'Omar Haddad' }, '2026-12-23 11:30');
  assert.equal(r.start, '2026-12-23T08:30:00.000Z');
  assert.equal(r.meetLink, 'https://meet.google.com/abc-defg-hij');
  assert.deepEqual(r.guests, ['omar@firm.example.com']);
  const [put] = puts();
  assert.ok(put?.url.endsWith(`/events/${encodeURIComponent('abc123def@google.com.ics')}`));
  assert.equal(put?.headers?.['If-Match'], `"${before?.etag}"`);
  const a = omarEvent().split('\r\n');
  const b = (put?.body ?? '').split('\r\n');
  assert.deepEqual(
    a.map((l, i) => (l === b[i] ? null : [l, b[i]])).filter(Boolean),
    [
      ['DTSTART;TZID=Asia/Riyadh:20261223T110000', 'DTSTART;TZID=Asia/Riyadh:20261223T113000'],
      ['DTEND;TZID=Asia/Riyadh:20261223T113000', 'DTEND;TZID=Asia/Riyadh:20261223T120000'],
      ['SEQUENCE:0', 'SEQUENCE:1'],
    ],
  );
  await assert.rejects(cal.move({ uid: 'abc123def@google.com' }, '2026-12-25 11:30'), { code: 'not_free' });
});

test('cancel deletes the event at its href; a ref by name must match exactly one event', async () => {
  writeMode('live');
  await assert.rejects(cal.cancel({ name: 'Omar Haddad' }), { code: 'not_found' });
  seed(USER, 'abc123def@google.com.ics', omarEvent());
  seed(USER, 'dup.ics', omarEvent('20261227T110000', '20261227T113000').replace('abc123def@google.com', 'dup@google.com'));
  await assert.rejects(cal.cancel({ name: 'Omar Haddad' }), (e: Error & { code?: string }) => e.code === 'ambiguous' && /^2 upcoming/.test(e.message) && !e.message.includes('Omar'));
  await assert.rejects(cal.cancel({}), { code: 'bad_input' });
  const r = await cal.cancel({ uid: 'dup@google.com' });
  assert.equal(r.uid, 'dup@google.com');
  const del = fake.requests.find((x) => x.method === 'DELETE');
  assert.ok(del?.url.endsWith('/events/dup.ics'), 'the href the server gave, not one built from the uid');
  assert.ok(del?.headers?.['If-Match']);
  assert.equal(fake.calendars[USER]?.has('dup.ics'), false);
  assert.equal(logLines().at(-1)?.action, 'cancel');
});

test('addGuest adds one prospect (and the organizer line when missing); addWitness adds only the fixed witness', async () => {
  writeMode('live');
  const bare = obj(['BEGIN:VEVENT', 'UID:bare@google.com', 'DTSTART:20261223T070000Z', 'DTEND:20261223T073000Z', 'SUMMARY:Interview: Lina', 'X-KEEP:me', 'END:VEVENT']);
  seed(USER, 'bare.ics', bare);
  await assert.rejects(cal.addGuest({ name: 'Lina' }, 'farah.example@gmail.com'), { code: 'guest_not_allowed' });
  await assert.rejects(cal.addGuest({ name: 'Lina' }, 'witness@example.org'), /addWitness/);
  const r = await cal.addGuest({ name: 'Lina' }, 'Lina@Uni.example.com');
  assert.deepEqual(r.guests, ['lina@uni.example.com']);
  const text = fake.calendars[USER]?.get('bare.ics')?.text ?? '';
  assert.equal(text, bare.replace('END:VEVENT', 'ORGANIZER;CN=Farah Example:mailto:farah.example@gmail.com\r\nATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=\r\n TRUE:mailto:lina@uni.example.com\r\nEND:VEVENT'));
  assert.equal((await cal.addGuest({ name: 'Lina' }, 'lina@uni.example.com') as { already?: boolean }).already, true);
  await assert.rejects(cal.addGuest({ name: 'Lina' }, 'someone.else@uni.example.com'), /One prospect per event/);
  const w = await cal.addWitness({ name: 'Lina' });
  assert.deepEqual(w.guests, ['lina@uni.example.com', 'witness@example.org']);
  const after = ics.parseCalendar(fake.calendars[USER]?.get('bare.ics')?.text ?? '').events[0] as ics.VEvent;
  assert.deepEqual(after.attendees.at(-1), { email: 'witness@example.org', status: 'NEEDS-ACTION', cn: 'Walid Witness' });
  assert.equal((after.attendees.length), 2);
  assert.ok(text.includes('X-KEEP:me'));
  assert.equal((await cal.addWitness({ name: 'Lina' }) as { already?: boolean }).already, true);
});

test('injection attempts in the name and the email are refused before any request', async () => {
  writeMode('live');
  await cal.poolAdd([L1]);
  for (const name of ['Ali\r\nATTENDEE:mailto:x@evil.example.com', 'Ali\nX', 'Ali\u2028X', 'Ali\u202Eevil', 'x'.repeat(81), '   ', 42]) {
    await assert.rejects(cal.book({ name: name as string, start: '2026-12-23 10:00' }), { code: 'bad_input' }, JSON.stringify(name));
  }
  for (const guestEmail of ['a@b-com.example.com\r\nATTENDEE:mailto:c@d-com.example.com', 'a@b-com.example.com,c@d-com.example.com', 'a@b-com.example.com;x', '"a"@b-com.example.com', 'mailto:a@b-com.example.com', 'a@b', 'a b@c.example.com', 'a@b-com.example.com:x', 'a..b@c.example.com', '<a@b-com.example.com>']) {
    await assert.rejects(cal.book({ name: 'Ali', start: '2026-12-23 10:00', guestEmail }), (e: Error & { code?: string }) => e.code === 'bad_input' && !e.message.includes('c@d-com.example.com'), guestEmail);
    await assert.rejects(cal.addGuest({ name: 'Ali' }, guestEmail), { code: 'bad_input' });
  }
  await assert.rejects(cal.book({ name: 'Ali', start: '2026-12-23 10:00', guestEmail: 'S200000000@kfupm.edu.sa' }), { code: 'guest_not_allowed' });
  await assert.rejects(cal.book({ name: 'Ali', start: '2026-12-23 10:00', guestEmail: 'witness@example.org' }), { code: 'guest_not_allowed' });
  await assert.rejects(cal.book({ name: 'Ali', start: '2026-12-23 10:00', note: 'hi\u0007there' }), { code: 'bad_input' });
  assert.equal(fake.requests.length, 0);
  // Commas, semicolons and backslashes in a real name are kept, escaped.
  const r = await cal.book({ name: 'Al-Sample, Sara; Dr\\', start: '2026-12-23 10:00' });
  assert.equal(r.ok, true);
  assert.match(puts()[0]?.body ?? '', /\r\nSUMMARY:Interview: Al-Sample\\, Sara\\; Dr\\\\\r\n/);
});

// ---- More cases ----

test('an invitation from someone else with the same title is not one of the founder\'s bookings, and its link is never given out', async () => {
  writeMode('live');
  seed(USER, 'theirs.ics', obj(['BEGIN:VEVENT', 'UID:theirs@evil.example', 'DTSTART:20261223T070000Z', 'DTEND:20261223T073000Z', 'SUMMARY:Interview: Omar Haddad', 'ORGANIZER:mailto:stranger@evil.example', `ATTENDEE:mailto:${USER}`, 'LOCATION:https://meet.google.com/bad-linkk-bad', 'END:VEVENT']));
  assert.equal((await cal.findBookings()).count, 0);
  await assert.rejects(cal.cancel({ name: 'Omar Haddad' }), { code: 'not_found' });
  assert.equal(writes().length, 0);
  // A link written into one of the founder's own events by hand counts only when it is one of Relay's pool links.
  seed(USER, 'own.ics', obj(['BEGIN:VEVENT', 'UID:own-1', 'DTSTART:20261224T070000Z', 'DTEND:20261224T073000Z', 'SUMMARY:Interview: Lina', 'LOCATION:https://meet.google.com/bad-linkk-bad', 'END:VEVENT']));
  assert.equal((await cal.findBookings()).bookings[0]?.meetLink, null);
});

test('a pool link is free again three days after the call it served, the longest-rested link first', async () => {
  writeMode('live');
  await cal.poolAdd([L1, L2]);
  const first = await cal.book({ name: 'One', start: '2026-12-23 10:00' });
  const second = await cal.book({ name: 'Two', start: '2026-12-24 10:00' });
  assert.deepEqual([first.meetLink, second.meetLink], [L1, L2]);
  assert.equal(cal.poolStatus().free, 0);
  cal.clock.now = () => R(2026, 12, 26, 9, 0); // under three days after the first call
  assert.equal(cal.poolStatus().free, 0);
  cal.clock.now = () => R(2026, 12, 27, 9, 0); // over three days after the first call, not yet after the second
  assert.equal(cal.poolStatus().free, 1);
  const third = await cal.book({ name: 'Three', start: '2026-12-29 10:00' });
  assert.equal(third.meetLink, L1);
});

test('a bookings.csv row with a date Relay cannot read stops every free time', async () => {
  write('bookings.csv', HEADER + 'Someone,Org,A,next Tuesday,10:00,,,,2026-12-20,\n');
  await assert.rejects(cal.check('2026-12-23 13:00'), { code: 'calendar_unreadable' });
  await assert.rejects(cal.freeSlots(), /not written as YYYY-MM-DD/);
  write('bookings.csv', HEADER + 'Someone,Org,A,,,,,,2026-12-20,not agreed yet\n');
  assert.equal((await cal.check('2026-12-23 13:00')).free, true);
});

// ---- More cases ----

test('a moved call keeps its pool link: no other call gets it while that call is still to come', async () => {
  writeMode('live');
  await cal.poolAdd([L1, L2]);
  const first = await cal.book({ name: 'One', start: '2026-12-22 16:00' });
  assert.equal(first.meetLink, L1);
  await cal.move({ uid: (first as { uid: string }).uid }, '2027-01-03 16:00');
  // Three days after the old time the link would have been free again; the call is still to come.
  cal.clock.now = () => R(2026, 12, 30, 9, 0);
  assert.equal(cal.poolStatus().free, 1);
  const second = await cal.book({ name: 'Two', start: '2026-12-31 16:00' });
  assert.equal(second.meetLink, L2);
});

test('a call the founder moved in Google Calendar keeps its link too, whatever the pool file says', async () => {
  writeMode('live');
  await cal.poolAdd([L1]);
  const first = await cal.book({ name: 'One', start: '2026-12-22 16:00' });
  assert.equal(first.meetLink, L1);
  const uid = (first as { uid: string }).uid;
  // The founder drags the event to 4 January by hand: the pool file still has the old date.
  seed(USER, `${uid}.ics`, obj(['BEGIN:VEVENT', `UID:${uid}`, 'DTSTART:20270104T130000Z', 'DTEND:20270104T133000Z', 'SUMMARY:Interview: One', `ORGANIZER:mailto:${USER}`, `LOCATION:${L1}`, 'END:VEVENT']));
  cal.clock.now = () => R(2026, 12, 30, 9, 0);
  assert.equal(cal.poolStatus().free, 1); // by its own dates the pool thinks the link is free
  const before = puts().length;
  await assert.rejects(cal.book({ name: 'Two', start: '2026-12-31 16:00' }), { code: 'no_meet_link' });
  assert.equal(puts().length, before);
  assert.deepEqual((await cal.findBookings()).bookings.map((b) => b.meetLink), [L1]);
});

test('entriesWith counts entries that involve an address, whoever made them, and says nothing else', async () => {
  seed(USER, 'a.ics', omarEvent());
  seed(USER, 'b.ics', obj(['BEGIN:VEVENT', 'UID:theirs@x', 'DTSTART:20261224T070000Z', 'DTEND:20261224T073000Z', 'SUMMARY:Interview: Someone', 'ORGANIZER:mailto:omar@firm.example.com', `ATTENDEE:mailto:${USER}`, 'END:VEVENT']));
  seed(USER, 'c.ics', obj(['BEGIN:VEVENT', 'UID:other@x', 'DTSTART:20261225T070000Z', 'DTEND:20261225T073000Z', 'SUMMARY:Lunch', 'ATTENDEE:mailto:omar@firm.example.com', 'END:VEVENT']));
  assert.equal(await cal.entriesWith('Omar@Firm.example.com'), 2);
  assert.equal(await cal.entriesWith('nobody@firm.example.com'), 0);
  assert.equal((await cal.findBookings()).count, 1); // the one someone else organised is still not a booking
});

// ---- More cases ----

test('a link on any calendar entry is kept, whatever the entry is called, and watch mode checks the same way', async () => {
  await cal.poolAdd([L1]);
  // A call the founder renamed by hand: no interview title, the pool link still on it.
  seed(USER, 'renamed.ics', obj(['BEGIN:VEVENT', 'UID:renamed@x', 'DTSTART:20261229T130000Z', 'DTEND:20261229T133000Z', 'SUMMARY:Call with Lina (moved)', `LOCATION:${L1}`, 'END:VEVENT']));
  assert.equal(cal.poolStatus().free, 1); // by its own record the pool thinks the link is free
  await assert.rejects(cal.book({ name: 'Two', start: '2026-12-23 10:00' }), { code: 'no_meet_link' }); // watch mode says so too
  writeMode('live');
  await assert.rejects(cal.book({ name: 'Two', start: '2026-12-23 10:00' }), { code: 'no_meet_link' });
  assert.equal(puts().length, 0);
  // Once that entry is over, the link can serve a new call.
  cal.clock.now = () => R(2026, 12, 30, 9, 0);
  const r = await cal.book({ name: 'Two', start: '2026-12-31 16:00' });
  assert.equal(r.meetLink, L1);
});
