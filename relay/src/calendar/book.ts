// The calendar actions: busy times, free slots, checking one time, and booking, moving and cancelling
// "Interview: <name>" events on the founder's primary Google Calendar, with no model and no browser.
// In watch mode every write changes nothing and says what it would do. Reads fail closed.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { HOME_DIR, config, ensureHome, isOwnAddress, isProtected, stage02 } from '../config.ts';
import { readMode, sendBlock, type Mode } from '../control.ts';
import { readCsvStrict } from '../csv.ts';
import { canon, doNotContact } from '../donotcontact.ts';
import { RelayError } from '../errors.ts';
import { tryLock, unlock } from '../lock.ts';
import * as dav from './caldav.ts';
import * as ics from './ics.ts';
import { dateKey, occupancy } from './recur.ts';
import { isIgnored, primaryId, settings, type CalendarSettings } from './settings.ts';
import * as slots from './slots.ts';

/** Tests replace the clock (rules depend on "now") and the wait used while Google attaches a Meet link. */
export const clock = {
  now: (): number => Date.now(),
  sleep: (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms)),
};

export const POOL_FILE = path.join(HOME_DIR, 'meet-pool.json');
const POOL_LOCK = path.join(HOME_DIR, 'meet-pool.lock');
/** Held from the last check to the write, so two Relay processes cannot book the same free time. */
const WRITE_LOCK = path.join(HOME_DIR, 'calendar-write.lock');
export const LOG_FILE = path.join(HOME_DIR, 'calendar.jsonl');
const TITLE = 'Interview:';

/** The person's name from a call's title, or null when the title is not an interview's. */
function callName(summary: string): string | null {
  const s = summary.trim();
  return s.toLowerCase().startsWith(TITLE.toLowerCase()) ? s.slice(TITLE.length).trim() : null;
}
const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const MEET = /^https:\/\/meet\.google\.com\/[a-z]{3}-[a-z]{4}-[a-z]{3}$/;
const MEET_IN_TEXT = /https:\/\/meet\.google\.com\/[a-z]{3}-[a-z]{4}-[a-z]{3}/;

// ---- Input checks: nothing a stranger wrote may become a calendar line ----

const EMAIL = /^[a-z0-9](?:[a-z0-9._%+-]{0,62}[a-z0-9])?@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/;
const BAD_CHARS = /[\p{Cc}\p{Zl}\p{Zp}\u202A-\u202E\u2066-\u2069\uFEFF]/u;

export function cleanEmail(raw: unknown): string {
  const e = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (!e || e.length > 254 || !EMAIL.test(e) || e.includes('..')) throw new RelayError('bad_input', 'The guest address is not one plain email address.');
  return e;
}

export function cleanName(raw: unknown): string {
  const n = typeof raw === 'string' ? raw.trim() : '';
  if (!n) throw new RelayError('bad_input', 'The name is empty.');
  if (BAD_CHARS.test(n)) throw new RelayError('bad_input', 'The name holds a line break or a control character.');
  if ([...n].length > 80) throw new RelayError('bad_input', 'The name is longer than 80 characters.');
  return n;
}

function cleanNote(raw: unknown): string {
  if (raw === undefined || raw === null || raw === '') return '';
  if (typeof raw !== 'string') throw new RelayError('bad_input', 'The note must be text.');
  const n = raw.replace(/\r\n?/g, '\n').trim();
  if (/[\p{Cc}\p{Zl}\p{Zp}\u202A-\u202E\u2066-\u2069\uFEFF]/u.test(n.replace(/\n/g, ''))) throw new RelayError('bad_input', 'The note holds a control character.');
  if (n.length > 500) throw new RelayError('bad_input', 'The note is longer than 500 characters.');
  return n;
}

/** An ISO time with a zone ("2027-03-14T07:00:00Z", "...+03:00"), or Riyadh wall time ("2027-03-14 10:00"). */
export function parseStart(v: unknown): number {
  if (v instanceof Date) {
    if (Number.isNaN(v.getTime())) throw new RelayError('bad_input', 'The start time is not a valid date.');
    return v.getTime();
  }
  const s = typeof v === 'string' ? v.trim() : '';
  const local = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})$/.exec(s);
  if (local) {
    const [, y, mo, d, h, mi] = local.map(Number) as number[];
    const t = slots.riyadhInstant(y as number, mo as number, d as number, h as number, mi as number);
    const back = slots.riyadh(t);
    if (back.mo !== mo || back.d !== d || (h as number) > 23 || (mi as number) > 59) throw new RelayError('bad_input', 'The start time is not a valid date.');
    return t;
  }
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(s)) {
    const t = Date.parse(s);
    if (!Number.isNaN(t)) return t;
  }
  throw new RelayError('bad_input', 'Give the start as an ISO time with a zone (2027-03-14T07:00:00Z) or as Riyadh time ("2027-03-14 10:00").');
}

const iso = (ms: number) => new Date(ms).toISOString();

// ---- Reading the calendars (fail closed) ----

interface CalInfo {
  id: string;
  label: string;
}

function unreadable(what: string, e?: unknown): RelayError {
  const why = e instanceof RelayError ? `: ${e.message}` : '';
  return new RelayError('calendar_unreadable', `Cannot read ${what}${why}. No free time is given from partial data.`);
}

const HOME_PROPS = '<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/><d:displayname/></d:prop></d:propfind>';

/** The calendars whose events count, from the account's calendar list. */
async function busyCalendars(s: CalendarSettings): Promise<CalInfo[]> {
  let res: dav.DavResponse;
  try {
    res = await dav.propfind(dav.homeUrl(), '1', HOME_PROPS);
  } catch (e) {
    throw unreadable('the calendar list', e);
  }
  if (res.status !== 207) throw unreadable(`the calendar list (HTTP ${res.status})`);
  const listed: CalInfo[] = [];
  for (const item of dav.parseMultistatus(res.body)) {
    if (!/<(?:[\w.-]+:)?calendar\b/.test(item.props.resourcetype ?? '')) continue;
    const m = /^\/calendar\/dav\/([^/]+)\/events\/?$/.exec(new URL(item.href, dav.ORIGIN).pathname);
    if (!m) continue;
    const id = decodeURIComponent(m[1] as string).toLowerCase();
    const name = dav.xmlText(item.props.displayname ?? '').trim().toLowerCase();
    const label = id === primaryId() ? 'primary' : /^[\p{L}\p{N} ._-]{1,24}$/u.test(name) ? name : 'other calendar';
    listed.push({ id, label });
  }
  const out: CalInfo[] = [];
  const addOnce = (c: CalInfo) => {
    if (!out.some((o) => o.id === c.id)) out.push(c);
  };
  for (const want of s.busyCalendars) {
    if (want === 'primary') {
      const p = listed.find((c) => c.id === primaryId());
      if (!p) throw unreadable('the primary calendar (it is not in the calendar list)');
      addOnce(p);
    } else if (want === '*') {
      for (const c of listed) if (c.id === primaryId() || !isIgnored(c.id, s)) addOnce(c);
    } else {
      const c = listed.find((x) => x.id === want.toLowerCase());
      if (!c) throw unreadable(`a calendar named in calendar.busyCalendars (it is not in the calendar list)`);
      if (!isIgnored(c.id, s)) addOnce(c);
    }
  }
  return out;
}

function calendarQuery(from: number, to: number): string {
  return `<?xml version="1.0" encoding="utf-8"?><c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop><d:getetag/><c:calendar-data/></d:prop><c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT"><c:time-range start="${ics.utcStamp(from)}" end="${ics.utcStamp(to)}"/></c:comp-filter></c:comp-filter></c:filter></c:calendar-query>`;
}

/** The calendar objects (one per event) of one calendar overlapping a window. */
async function queryCalendar(id: string, label: string, from: number, to: number): Promise<{ href: string; etag: string; text: string }[]> {
  let res: dav.DavResponse;
  try {
    res = await dav.report(dav.calendarUrl(id), calendarQuery(from, to));
  } catch (e) {
    throw unreadable(`the ${label} calendar`, e);
  }
  if (res.status !== 207) throw unreadable(`the ${label} calendar (HTTP ${res.status})`);
  return dav.parseMultistatus(res.body).map((item) => {
    const data = item.props['calendar-data'];
    if (data === undefined) throw unreadable(`an entry of the ${label} calendar (no calendar data)`);
    return { href: item.href, etag: dav.xmlText(item.props.getetag ?? '').trim(), text: dav.xmlText(data) };
  });
}

interface Ignore {
  uid: string;
  start: number;
  end: number;
}

interface Gathered {
  state: slots.BusyState;
  calendars: string[];
  notes: string[];
}

function addAllDay(state: slots.BusyState, date: string, source: string): void {
  const list = state.allDay[date] ?? (state.allDay[date] = []);
  if (!list.includes(source)) list.push(source);
}

/** Busy times from one calendar's objects. Recurring series are expanded here (Google ignores <c:expand>). */
function eventsBusy(objects: { text: string }[], cal: CalInfo, from: number, to: number, allDayBlocks: boolean, state: slots.BusyState, notes: string[], ignore?: Ignore): void {
  let skippedAllDay = 0;
  for (const obj of objects) {
    const parsed = ics.parseCalendar(obj.text);
    const replaced = new Map<string, Set<string>>();
    for (const ev of parsed.events) {
      if (!ev.recurrenceId) continue;
      const key = ev.recurrenceId.time ? String(ics.toInstant(ev.recurrenceId, parsed.tzOffsets)) : dateKey(ev.recurrenceId);
      const set = replaced.get(ev.uid) ?? new Set<string>();
      set.add(key);
      replaced.set(ev.uid, set);
    }
    for (const ev of parsed.events) {
      if (ev.status === 'CANCELLED') continue;
      if (ignore && ev.uid === ignore.uid) continue;
      const occ = occupancy(ev, from, to, parsed.tzOffsets, ev.recurrenceId ? new Set() : (replaced.get(ev.uid) ?? new Set()));
      if (!occ) {
        // Timed, busy entries are also in the server's own free/busy answer, which expands every rule.
        if (ev.start?.time && ev.transp !== 'TRANSPARENT') {
          notes.push(`a recurring entry on the ${cal.label} calendar uses a rule Relay does not expand; its times come from Google's free/busy answer`);
          continue;
        }
        const parts = (ev.rrule ?? '').split(';').map((p) => p.split('=')[0]).join(',');
        throw unreadable(`a recurring entry on the ${cal.label} calendar (repeat rule ${parts.slice(0, 80)} is not one Relay can expand)`);
      }
      for (const t of occ.timed) state.intervals.push({ start: t.start, end: t.end, source: cal.label });
      for (const d of occ.days) {
        if (allDayBlocks) addAllDay(state, d, `${cal.label} calendar`);
        else skippedAllDay++;
      }
    }
  }
  if (skippedAllDay > 0) notes.push(`${skippedAllDay} all-day day(s) on the ${cal.label} calendar do not block (only ${settings().allDayBlocks.join(', ')} all-day entries do)`);
}

function freeBusyRequest(from: number, to: number, attendees: string[]): string {
  const user = primaryId();
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Relay//calendar//EN', 'METHOD:REQUEST', 'BEGIN:VFREEBUSY', `UID:relay-fb-${crypto.randomUUID()}@relay.local`, `DTSTAMP:${ics.utcStamp(clock.now())}`, `DTSTART:${ics.utcStamp(from)}`, `DTEND:${ics.utcStamp(to)}`, `ORGANIZER:mailto:${user}`, ...attendees.map((a) => `ATTENDEE:mailto:${a}`), 'END:VFREEBUSY', 'END:VCALENDAR'];
  return lines.join('\r\n') + '\r\n';
}

/** Busy periods from the scheduling outbox, which Google expands itself (recurring events included). */
async function freeBusy(from: number, to: number, who: { id: string; label: string }[]): Promise<slots.Busy[]> {
  let res: dav.DavResponse;
  try {
    res = await dav.freeBusyPost(freeBusyRequest(from, to, who.map((w) => w.id)));
  } catch (e) {
    throw unreadable('the free/busy times', e);
  }
  if (res.status !== 200) throw unreadable(`the free/busy times (HTTP ${res.status})`);
  const answers = dav.parseScheduleResponse(res.body);
  const out: slots.Busy[] = [];
  for (const w of who) {
    const a = answers.find((x) => x.recipient === w.id.toLowerCase());
    if (!a) throw unreadable(`the free/busy times of the ${w.label} calendar (no answer for it)`);
    if (!a.status.startsWith('2.')) throw unreadable(`the free/busy times of the ${w.label} calendar (${a.status.slice(0, 40) || 'no status'})`);
    for (const p of ics.parseFreeBusy(a.calendarData)) if (p.type !== 'FREE') out.push({ start: p.start, end: p.end, source: w.label });
  }
  return out;
}

/** Bookings recorded in <stage02>/bookings.csv: one call length each from their Riyadh date and time. */
function bookingsBusy(state: slots.BusyState, ignore?: Ignore): void {
  let rows: Record<string, string>[];
  try {
    rows = readCsvStrict(stage02('bookings.csv'));
  } catch (e) {
    throw unreadable('bookings.csv', e);
  }
  if (rows.length === 0) return;
  const keys = Object.keys(rows[0] as object);
  const dateKeyName = keys.find((k) => k.toLowerCase() === 'date_riyadh') ?? keys.find((k) => /^date/i.test(k));
  const timeKeyName = keys.find((k) => k.toLowerCase() === 'time_riyadh') ?? keys.find((k) => /^time/i.test(k));
  if (!dateKeyName) throw unreadable('bookings.csv (no date column)');
  for (const row of rows) {
    const rawDate = (row[dateKeyName] ?? '').trim();
    if (!rawDate) continue; // no date yet: nothing to block
    const dm = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(rawDate);
    // A date Relay cannot read is a commitment at an unknown time: no free time is given until it is fixed.
    if (!dm) throw unreadable('bookings.csv (a row has a date that is not written as YYYY-MM-DD)');
    const [y, mo, d] = [Number(dm[1]), Number(dm[2]), Number(dm[3])];
    const tm = /^(\d{1,2})[:.](\d{2})\s*([ap]\.?m\.?)?/i.exec((timeKeyName ? row[timeKeyName] : '')?.trim() ?? '');
    if (!tm) {
      // A date without a readable time blocks that whole day (the safe side).
      addAllDay(state, `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`, 'bookings file');
      continue;
    }
    let h = Number(tm[1]);
    const ap = (tm[3] ?? '').toLowerCase();
    if (ap.startsWith('p') && h < 12) h += 12;
    if (ap.startsWith('a') && h === 12) h = 0;
    const start = slots.riyadhInstant(y, mo, d, h, Number(tm[2]));
    if (ignore && start === ignore.start) continue; // the row for the event being moved
    state.intervals.push({ start, end: start + slots.rules().minutes * MIN, source: 'bookings file' });
  }
}

/** Everything that blocks time between `from` and `to`. Throws calendar_unreadable when any source fails. */
async function gather(from: number, to: number, ignore?: Ignore): Promise<Gathered> {
  const s = settings();
  const qFrom = from - DAY;
  const qTo = to + DAY;
  const state: slots.BusyState = { intervals: [], allDay: {} };
  const notes: string[] = [];
  const cals = await busyCalendars(s);
  const fbWho: { id: string; label: string }[] = cals.map((c) => ({ id: c.id, label: c.label }));
  for (const id of s.freeBusyOnly) fbWho.push({ id: id.toLowerCase(), label: 'shared' });
  const [objects, fb] = await Promise.all([Promise.all(cals.map((c) => queryCalendar(c.id, c.label, qFrom, qTo))), freeBusy(qFrom, qTo, fbWho)]);
  cals.forEach((c, i) => {
    const blocks = s.allDayBlocks.some((a) => (a === 'primary' ? c.id === primaryId() : a.toLowerCase() === c.id || a.toLowerCase() === c.label));
    eventsBusy(objects[i] as { text: string }[], c, qFrom, qTo, blocks, state, notes, ignore);
  });
  // A moved event must not clash with itself: take its own time out of the primary calendar's free/busy.
  state.intervals.push(...(ignore ? slots.subtract(fb, ignore.start, ignore.end, 'primary') : fb));
  bookingsBusy(state, ignore);
  return { state, calendars: [...cals.map((c) => c.label), ...s.freeBusyOnly.map(() => 'shared'), 'bookings file'], notes: [...new Set(notes)] };
}

// ---- Public reads ----

export async function busy(from: Date, to: Date) {
  const f = parseStart(from);
  const t = parseStart(to);
  if (t <= f || t - f > 62 * DAY) throw new RelayError('bad_input', 'The window must be positive and at most 62 days long.');
  const g = await gather(f, t);
  const merged = slots.mergeBusy(g.state.intervals.filter((b) => b.end >= f && b.start < t));
  const days = Object.entries(g.state.allDay)
    .filter(([date]) => date >= slots.riyadh(f).date && date <= slots.riyadh(t - 1).date)
    .sort(([a], [b]) => a.localeCompare(b));
  return {
    ok: true,
    from: iso(f),
    to: iso(t),
    busy: merged.map((m) => ({ start: iso(m.start), end: iso(m.end), riyadh: `${slots.riyadhLabel(m.start)}-${slots.hhmm(m.end)}`, sources: m.sources })),
    allDay: days.map(([date, sources]) => ({ date, sources })),
    calendars: g.calendars,
    notes: g.notes,
  };
}

export async function freeSlots(opts: { days?: number; count?: number; from?: Date; daysOfWeek?: number[] } = {}) {
  const s = settings();
  const now = clock.now();
  const days = Math.min(Math.max(Math.floor(opts.days ?? slots.rules().horizonDays), 1), slots.rules().horizonDays);
  const count = Math.min(Math.max(Math.floor(opts.count ?? s.count), 1), 20);
  const from = opts.from ? parseStart(opts.from) : now;
  const dows = (opts.daysOfWeek ?? slots.rules().days).filter((d) => slots.rules().days.includes(d));
  const candidates = slots.candidateStarts(now, from, days, dows);
  if (candidates.length === 0) return { ok: true, slots: [], freeCount: 0, calendars: [] as string[] };
  const g = await gather(candidates[0] as number, (candidates.at(-1) as number) + slots.rules().minutes * MIN);
  const free = candidates.filter((c) => slots.clashReasons(c, g.state).length === 0);
  const picked = slots.spread(free, count, s.perDay);
  return { ok: true, slots: picked.map((t) => ({ start: iso(t), riyadh: slots.riyadhLabel(t) })), freeCount: free.length, calendars: g.calendars, notes: g.notes };
}

async function checkAt(t: number, ignore?: Ignore): Promise<{ free: boolean; reasons: string[]; start: string; riyadh: string }> {
  const reasons = slots.ruleReasons(t, clock.now());
  if (t % MIN !== 0) reasons.push('the start must be on a whole minute');
  const g = await gather(t - DAY, t + DAY, ignore);
  reasons.push(...slots.clashReasons(t, g.state));
  return { free: reasons.length === 0, reasons, start: iso(t), riyadh: slots.riyadhLabel(t) };
}

export async function check(start: Date | string) {
  return checkAt(parseStart(start));
}

// ---- The Meet link pool (~/.relay/meet-pool.json) ----

interface PoolLink {
  url: string;
  usedBy?: string;
  usedAt?: string;
  /** When the call this link serves ends. Three days later the link is free for another call. */
  until?: string;
}

const REUSE_AFTER = 3 * DAY;
const isFree = (l: PoolLink, now: number) => !l.usedBy || (l.until !== undefined && Date.parse(l.until) + REUSE_AFTER < now);

function readPool(): { links: PoolLink[] } {
  let text: string;
  try {
    text = fs.readFileSync(POOL_FILE, 'utf8');
  } catch {
    return { links: [] };
  }
  try {
    const raw = JSON.parse(text) as { links?: PoolLink[] };
    if (!Array.isArray(raw.links)) throw new Error('no list');
    return { links: raw.links.filter((l) => l && typeof l.url === 'string') };
  } catch {
    throw new RelayError('pool_unreadable', `${POOL_FILE} is not readable JSON. Nothing was taken from it.`);
  }
}

function writePool(pool: { links: PoolLink[] }): void {
  ensureHome();
  const tmp = `${POOL_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(pool, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, POOL_FILE);
}

async function withLock<T>(file: string, what: string, fn: () => T | Promise<T>): Promise<T> {
  ensureHome();
  for (let i = 0; i < 100; i++) {
    if (tryLock(file, 5 * 60_000)) {
      try {
        return await fn();
      } finally {
        unlock(file);
      }
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new RelayError('busy', `Another Relay process is using ${what}. Try again in a minute.`);
}

const withPoolLock = <T>(fn: () => T) => withLock(POOL_LOCK, 'the Meet link pool', fn);

export async function poolAdd(urls: string[]) {
  const list = (Array.isArray(urls) ? urls : []).map((u) => (typeof u === 'string' ? u.trim() : ''));
  const bad = list.filter((u) => !MEET.test(u)).length;
  if (list.length === 0 || bad > 0) throw new RelayError('bad_input', `${bad || 'No'} link(s) are not of the form https://meet.google.com/abc-defg-hij. Nothing added.`);
  return withPoolLock(() => {
    const pool = readPool();
    let added = 0;
    for (const url of new Set(list)) {
      if (pool.links.some((l) => l.url === url)) continue;
      pool.links.push({ url });
      added++;
    }
    writePool(pool);
    const free = pool.links.filter((l) => isFree(l, clock.now())).length;
    return { ok: true, added, alreadyThere: new Set(list).size - added, total: pool.links.length, free };
  });
}

export function poolStatus() {
  const pool = readPool();
  const free = pool.links.filter((l) => isFree(l, clock.now())).length;
  return { ok: true, total: pool.links.length, free, used: pool.links.length - free };
}

/** True for a Meet link that Relay itself keeps in its pool. */
function poolHas(url: string): boolean {
  try {
    return readPool().links.some((l) => l.url === url);
  } catch {
    return false;
  }
}

/**
 * Marks one free link as used by `uid` until the call ends and returns it (the same one again if that uid
 * already holds one). A link is free again three days after the call it served.
 */
export async function poolTake(uid: string, until?: number, onCalendar: ReadonlySet<string> = new Set()): Promise<string> {
  return withPoolLock(() => {
    const pool = readPool();
    const now = clock.now();
    const mine = pool.links.find((l) => l.usedBy === uid && MEET.test(l.url));
    if (mine) return mine.url;
    // A link an upcoming call still shows is never given to another call, whatever the pool's own dates say
    // (a call can be moved in Google Calendar without Relay knowing).
    // The link that has waited longest goes first, so a room is reused as late as possible.
    const link = pool.links.filter((l) => isFree(l, now) && MEET.test(l.url) && !onCalendar.has(l.url)).sort((a, b) => (a.until ?? '').localeCompare(b.until ?? ''))[0];
    if (!link) throw new RelayError('no_meet_link', 'No Meet link is free in the pool. Add links with poolAdd first. Nothing was created.');
    link.usedBy = uid;
    link.usedAt = iso(now);
    if (until !== undefined) link.until = iso(until);
    else delete link.until;
    writePool(pool);
    return link.url;
  });
}

/** After a call moved: its pool link stays taken until three days after the new time. */
async function poolHold(uid: string, url: string | null, until: number): Promise<void> {
  if (!url) return;
  await withPoolLock(() => {
    const pool = readPool();
    const link = pool.links.find((l) => l.url === url);
    if (!link) return;
    if (link.usedBy && link.usedBy !== uid && !isFree(link, clock.now())) return; // another call holds it: leave its dates
    link.usedBy = uid;
    link.usedAt ??= iso(clock.now());
    link.until = iso(until);
    writePool(pool);
  });
}

/**
 * The Meet links that any entry on the primary calendar shows in the next 60 days, whatever its title and whoever
 * made it: a call the founder renamed or moved by hand still holds its link.
 */
async function linksOnCalendar(): Promise<Set<string>> {
  const now = clock.now();
  const out = new Set<string>();
  const all = new RegExp(MEET_IN_TEXT.source, 'g');
  for (const obj of await queryCalendar(primaryId(), 'primary', now, now + 60 * DAY)) {
    const cal = ics.parseCalendar(obj.text);
    for (const ev of cal.events) {
      if (ev.status === 'CANCELLED') continue;
      // A single timed entry that is over no longer holds its link (the pool keeps it three more days by its own
      // dates). Anything Relay cannot date that simply, a series or an all-day entry, counts as still to come.
      if (ev.start?.time && !ev.rrule && ev.rdates.length === 0) {
        const start = ics.toInstant(ev.start, cal.tzOffsets);
        const end = ev.end ? ics.toInstant(ev.end, cal.tzOffsets) : start + (ics.parseDuration(ev.duration ?? '') ?? slots.rules().minutes * MIN);
        if (end <= now) continue;
      }
      for (const text of [ev.conference ?? '', ev.location, ev.description]) for (const url of text.match(all) ?? []) out.add(url);
    }
  }
  return out;
}

/** True when this booking can get a pool link: it holds one already, or one is free that no calendar entry shows. */
function poolCanServe(uid: string, onCalendar: ReadonlySet<string>): boolean {
  const now = clock.now();
  return readPool().links.some((l) => MEET.test(l.url) && (l.usedBy === uid || (isFree(l, now) && !onCalendar.has(l.url))));
}

async function poolGiveBack(uid: string, url: string): Promise<void> {
  await withPoolLock(() => {
    const pool = readPool();
    const link = pool.links.find((l) => l.url === url && l.usedBy === uid);
    if (!link) return;
    delete link.usedBy;
    delete link.usedAt;
    delete link.until;
    writePool(pool);
  });
}

// ---- Writes ----

function log(entry: { action: string; uid: string; name: string; start: string; guests: string[]; meetLink: string | null; mode: Mode; result?: string }): void {
  ensureHome();
  fs.appendFileSync(LOG_FILE, JSON.stringify({ at: iso(clock.now()), ...entry }) + '\n', { mode: 0o600 });
  fs.chmodSync(LOG_FILE, 0o600);
}

/** In live mode, a write is held when the dashboard says so (or cannot be read). */
function holdIfBlocked(): void {
  const why = sendBlock('email', new Date(clock.now()));
  if (why) throw new RelayError('blocked', `Calendar writes are held: ${why}.`);
}

export function bookingUid(name: string, startIso: string): string {
  const hash = crypto.createHash('sha256').update(`${name.toLowerCase()}|${startIso}`).digest('hex');
  return `relay-${hash.slice(0, 12)}@relay.local`;
}

function guestsOf(ev: ics.VEvent): { email: string; status: string }[] {
  return ev.attendees.filter((a) => !isOwnAddress(a.email)).map((a) => ({ email: a.email, status: a.status.toLowerCase() }));
}

/** The call's Meet link: the one Google attached, else one from Relay's own pool. Never any other link in the text. */
function meetOf(ev: ics.VEvent): string | null {
  const own = ev.conference ? MEET_IN_TEXT.exec(ev.conference)?.[0] : undefined;
  if (own) return own;
  const written = MEET_IN_TEXT.exec(ev.location)?.[0] ?? MEET_IN_TEXT.exec(ev.description)?.[0];
  return written && poolHas(written) ? written : null;
}

function mainEvent(text: string): { ev: ics.VEvent; tz: Record<string, number>; count: number } {
  const cal = ics.parseCalendar(text);
  const ev = cal.events.find((e) => !e.recurrenceId) ?? cal.events[0];
  if (!ev) throw new RelayError('calendar_unreadable', 'The calendar entry holds no event.');
  return { ev, tz: cal.tzOffsets, count: cal.events.length };
}

function startOf(ev: ics.VEvent, tz: Record<string, number>): number {
  if (!ev.start?.time) throw new RelayError('not_single', 'This calendar entry is an all-day entry, not an interview call.');
  return ics.toInstant(ev.start, tz);
}

function describeEvent(text: string) {
  const { ev, tz } = mainEvent(text);
  const start = startOf(ev, tz);
  return { uid: ev.uid, name: callName(ev.summary) ?? ev.summary.trim(), start: iso(start), riyadh: slots.riyadhLabel(start), meetLink: meetOf(ev), guests: guestsOf(ev) };
}

async function readBack(url: string): Promise<{ status: number; text: string; etag: string } | null> {
  try {
    const r = await dav.getEvent(url);
    return { status: r.status, text: r.body, etag: r.headers.etag ?? '' };
  } catch {
    return null;
  }
}

function descriptionFor(link: string | null, note: string): string {
  return [link, note].filter(Boolean).join('\n');
}

/**
 * No calendar change for a person marked "do not contact": an invitation, a new time and a cancellation are all
 * messages Google sends them. Checked here, under every caller (a wake, a session's tool, the command line).
 */
function refuseBlocked(guests: string[], name: string): void {
  // The witness is added to a call by the programme's rule, although nothing else is ever sent to them.
  const witness = canon(settings().witness.email);
  const never = guests.find((g) => canon(g) !== witness && isProtected(g));
  if (never) throw new RelayError('protected_address', `${never} is an address Relay never writes to: nothing was created, moved or sent.`);
  const blocked = doNotContact();
  const hit = guests.map((g) => blocked.match(g)).find((h) => h !== null) ?? blocked.match('', name);
  if (hit) throw new RelayError('do_not_contact', `${hit.who} is marked "do not contact" in the founder's files. Relay makes no calendar change for this person: nothing was created, moved, cancelled or sent. You can change the entry yourself in Google Calendar.`);
}
export type BookResult = Awaited<ReturnType<typeof bookLocked>>;

/**
 * `guard` runs with the write lock held, before anything is created: a caller's own last check (it throws to stop).
 * `after` runs with the lock still held, with the result: a caller's own record of the booking, so that the next
 * booking's guard already sees it.
 */
export async function book(o: { name: string; start: string; guestEmail?: string; note?: string }, guard?: () => Promise<void>, after?: (r: BookResult) => void) {
  return withLock(WRITE_LOCK, 'the calendar', async () => {
    if (guard) await guard();
    const r = await bookLocked(o);
    if (after) after(r);
    return r;
  });
}

async function bookLocked(o: { name: string; start: string; guestEmail?: string; note?: string }) {
  const s = settings();
  const name = cleanName(o?.name);
  const t = parseStart(o?.start);
  const guest = o?.guestEmail !== undefined && o.guestEmail !== null && o.guestEmail !== '' ? cleanEmail(o.guestEmail) : null;
  if (guest && isOwnAddress(guest)) throw new RelayError('guest_not_allowed', "That address is one of your own; it is never added as a guest.");
  if (guest && guest === s.witness.email) throw new RelayError('guest_not_allowed', 'The witness is added with addWitness, not as the guest.');
  refuseBlocked(guest ? [guest] : [], name);
  const note = cleanNote(o?.note);
  const startIso = iso(t);
  const uid = bookingUid(name, startIso);
  const url = dav.eventUrl(primaryId(), uid);
  const guests = guest ? [guest] : [];
  const summary = `${TITLE} ${name}`;
  const mode = readMode();

  // A repeat of the same booking finds the event it made before and creates nothing.
  const before = await readBack(url);
  if (!before || (before.status !== 200 && before.status !== 404)) throw unreadable('the primary calendar (looking for this booking)');
  if (before.status === 200) return { ok: true, ...describeEvent(before.text), mode, already: true };

  const c = await checkAt(t);
  if (!c.free) throw new RelayError('not_free', `That time cannot be booked: ${c.reasons.join('; ')}.`);

  // A booking never starts without a Meet link it can fall back on: an event made first and deleted for want of
  // a link would already have sent its invitation. Checked the same way in watch mode, so watch tells the truth.
  const onCalendar = await linksOnCalendar();
  if (!poolCanServe(uid, onCalendar)) throw new RelayError('no_meet_link', 'No Meet link is free in the pool. Add links with poolAdd first. Nothing was created.');

  if (mode === 'watch') {
    log({ action: 'book', uid, name, start: startIso, guests, meetLink: null, mode, result: 'watch' });
    return { ok: true, mode, would: `create "${summary}" on ${c.riyadh} Riyadh for ${slots.rules().minutes} minutes${guest ? ` with guest ${guest}` : ' with no guest'}, Meet link ${s.meet === 'pool' ? 'from the pool' : "from Google, else from the pool"}`, uid, start: startIso, riyadh: c.riyadh, meetLink: null, guests };
  }
  holdIfBlocked();

  const callEnd = t + slots.rules().minutes * MIN;
  let link = s.meet === 'pool' ? await poolTake(uid, callEnd, onCalendar) : null;
  const body = ics.buildEvent({ uid, start: t, end: t + slots.rules().minutes * MIN, summary, location: link ?? undefined, description: descriptionFor(link, note) || undefined, organizer: { name: config().gmail.name, email: primaryId() }, attendees: guests.map((email) => ({ email })), stamp: clock.now() });
  const giveBack = async () => {
    if (link) await poolGiveBack(uid, link);
  };
  const put = await dav.putEvent(url, body, { create: true });
  if (put.status === 412) {
    await giveBack();
    const now = await readBack(url);
    if (now?.status === 200) return { ok: true, ...describeEvent(now.text), mode, already: true };
    throw new RelayError('calendar_write_unknown', 'The calendar says this booking already exists but it could not be read back. Run findBookings.');
  }
  if (put.status === 0) {
    const look = await readBack(url);
    if (look?.status === 404) {
      await giveBack();
      throw new RelayError('calendar_network', `The calendar did not answer the create (${put.error}); nothing was created. Booking again is safe.`);
    }
    if (look?.status !== 200) {
      log({ action: 'book', uid, name, start: startIso, guests, meetLink: link, mode, result: 'unknown' });
      throw new RelayError('calendar_write_unknown', `The calendar did not answer the create (${put.error}) and the event could not be read back. Booking again is safe: the same booking can never make a second event.`);
    }
  } else if (put.status < 200 || put.status >= 300) {
    await giveBack();
    throw new RelayError('calendar_write_failed', `The calendar refused the new event (HTTP ${put.status}). Nothing was created.`);
  }

  let meetLink = link;
  let attachedLink: string | null = null;
  if (s.meet === 'pool') {
    const after = await readBack(url);
    if (after?.status === 200) attachedLink = mainEvent(after.text).ev.conference;
  } else {
    let latest: { status: number; text: string; etag: string } | null = null;
    let conference: string | null = null;
    for (let i = 0; i < 10 && !conference; i++) {
      await clock.sleep(2000);
      latest = await readBack(url);
      if (latest?.status === 200) conference = mainEvent(latest.text).ev.conference;
    }
    if (conference) meetLink = conference;
    else {
      try {
        link = await poolTake(uid, callEnd, onCalendar);
      } catch (e) {
        const del = await dav.deleteEvent(url);
        const gone = del.status === 204 || del.status === 200 || del.status === 404;
        log({ action: 'book', uid, name, start: startIso, guests, meetLink: null, mode, result: gone ? 'deleted: no meet link' : 'no meet link, delete failed' });
        if (!gone) throw new RelayError('calendar_write_unknown', 'Google attached no Meet link within 20 s and the pool is empty; deleting the new event failed too. Cancel it with cancel().');
        throw e;
      }
      if (latest?.status !== 200) throw new RelayError('calendar_write_unknown', 'The event was created but could not be read back to add the Meet link. Check it with findBookings.');
      const edited = ics.editEvent(latest.text, { set: { LOCATION: `LOCATION:${ics.escapeText(link)}`, DESCRIPTION: `DESCRIPTION:${ics.escapeText(descriptionFor(link, note))}` } });
      const put2 = await dav.putEvent(url, edited, { etag: latest.etag || undefined });
      if (put2.status === 0 || put2.status < 200 || put2.status >= 300) {
        const check2 = await readBack(url);
        if (!(check2?.status === 200 && meetOf(mainEvent(check2.text).ev) === link)) {
          throw new RelayError('calendar_write_unknown', `The event was created but adding the Meet link failed (${put2.status === 0 ? put2.error : `HTTP ${put2.status}`}). The link stays reserved for it; book again to retry.`);
        }
      }
      meetLink = link;
    }
  }
  log({ action: 'book', uid, name, start: startIso, guests, meetLink, mode, result: 'created' });
  return { ok: true, uid, start: startIso, riyadh: slots.riyadhLabel(t), meetLink, guests, mode, ...(attachedLink ? { attachedLink } : {}) };
}

// ---- Finding and changing existing interview events ----

interface Found {
  uid: string;
  name: string;
  start: number;
  end: number;
  href: string;
  ev: ics.VEvent;
  single: boolean;
}

const norm = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();

/** Upcoming events (next 60 days) on the primary calendar whose title starts with "Interview:". */
async function upcoming(anyOrganizer = false): Promise<Found[]> {
  const now = clock.now();
  const objects = await queryCalendar(primaryId(), 'primary', now, now + 60 * DAY);
  const out: Found[] = [];
  for (const obj of objects) {
    const cal = ics.parseCalendar(obj.text);
    for (const ev of cal.events) {
      const name = callName(ev.summary);
      if (name === null) continue;
      if (ev.status === 'CANCELLED' || !ev.start?.time) continue;
      // An invitation from someone else can carry the same title: only events the founder organises are bookings.
      if (!anyOrganizer && ev.organizer && !isOwnAddress(ev.organizer)) continue;
      const start = ics.toInstant(ev.start, cal.tzOffsets);
      const end = ev.end ? ics.toInstant(ev.end, cal.tzOffsets) : start + (ics.parseDuration(ev.duration ?? '') ?? slots.rules().minutes * MIN);
      if (end <= now) continue;
      out.push({ uid: ev.uid, name, start, end, href: obj.href, ev, single: cal.events.length === 1 && !ev.rrule });
    }
  }
  return out.sort((a, b) => a.start - b.start);
}

export async function findBookings(opts: { name?: string } = {}) {
  const want = opts?.name ? norm(String(opts.name)) : '';
  const list = (await upcoming()).filter((f) => !want || norm(f.name).includes(want));
  return { ok: true, count: list.length, bookings: list.map((f) => ({ uid: f.uid, name: f.name, start: iso(f.start), riyadh: slots.riyadhLabel(f.start), meetLink: meetOf(f.ev), guests: guestsOf(f.ev) })) };
}

/**
 * How many upcoming calendar entries with the interview title involve this address, as a guest or as the
 * organiser, whoever made them and whoever else is on them. A count only: it says nothing about the entries.
 */
export async function entriesWith(email: string): Promise<number> {
  const e = canon(cleanEmail(email));
  return (await upcoming(true)).filter((f) => canon(f.ev.organizer ?? '') === e || f.ev.attendees.some((a) => canon(a.email) === e)).length;
}

export type Ref = { uid?: string; name?: string };

async function resolve(ref: Ref): Promise<Found> {
  const uid = typeof ref?.uid === 'string' ? ref.uid.trim() : '';
  const name = typeof ref?.name === 'string' ? ref.name : '';
  if (!uid && !name) throw new RelayError('bad_input', 'Name the event by uid or by name.');
  if (uid && (uid.length > 300 || BAD_CHARS.test(uid))) throw new RelayError('bad_input', 'That uid is not valid.');
  const list = await upcoming();
  const hits = uid ? list.filter((f) => f.uid === uid) : list.filter((f) => norm(f.name) === norm(name));
  if (hits.length === 0) throw new RelayError('not_found', `No upcoming interview event has that ${uid ? 'uid' : 'exact name'}.`);
  if (hits.length > 1) throw new RelayError('ambiguous', `${hits.length} upcoming interview events match; name one by uid.`);
  const f = hits[0] as Found;
  if (!f.single) throw new RelayError('not_single', 'That event is part of a recurring series; Relay does not change it.');
  return f;
}

/** The event as the server holds it now, with its ETag, read from the href the server gave. */
async function fresh(f: Found): Promise<{ url: string; text: string; etag: string; ev: ics.VEvent; tz: Record<string, number> }> {
  const url = dav.hrefUrl(f.href);
  const r = await readBack(url);
  if (!r || r.status !== 200) throw new RelayError('calendar_unreadable', `Cannot read that event back from the calendar${r ? ` (HTTP ${r.status})` : ''}. Nothing changed.`);
  const { ev, tz, count } = mainEvent(r.text);
  if (ev.uid !== f.uid || count !== 1 || ev.rrule) throw new RelayError('not_single', 'That calendar entry changed or is not one single event. Nothing changed.');
  return { url, text: r.text, etag: r.etag, ev, tz };
}

/** One PUT of an edited event. A lost answer is settled by reading the event back. */
async function writeBack(url: string, text: string, etag: string, landed: (ev: ics.VEvent) => boolean): Promise<void> {
  const put = await dav.putEvent(url, text, { etag: etag || undefined });
  if (put.status >= 200 && put.status < 300) return;
  if (put.status === 412) throw new RelayError('calendar_changed', 'The event changed on the calendar meanwhile. Nothing was written; look at it again.');
  if (put.status === 0) {
    const look = await readBack(url);
    if (look?.status === 200 && landed(mainEvent(look.text).ev)) return;
    if (look?.status === 200) throw new RelayError('calendar_network', `The calendar did not answer the change (${put.error}); it was not made. Trying again is safe.`);
    throw new RelayError('calendar_write_unknown', `The calendar did not answer the change (${put.error}) and the event could not be read back.`);
  }
  throw new RelayError('calendar_write_failed', `The calendar refused the change (HTTP ${put.status}). Nothing changed.`);
}

function dateLine(name: 'DTSTART' | 'DTEND', old: ics.IcsDate | null, ms: number): string {
  return old?.tzid === ics.RIYADH ? `${name};TZID=${ics.RIYADH}:${ics.riyadhWall(ms)}` : `${name}:${ics.utcStamp(ms)}`;
}

export async function move(ref: Ref, newStart: string) {
  return withLock(WRITE_LOCK, 'the calendar', () => moveLocked(ref, newStart));
}

async function moveLocked(ref: Ref, newStart: string) {
  const t = parseStart(newStart);
  const f = await resolve(ref);
  const cur = await fresh(f);
  const oldStart = startOf(cur.ev, cur.tz);
  const guests = guestsOf(cur.ev).map((g) => g.email);
  refuseBlocked(guests, f.name);
  const meetLink = meetOf(cur.ev);
  const base = { uid: f.uid, name: f.name, from: iso(oldStart), start: iso(t), riyadh: slots.riyadhLabel(t), meetLink, guests };
  if (t === oldStart) return { ok: true, ...base, mode: readMode(), already: true };
  const c = await checkAt(t, { uid: f.uid, start: f.start, end: f.end });
  if (!c.free) throw new RelayError('not_free', `That time cannot be booked: ${c.reasons.join('; ')}.`);
  const mode = readMode();
  if (mode === 'watch') {
    log({ action: 'move', uid: f.uid, name: f.name, start: iso(t), guests, meetLink, mode, result: 'watch' });
    return { ok: true, ...base, mode, would: `move "${TITLE} ${f.name}" from ${slots.riyadhLabel(oldStart)} to ${c.riyadh} Riyadh${guests.length ? ' (Google tells the guests)' : ''}` };
  }
  holdIfBlocked();
  const end = t + slots.rules().minutes * MIN;
  const set: Record<string, string> = { DTSTART: dateLine('DTSTART', cur.ev.start, t), SEQUENCE: `SEQUENCE:${cur.ev.sequence + 1}` };
  if (cur.ev.duration && !cur.ev.end) set.DURATION = `DURATION:PT${slots.rules().minutes}M`;
  else set.DTEND = dateLine('DTEND', cur.ev.end, end);
  const edited = ics.editEvent(cur.text, { set });
  await writeBack(cur.url, edited, cur.etag, (ev) => (ev.start ? ics.toInstant(ev.start) === t : false));
  // The pool's dates follow the call. If this fails the link is still safe: poolTake skips links on upcoming calls.
  await poolHold(f.uid, meetLink, end).catch(() => undefined);
  log({ action: 'move', uid: f.uid, name: f.name, start: iso(t), guests, meetLink, mode, result: 'moved' });
  return { ok: true, ...base, mode };
}

export async function cancel(ref: Ref) {
  const f = await resolve(ref);
  const guests = guestsOf(f.ev).map((g) => g.email);
  refuseBlocked(guests, f.name);
  const meetLink = meetOf(f.ev);
  const base = { uid: f.uid, name: f.name, start: iso(f.start), riyadh: slots.riyadhLabel(f.start), meetLink, guests };
  const mode = readMode();
  if (mode === 'watch') {
    log({ action: 'cancel', uid: f.uid, name: f.name, start: iso(f.start), guests, meetLink, mode, result: 'watch' });
    return { ok: true, ...base, mode, would: `delete "${TITLE} ${f.name}" on ${base.riyadh} Riyadh${guests.length ? ' (Google tells the guests it is cancelled)' : ''}` };
  }
  holdIfBlocked();
  const cur = await fresh(f);
  const del = await dav.deleteEvent(cur.url, cur.etag || undefined);
  let result = 'deleted';
  if (del.status === 404) result = 'already gone';
  else if (del.status === 412) throw new RelayError('calendar_changed', 'The event changed on the calendar meanwhile. Nothing was deleted; look at it again.');
  else if (del.status === 0) {
    const look = await readBack(cur.url);
    if (look?.status === 200) throw new RelayError('calendar_network', `The calendar did not answer the delete (${del.error}); the event is still there. Trying again is safe.`);
    if (look?.status !== 404) throw new RelayError('calendar_write_unknown', `The calendar did not answer the delete (${del.error}) and the event could not be read back.`);
  } else if (del.status < 200 || del.status >= 300) throw new RelayError('calendar_write_failed', `The calendar refused the delete (HTTP ${del.status}). Nothing changed.`);
  log({ action: 'cancel', uid: f.uid, name: f.name, start: iso(f.start), guests, meetLink, mode, result });
  return { ok: true, ...base, mode, ...(result === 'already gone' ? { already: true } : {}) };
}

async function addAttendee(ref: Ref, email: string, cn: string | undefined, action: 'addGuest' | 'addWitness') {
  const s = settings();
  const f = await resolve(ref);
  const cur = await fresh(f);
  const before = guestsOf(cur.ev);
  refuseBlocked([...before.map((g) => g.email), email], f.name);
  const base = { uid: f.uid, name: f.name, start: iso(f.start), riyadh: slots.riyadhLabel(f.start), meetLink: meetOf(cur.ev) };
  if (before.some((g) => g.email === email)) return { ok: true, ...base, guests: before.map((g) => g.email), mode: readMode(), already: true };
  if (action === 'addGuest' && before.some((g) => g.email !== s.witness.email)) throw new RelayError('guest_not_allowed', 'This event already has a guest. One prospect per event.');
  const guests = [...before.map((g) => g.email), email];
  const mode = readMode();
  if (mode === 'watch') {
    log({ action, uid: f.uid, name: f.name, start: base.start, guests, meetLink: base.meetLink, mode, result: 'watch' });
    return { ok: true, ...base, guests, mode, would: `add ${email} as a guest to "${TITLE} ${f.name}" on ${base.riyadh} Riyadh (Google sends them an invitation)` };
  }
  holdIfBlocked();
  const add: string[] = [];
  if (!cur.ev.organizer) add.push(ics.organizerLine(config().gmail.name, primaryId()));
  add.push(ics.attendeeLine(email, cn));
  const edited = ics.editEvent(cur.text, { add });
  await writeBack(cur.url, edited, cur.etag, (ev) => ev.attendees.some((a) => a.email === email));
  log({ action, uid: f.uid, name: f.name, start: base.start, guests, meetLink: base.meetLink, mode, result: 'added' });
  return { ok: true, ...base, guests, mode };
}

/** Adds the prospect's address (only when the event has no other prospect yet). */
export async function addGuest(ref: Ref, email: string) {
  const e = cleanEmail(email);
  if (isOwnAddress(e)) throw new RelayError('guest_not_allowed', "That address is one of your own; it is never added as a guest.");
  if (e === settings().witness.email) throw new RelayError('guest_not_allowed', 'The witness is added with addWitness.');
  return addAttendee(ref, e, undefined, 'addGuest');
}

/** Adds the fixed witness from the settings, when not on the event yet. */
export async function addWitness(ref: Ref) {
  const w = settings().witness;
  if (!w.email) throw new RelayError('no_witness', 'No witness is set (witness.email in the kit config), so nobody can be added as one.');
  const e = cleanEmail(w.email);
  if (isOwnAddress(e)) throw new RelayError('bad_config', "The witness address is one of your own.");
  return addAttendee(ref, e, w.name, 'addWitness');
}
