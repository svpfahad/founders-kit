/**
 * Reads calendar.json, which the HQ Mac app writes from the Mac's own calendar, and joins it
 * with bookings.csv. Event titles, places and notes began outside HQ (invitations): they are
 * shown as plain text and never acted on.
 */
import type { CalendarFile } from '../../../shared/files.ts';
import type { CalendarStatus, Call, DayEvent, JoinTarget } from '../../../shared/types.ts';
import { PATHS, STAGE02 } from '../config.ts';
import { Cache, exists, readText, shortId, signature, SourceError } from '../lib/files.ts';
import { CALL_SERVICES, clip, findLink, plainName } from '../lib/text.ts';
import { isoOrNull, parseStamp, riyadhClock, riyadhLabel, riyadhMidnight, toIso } from '../lib/time.ts';
import { saysMissed, type Booking } from './bookings.ts';
import { cleanLine } from './feed.ts';

export const CALENDAR_MAX_BYTES = 2 * 1024 * 1024;
export const MAX_EVENTS = 2000;
/** Characters kept of an event's place, its link and its notes. */
const PLACE_MAX = 300;
const LINK_MAX = 300;
const NOTES_MAX = 2000;
const STALE_MS = 20 * 60_000;
const FIRST_WAIT_MS = 3 * 60_000;
const MIN = 60_000;

export interface CalEvent {
  id: string;
  calendarId: string;
  title: string;
  start: Date;
  end: Date;
  allDay: boolean;
  location: string;
  url: string;
  notes: string;
  status: 'confirmed' | 'tentative' | 'cancelled' | 'none';
  organizer: string;
  /** The organiser's address, or "". */
  organizerEmail: string;
  /** True when the founder made the event. False for every invitation from someone else. */
  mine: boolean;
  attendees: Array<{ name: string; email: string; status: string; me: boolean }>;
}

export interface CalendarData {
  writtenAt: Date;
  access: CalendarFile['access'];
  calendars: Array<{ id: string; title: string; account: string }>;
  events: CalEvent[];
}

export interface CalendarRead {
  /** null when there is no file, or it cannot be read. */
  data: CalendarData | null;
  /** "" when there is no file or it was read, else one plain sentence. */
  problem: string;
}

const ACCESS: readonly CalendarFile['access'][] = ['full', 'not-asked', 'denied', 'restricted', 'write-only'];
const EVENT_STATUS: readonly CalEvent['status'][] = ['confirmed', 'tentative', 'cancelled', 'none'];

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function when(value: unknown): Date | null {
  if (typeof value !== 'string') return null;
  const at = new Date(value);
  return Number.isNaN(at.getTime()) ? null : at;
}

const wholeDay = (value: unknown): Date | null => (typeof value === 'string' ? parseStamp(value.slice(0, 10)) : null);

/** Notes and places keep their line breaks as spaces: the screens show one line. */
export function parseCalendar(text: string): CalendarData {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SourceError('it is not valid JSON');
  }
  if (!isObject(raw)) throw new SourceError('it is not a JSON object');
  if (raw.version !== 1) throw new SourceError('its version is not 1');
  const writtenAt = when(raw.writtenAt);
  if (!writtenAt) throw new SourceError('it has no time of writing');
  const access = ACCESS.find((value) => value === raw.access);
  if (!access) throw new SourceError('it has no known access state');
  if (!Array.isArray(raw.events)) throw new SourceError('it has no list of events');

  const calendars: CalendarData['calendars'] = [];
  if (Array.isArray(raw.calendars)) {
    for (const item of raw.calendars.slice(0, 200)) {
      if (!isObject(item) || typeof item.id !== 'string') continue;
      calendars.push({ id: item.id, title: cleanLine(item.title, 100), account: cleanLine(item.account, 100) });
    }
  }

  const events: CalEvent[] = [];
  for (const item of raw.events.slice(0, MAX_EVENTS)) {
    if (!isObject(item)) continue;
    // An all-day event has a day and no time: the day as the Mac wrote it, whatever zone the Mac is in.
    const read = item.allDay === true ? wholeDay : when;
    const start = read(item.start);
    const end = read(item.end);
    if (!start || !end || typeof item.id !== 'string' || item.id === '') continue;
    const attendees: CalEvent['attendees'] = [];
    if (Array.isArray(item.attendees)) {
      for (const person of item.attendees.slice(0, 100)) {
        if (!isObject(person)) continue;
        attendees.push({
          name: cleanLine(person.name, 100),
          email: cleanLine(person.email, 120),
          status: typeof person.status === 'string' ? person.status : 'unknown',
          me: person.me === true,
        });
      }
    }
    events.push({
      id: cleanLine(item.id, 200),
      calendarId: typeof item.calendarId === 'string' ? item.calendarId : '',
      title: cleanLine(item.title, 200),
      start,
      end,
      allDay: item.allDay === true,
      location: cleanLine(item.location, PLACE_MAX),
      url: cleanLine(item.url, LINK_MAX),
      notes: cleanLine(item.notes, NOTES_MAX),
      status: EVENT_STATUS.find((value) => value === item.status) ?? 'none',
      organizer: cleanLine(item.organizer, 100),
      organizerEmail: cleanLine(item.organizerEmail, 120),
      // Anything but a plain true counts as someone else's event.
      mine: item.mine === true,
      attendees,
    });
  }
  return { writtenAt, access, calendars, events };
}

function reasonOf(error: unknown): string {
  if (error instanceof SourceError) {
    if (/larger than HQ reads/.test(error.plain)) return `it is larger than ${CALENDAR_MAX_BYTES / 1024 / 1024} MB`;
    if (/macOS did not let HQ read/.test(error.plain)) return 'macOS did not let HQ read it';
    return error.plain.replace(/\.$/, '');
  }
  return 'unknown error';
}

const cache = new Cache<CalendarRead>();

export function readCalendar(): CalendarRead {
  return cache.get(signature([PATHS.calendarFile]), (): CalendarRead => {
    if (!exists(PATHS.calendarFile)) return { data: null, problem: '' };
    try {
      return { data: parseCalendar(readText(PATHS.calendarFile, CALENDAR_MAX_BYTES)), problem: '' };
    } catch (error) {
      return { data: null, problem: `calendar.json cannot be read (${reasonOf(error)}). The Mac app writes it again soon.` };
    }
  });
}

let startedAt = Date.now();
/** For the tests: when this server is taken to have started. */
export function setServerStart(ms: number): void {
  startedAt = ms;
}

export const CALENDAR_OFF = "This copy of HQ's Mac app does not read the calendar.";
const CALENDAR_DENIED = 'HQ may not read your calendar. Switch it on in System Settings, Privacy & Security, Calendars.';
const CALENDAR_ASKING = 'macOS is asking whether HQ may read your calendar. Click Allow.';

export function calendarStatus(read: CalendarRead, now: Date): CalendarStatus {
  if (!read.data) {
    if (read.problem) return { state: 'waiting', message: read.problem, events: 0, readAt: null };
    if (now.getTime() - startedAt < FIRST_WAIT_MS) {
      return { state: 'waiting', message: "HQ's Mac app has not read the calendar yet.", events: 0, readAt: null };
    }
    return { state: 'off', message: CALENDAR_OFF, events: 0, readAt: null };
  }
  const { writtenAt, access, events } = read.data;
  const base = { events: events.length, readAt: toIso(writtenAt) };
  if (now.getTime() - writtenAt.getTime() > STALE_MS) {
    return { state: 'waiting', message: `The calendar was last read at ${riyadhClock(writtenAt)}.`, ...base };
  }
  if (access === 'full') return { state: 'ok', message: '', ...base };
  if (access === 'not-asked') return { state: 'waiting', message: CALENDAR_ASKING, ...base };
  return { state: 'denied', message: CALENDAR_DENIED, ...base };
}

/* ------------------------------------------------------------------ */
/* Joining the calendar with bookings.csv                              */
/* ------------------------------------------------------------------ */

const URL_IN_TEXT = /https?:\/\/[^\s<>"')\]]+/gi;

/** host and path, lower case, no query, no end slash. null when it is not a link. */
function urlKey(raw: string): string | null {
  try {
    const url = new URL(raw.replace(/[.,;:!?]+$/, ''));
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    return `${url.hostname}${url.pathname}`.toLowerCase().replace(/\/+$/, '');
  } catch {
    return null;
  }
}

function linksIn(...texts: string[]): string[] {
  return texts.flatMap((text) => [...text.matchAll(URL_IN_TEXT)].map((match) => match[0]));
}

function eventKeys(event: CalEvent): Set<string> {
  const keys = new Set<string>();
  for (const link of linksIn(event.url, event.location, event.notes)) {
    const key = urlKey(link);
    if (key) keys.add(key);
  }
  return keys;
}

function bookingKeys(call: Call): Set<string> {
  const keys = new Set<string>();
  for (const target of [call.join, call.backup]) {
    if (target.kind !== 'link') continue;
    const key = urlKey(target.url);
    if (key) keys.add(key);
  }
  return keys;
}

/**
 * The last word of a name, without any part in brackets, when it has four letters or more:
 * "Whitfield" from "Prof. Dana Whitfield", "Al-Sabri" from "Dr. Omar Al-Sabri (Test University)".
 */
export function lastName(person: string): string | null {
  const word =
    person
      .replace(/\([^)]*\)?/g, ' ')
      .trim()
      .split(/\s+/)
      .pop()
      ?.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '') ?? '';
  return (word.match(/\p{L}/gu)?.length ?? 0) >= 4 ? word : null;
}

/** The name as a whole word, in any letter case: the characters next to it are not letters. */
export function mentions(text: string, name: string): boolean {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<!\\p{L})${escaped}(?!\\p{L})`, 'iu').test(text);
}

/** Words that are no part of a name: titles, and the small words between names. */
const NOT_A_NAME = new Set([
  ...['dr', 'prof', 'professor', 'eng', 'engr', 'mr', 'mrs', 'ms', 'miss', 'sir', 'sheikh'],
  ...['al', 'el', 'bin', 'ibn', 'bint', 'abu', 'ben', 'van', 'von', 'de', 'da', 'del', 'di', 'la', 'le', 'du'],
]);

/**
 * True when the text names this one person: their last name and one more of their names, each as
 * a whole word. A last name alone is shared by families and by strangers, so it is not enough.
 * Someone with a single name needs only that one.
 */
export function namesInFull(text: string, person: string): boolean {
  const last = lastName(person);
  if (last === null || !mentions(text, last)) return false;
  const others = person
    .replace(/\([^)]*\)?/g, ' ')
    .trim()
    .split(/\s+/)
    .slice(0, -1)
    .map((word) => word.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, ''))
    .filter((word) => (word.match(/\p{L}/gu)?.length ?? 0) >= 2 && !NOT_A_NAME.has(word.toLowerCase()));
  return others.length === 0 || others.some((word) => mentions(text, word));
}

/**
 * The words of a person's name in lower case, without titles, the small words between names and
 * anything in brackets: "omar", "sabri" from "Dr. Omar Al-Sabri (Test University)".
 */
export function nameWords(name: string): string[] {
  return name
    .replace(/\([^)]*\)?/g, ' ')
    .split(/[\s\-\u2010-\u2015]+/)
    .map((word) => word.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '').toLowerCase())
    .filter((word) => word !== '' && !NOT_A_NAME.has(word));
}

/** Plain order of two strings by their characters, the same on every Mac and in every language setting. */
function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The end of an event, or half an hour after its start when it has none. */
function endOf(event: CalEvent): Date {
  return event.end.getTime() > event.start.getTime() ? event.end : new Date(event.start.getTime() + STAGE02.callMinutes * MIN);
}

const INTERVIEW_TITLE = /\binterview\b/i;
const NAME_WINDOW_MS = 14 * 86_400_000;
const MOVED_MS = 5 * MIN;

/**
 * The first link to a call service HQ knows in an event's own fields, else its place in words.
 * An event's text can come from anyone who sends an invitation, so no other link in it is ever
 * put behind a Join button.
 */
function joinOf(event: CalEvent): JoinTarget {
  for (const raw of linksIn(event.url, event.location, event.notes)) {
    const link = findLink(raw);
    if (link && CALL_SERVICES.has(link.label) && link.url.startsWith('https:')) {
      return { kind: 'link', url: link.url, host: link.host, label: link.label };
    }
  }
  const place = event.location.replace(URL_IN_TEXT, '').trim();
  return place ? { kind: 'place', text: clip(place, 120) } : { kind: 'none' };
}

/** The part of a meeting's link that carries its passcode, by service. */
const PASSCODE_PART: Readonly<Record<string, string>> = { Zoom: 'pwd', Teams: 'p' };
const PASSCODE = /^[A-Za-z0-9._~-]{4,200}$/;

/**
 * The call's own link with the meeting's passcode in it, when the event that belongs to the call
 * carries the same meeting's link with one. Without it the service asks for a passcode that
 * only the invitation has. The address stays the bookings file's: nothing but the passcode is
 * taken over, so no event can send the founder to another meeting. The link is left as it is when it has
 * a passcode already, and when the event's links do not agree on one.
 */
function withPasscode(target: JoinTarget, event: CalEvent): JoinTarget {
  if (target.kind !== 'link') return target;
  const part = PASSCODE_PART[target.label];
  const key = urlKey(target.url);
  if (part === undefined || key === null) return target;
  const own = new URL(target.url);
  if (own.searchParams.has(part)) return target;
  const fields: Array<[string, number]> = [[event.url, LINK_MAX], [event.location, PLACE_MAX], [event.notes, NOTES_MAX]];
  for (const [field, max] of fields) {
    const codes = new Set<string>();
    for (const raw of linksIn(field)) {
      // Long text is cut when it is read: a link at the very end may have lost some of its passcode.
      if (field.length >= max && field.endsWith(raw)) continue;
      if (urlKey(raw) !== key) continue;
      const code = new URL(raw.replace(/[.,;:!?]+$/, '')).searchParams.get(part);
      if (code !== null) codes.add(code);
    }
    if (codes.size === 0) continue;
    const [code] = [...codes] as [string];
    if (codes.size > 1 || !PASSCODE.test(code)) return target;
    own.searchParams.set(part, code);
    return { ...target, url: own.href };
  }
  return target;
}

function statusFor(end: Date, now: Date): Call['status'] {
  return end.getTime() < now.getTime() ? 'past' : 'upcoming';
}

export interface Merged {
  bookings: Booking[];
  /** Other events of today and tomorrow, all-day first, 12 at most. */
  today: DayEvent[];
}

/**
 * Puts the Mac calendar and bookings.csv together. Pure: nothing is read or written here.
 *
 * Anyone can put an event on the founder's calendar by sending an invitation, with any title, time, guests
 * and links they like, and everyone ever met in the founder's own meeting room holds that room's link.
 * The founder also has other meetings with the same people and in the same room. So:
 *   - Only an event the founder made personally can change what HQ says about a call, and only when it is
 *     surely that call. At the booked time that takes the person's address among its guests, or
 *     the call's link together with the person's full name. At any other time it also takes a tie
 *     to this one call: a link no other booking uses, or an interview title.
 *   - An event at the booked time comes first. A call whose own event is still where the bookings
 *     file has it is not moved by another meeting with the same person. The same holds when the
 *     event at the booked time is only likely the call but speaks for it: an invitation the person
 *     sent, the founder's own event that carries their address or last name, or anyone's with a link that
 *     only this call uses. Then an event of the founder's own that would move or cancel the call only asks
 *     the founder to check.
 *   - A cancelled event cancels a call only at the booked time, and a live event of the founder's that is
 *     surely the call (the founder made a new one) goes before it. When the founder made a new interview with the
 *     person that is not surely this call, the cancelled one only asks the founder to check.
 *   - Every other event of the founder's own that fits (one that only names the person, or carries the
 *     call's link at the booked time) is only likely the call. It changes nothing: it adds one
 *     sentence that asks the founder to check, or nothing when it agrees.
 *   - The founder's own calendar is read first and by itself. What it says about a call (moved, cancelled,
 *     declined, or a sentence that asks the founder to check) stands whatever anyone else puts on the founder's
 *     calendar: an invitation is looked at only for a call that none of the founder's own events fits, so
 *     it can add a sentence and never take away one that the founder's own calendar gave.
 *   - For such a call, an invitation that speaks for it (sent from the person's address, or
 *     carrying a link that only this call uses) counts as the call being on the founder's calendar when it
 *     sits live at the booked time. An invitation that is cancelled there, or sits at another
 *     time, asks the founder to check. A live invitation at the booked time that carries only a link
 *     several calls use says nothing: that link names a room, everyone who was ever in the room
 *     holds it, and it does not put the call on the founder's calendar.
 *   - An invitation the founder declined is not looked at for any of this.
 *   - A call that is not over is never matched to an event that is already over, and a row with
 *     a time goes before a row without one.
 */
export function mergeCalendar(bookings: Booking[], data: CalendarData | null, now: Date): Merged {
  if (!data || data.access !== 'full') return { bookings, today: [] };
  // In one fixed order, whatever order the file has them in: when two events fit a call equally
  // well, the pick must not change from one export of the calendar to the next.
  const events = [...data.events].sort(
    (a, b) => a.start.getTime() - b.start.getTime() || compareText(a.id, b.id) || compareText(a.title, b.title) || a.end.getTime() - b.end.getTime(),
  );
  /**
   * An invitation the founder answered "no" to. Whoever sent it, and whatever address it claims to come
   * from, it does not put a call on the founder's calendar: it holds no time and speaks for no call.
   */
  const refused = (event: CalEvent): boolean => !event.mine && event.attendees.some((guest) => guest.me && guest.status === 'declined');
  const taken = new Set<number>();
  /** Events of the founder's own that are surely one call's and were not taken: no other call takes them. */
  const claimed = new Set<number>();
  const matched = new Map<number, { ei: number; sure: boolean }>();
  const gap = (booking: Booking, event: CalEvent): number =>
    booking.start ? Math.abs(event.start.getTime() - booking.start.getTime()) : 0;

  /**
   * Pairs bookings that have no event yet with free events. `rank` says how well an event fits a
   * booking in this pass (lower first), or null when it does not fit. Live events go before
   * cancelled ones, then the better fit, then rows with a time, then the pair closest in time: so
   * an event at one call's time goes to that call and not to an earlier row of the file.
   */
  const pass = (sure: boolean, whose: 'own' | 'theirs', rank: (booking: Booking, event: CalEvent) => number | null): void => {
    const pairs: Array<{ bi: number; ei: number; off: number; rank: number; unset: number; apart: number }> = [];
    bookings.forEach((booking, bi) => {
      if (matched.has(bi)) return;
      events.forEach((event, ei) => {
        // Passes 1 to 5 never look at an event that is not the founder's own, and no pass takes an event that
        // the founder's own calendar has already tied to one call.
        if (taken.has(ei) || claimed.has(ei) || event.mine !== (whose === 'own') || refused(event)) return;
        const fit = rank(booking, event);
        if (fit === null) return;
        pairs.push({ bi, ei, off: Number(event.status === 'cancelled'), rank: fit, unset: Number(booking.start === null), apart: gap(booking, event) });
      });
    });
    pairs.sort((a, b) => a.off - b.off || a.rank - b.rank || a.unset - b.unset || a.apart - b.apart || a.bi - b.bi || a.ei - b.ei);
    for (const pair of pairs) {
      if (matched.has(pair.bi) || taken.has(pair.ei)) continue;
      matched.set(pair.bi, { ei: pair.ei, sure });
      taken.add(pair.ei);
    }
  };
  const live = (event: CalEvent): boolean => event.status !== 'cancelled';
  const atBookedTime = (booking: Booking, event: CalEvent): boolean =>
    booking.start !== null && !event.allDay && gap(booking, event) < MOVED_MS;
  // An all-day event, or one weeks away, is not the call, whatever it carries. Nor is an event that
  // is already over, for a call that is not over itself or has no time yet: a call the founder is about to
  // join, or is in, is never moved into the past.
  const over = (booking: Booking): boolean =>
    booking.start !== null && booking.start.getTime() + STAGE02.callMinutes * MIN <= now.getTime();
  const elsewhere = (booking: Booking, event: CalEvent): boolean =>
    !event.allDay && gap(booking, event) <= NAME_WINDOW_MS && (over(booking) || endOf(event).getTime() > now.getTime());
  const addressOf = (booking: Booking): string => booking.email.trim().toLowerCase();
  /** The person's address is among the event's guests. */
  const invites = (booking: Booking, event: CalEvent): boolean => {
    const address = addressOf(booking);
    return address !== '' && event.attendees.some((guest) => guest.email.toLowerCase() === address);
  };
  /** The event was sent from the person's own address. */
  const sentBy = (booking: Booking, event: CalEvent): boolean => {
    const address = addressOf(booking);
    return address !== '' && event.organizerEmail.toLowerCase() === address;
  };
  /** The event carries the person's last name, in its title or among its guests. Enough to ask the founder to check, never to change a call. */
  const namesPerson = (booking: Booking, event: CalEvent): boolean => {
    const name = lastName(booking.call.person);
    return name !== null && (mentions(event.title, name) || event.attendees.some((guest) => mentions(guest.name, name)));
  };
  /**
   * The event names this one person in its title: last name and one more name. The title of the founder's own
   * event is the founder's own words. A guest's name is not: a guest can show under any name they choose.
   */
  const namesFully = (booking: Booking, event: CalEvent): boolean => namesInFull(event.title, booking.call.person);

  // A meeting link says which room, not which call: the founder's weekly meeting in the founder's own room carries the
  // same link as every call the founder holds there, and everyone the founder ever met there can send an invitation
  // with it. So a link alone never makes an event surely a call. 'own': a link only this booking
  // names. 'shared': a link several bookings name.
  const keysOf = new Map(bookings.map((booking) => [booking, bookingKeys(booking.call)]));
  const uses = new Map<string, number>();
  for (const keys of keysOf.values()) for (const key of keys) uses.set(key, (uses.get(key) ?? 0) + 1);
  const linksOf = new Map<CalEvent, Set<string>>();
  const linkTie = (booking: Booking, event: CalEvent): 'own' | 'shared' | null => {
    let links = linksOf.get(event);
    if (links === undefined) linksOf.set(event, (links = eventKeys(event)));
    let tie: 'shared' | null = null;
    for (const key of keysOf.get(booking) as Set<string>) {
      if (!links.has(key)) continue;
      if (uses.get(key) === 1) return 'own';
      tie = 'shared';
    }
    return tie;
  };

  /** The founder's own event at the booked time is surely the call: the time ties it to the call, and this ties it to the person. */
  const sureAtTime = (booking: Booking, event: CalEvent): boolean =>
    event.mine && (invites(booking, event) || (linkTie(booking, event) !== null && namesFully(booking, event)));
  /**
   * The founder's own event at another time is surely the call the founder moved. It must be tied to the person (their
   * address, or their full name) and to this one call: a link no other booking uses, or an
   * interview title together with the guest's address or the room's link. Coffee with the same
   * person, or another meeting in the same room, is neither.
   */
  const sureElsewhere = (booking: Booking, event: CalEvent): boolean => {
    if (!event.mine) return false;
    const guest = invites(booking, event);
    if (!guest && !namesFully(booking, event)) return false;
    const tie = linkTie(booking, event);
    return tie === 'own' || (INTERVIEW_TITLE.test(event.title) && (guest || tie === 'shared'));
  };

  // 1. The founder's own event, surely the call, at the booked time: the call is where the file has it.
  pass(true, 'own', (booking, event) => (live(event) && atBookedTime(booking, event) && sureAtTime(booking, event) ? 0 : null));

  // An event still sits at the booked time and speaks for the call being there, though it is not
  // surely the call: an invitation the person sent, the founder's own event that carries their address or
  // last name, or anyone's with a link that only this call uses. Then the booked time stands, and
  // an event of the founder's own that would move or cancel the call (2 and 3) only asks the founder to check. The founder's
  // weekly meeting with the same person in the same room is not the call, and neither is a
  // follow-up after a call that was held. A shared room's link alone holds nothing: the founder may have
  // moved the call and put another meeting into the slot.
  const holds = (booking: Booking, event: CalEvent): boolean =>
    live(event) &&
    !refused(event) &&
    atBookedTime(booking, event) &&
    (linkTie(booking, event) === 'own' || (event.mine ? invites(booking, event) || namesPerson(booking, event) : sentBy(booking, event)));
  // Held by an event of the founder's own: 2 and 3 leave the call alone. An invitation that holds the booked
  // time is looked at only after 3, so that it cannot change which call an event of the founder's goes to.
  const held = new Set<Booking>();
  bookings.forEach((booking, bi) => {
    if (!matched.has(bi) && events.some((event, ei) => event.mine && !taken.has(ei) && holds(booking, event))) held.add(booking);
  });
  const moves = (booking: Booking, event: CalEvent): boolean => live(event) && elsewhere(booking, event) && sureElsewhere(booking, event);
  const cancels = (booking: Booking, event: CalEvent): boolean => !live(event) && atBookedTime(booking, event) && sureAtTime(booking, event);
  /** The founder made a new interview with this person, in the founder's own words, and no call has taken it. */
  const remade = (booking: Booking): boolean =>
    events.some(
      (event, ei) =>
        !taken.has(ei) && live(event) && event.mine && elsewhere(booking, event) && INTERVIEW_TITLE.test(event.title) && namesFully(booking, event),
    );

  // 2. The founder's own event, surely the call, at another time: the founder moved it.
  pass(true, 'own', (booking, event) => (!held.has(booking) && moves(booking, event) ? 0 : null));
  const movedIn2 = new Set(matched.keys());

  // 3. The founder's own event, surely the call, cancelled at the booked time. After 2: when the founder cancelled one
  //    event and made another, the new one is the call. When the new one is not surely this call,
  //    the cancelled one waits for 5, where both only ask the founder to check.
  pass(true, 'own', (booking, event) => (!held.has(booking) && cancels(booking, event) && !remade(booking) ? 0 : null));

  // Someone else's event holds the booked time of a call that 2 or 3 just moved or cancelled: the
  // call steps back to its booked time and only asks the founder to check. The call keeps that event of the founder's,
  // so the invitation changes nothing about any other call. The event itself is set free: a
  // follow-up interview still shows as a call of its own.
  bookings.forEach((booking, bi) => {
    const match = matched.get(bi);
    if (match === undefined || !match.sure) return;
    const event = events[match.ei] as CalEvent;
    const says = live(event) ? movedIn2.has(bi) && gap(booking, event) >= MOVED_MS && moves(booking, event) : cancels(booking, event);
    if (!says || !events.some((other) => !other.mine && holds(booking, other))) return;
    matched.set(bi, { ei: match.ei, sure: false });
    taken.delete(match.ei);
    claimed.add(match.ei);
  });

  // What the founder's own calendar says otherwise about a call that an event of the founder's own holds at its booked
  // time: the event that would have moved it, else the one that would have cancelled it. Worked out
  // here, before any event is taken as only likely a call, so that no other call takes it first: an
  // event that is surely this call's is never the likely event of another call (two calls in one
  // room, one deleted and the other moved into its slot). It is not taken at all: a follow-up
  // interview still shows as a call of its own.
  const rival = new Map<number, CalEvent>();
  bookings.forEach((booking, bi) => {
    if (!held.has(booking)) return;
    const others: Array<{ event: CalEvent; ei: number }> = [];
    events.forEach((event, ei) => {
      if (taken.has(ei) || claimed.has(ei) || !(moves(booking, event) || cancels(booking, event))) return;
      others.push({ event, ei });
    });
    others.sort((a, b) => Number(!live(a.event)) - Number(!live(b.event)) || gap(booking, a.event) - gap(booking, b.event) || a.ei - b.ei);
    if (others[0]) rival.set(bi, others[0].event);
    for (const other of others) claimed.add(other.ei);
  });

  // 4. The founder's own live event at the booked time that fits, though it is not surely the call. The
  //    booking's time stands, and no meeting at another time is taken for the call.
  pass(false, 'own', (booking, event) =>
    live(event) && atBookedTime(booking, event) && (invites(booking, event) || namesPerson(booking, event) || linkTie(booking, event) !== null)
      ? 0
      : null,
  );

  // 5. The founder's own event that carries the person's address or last name; or, cancelled at the booked
  //    time, the call's link.
  pass(false, 'own', (booking, event) => {
    if (atBookedTime(booking, event)) return invites(booking, event) || namesPerson(booking, event) || linkTie(booking, event) !== null ? 0 : null;
    return elsewhere(booking, event) && (invites(booking, event) || namesPerson(booking, event)) ? 0 : null;
  });

  // Everything above is the founder's own calendar, and what it says about a call stands: no pass so far has
  // looked at an event that is not the founder's own. The passes below reach only a call that none of the founder's own
  // events fits, so nothing that anyone else puts on the founder's calendar can take a sentence of the founder's own
  // calendar away, or move one of the founder's events from one call to another.
  //
  // An invitation speaks for a call when the person's own address sent it, or when it carries a
  // link that only this call uses. A link that several calls use says which room, not which call,
  // and everyone who was ever in that room holds it.
  const speaks = (booking: Booking, event: CalEvent): boolean => sentBy(booking, event) || linkTie(booking, event) === 'own';

  // 6. A live invitation at the booked time that speaks for the call: the call is on the founder's calendar.
  pass(false, 'theirs', (booking, event) =>
    live(event) && atBookedTime(booking, event) && speaks(booking, event) ? (sentBy(booking, event) ? 0 : 1) : null,
  );

  // 7. An invitation sent from the person's own address, cancelled or at another time: it asks the founder
  //    to check.
  pass(false, 'theirs', (booking, event) =>
    (atBookedTime(booking, event) || elsewhere(booking, event)) && sentBy(booking, event) ? 0 : null,
  );

  // 8. Someone else's invitation with the call's link, cancelled at the booked time or sitting at
  //    another time: it asks the founder to check. Live at the booked time with a link that several calls
  //    use, it agrees with the booking and proves nothing, so it is left alone: the call does not
  //    count as being on the founder's calendar because of it.
  pass(false, 'theirs', (booking, event) => {
    if (linkTie(booking, event) === null) return null;
    if (atBookedTime(booking, event)) return live(event) ? null : 0;
    return elsewhere(booking, event) ? 1 : null;
  });

  /** The sentence that asks the founder to check an event that is only likely the call. Empty when the event agrees with the booking. */
  const checkNote = (booking: Booking, event: CalEvent): string => {
    const timed = !event.allDay;
    const theirs = !event.mine && sentBy(booking, event);
    const whose = event.mine ? 'Your calendar has' : theirs ? 'Their invitation on your calendar has' : "An invitation with this call's link has";
    if (event.status === 'cancelled') {
      return event.mine
        ? 'An event for this call is cancelled on your calendar. Check that the call is still on.'
        : theirs
          ? 'Their invitation for this call is cancelled on your calendar. Check that the call is still on.'
          : linkTie(booking, event) === 'shared'
            ? "An invitation with this call's link is cancelled on your calendar. More than one call uses that link, so check that this one is still on."
            : "An invitation with this call's link is cancelled on your calendar. Check that the call is still on.";
    }
    if (timed && booking.start === null) return `${whose} this call at ${riyadhLabel(event.start)}. The bookings file has no time yet.`;
    if (timed && booking.start !== null && Math.abs(event.start.getTime() - booking.start.getTime()) >= MOVED_MS) {
      return `${whose} this call at ${riyadhLabel(event.start)}. The bookings file says ${riyadhLabel(booking.start)}. Check which is right.`;
    }
    return '';
  };

  // A call that stays at its booked time while the founder's own calendar says otherwise counts too: that
  // event of the founder's own shows that the interview calendar reaches this Mac.
  const anyMatched = matched.size > 0 || rival.size > 0;
  const windowEnd = now.getTime() + 44 * 86_400_000;
  const out: Booking[] = bookings.map((booking, bi) => {
    const match = matched.get(bi);
    const other = rival.get(bi);
    if (match === undefined && other !== undefined) {
      return { ...booking, call: { ...booking.call, calendarNote: checkNote(booking, other), calendarFlag: 'check' } };
    }
    if (match === undefined) {
      // The interview calendar reaches this Mac only when some other booking is on it.
      const missing =
        anyMatched && booking.call.status === 'upcoming' && booking.start !== null && booking.start.getTime() <= windowEnd;
      return missing ? { ...booking, call: { ...booking.call, calendarNote: 'Not on your Mac calendar.', calendarFlag: 'missing' } } : booking;
    }
    const event = events[match.ei] as CalEvent;
    const timed = !event.allDay;
    const call: Call = {
      ...booking.call,
      source: 'both',
      join: withPasscode(booking.call.join, event),
      backup: withPasscode(booking.call.backup, event),
    };

    const differs = timed && booking.start !== null && Math.abs(event.start.getTime() - booking.start.getTime()) >= MOVED_MS;
    // A cancelled event cancels the call only when it sits at the booked time. One at another time
    // may be a different meeting with the same person, so it asks the founder to check.
    const sure = match.sure && !(event.status === 'cancelled' && differs);

    if (!sure) {
      // Only likely this call: the booking keeps its own time and state, and the founder is asked to check.
      // When the founder's own calendar says otherwise about a call that stays at its booked time, the founder checks that.
      call.calendarNote = checkNote(booking, other ?? event);
      call.calendarFlag = call.calendarNote === '' ? '' : 'check';
      return { ...booking, call };
    }

    let start = booking.start;
    let end = start ? new Date(start.getTime() + STAGE02.callMinutes * MIN) : null;
    let note = '';
    let flag: Call['calendarFlag'] = '';
    if (timed && (start === null || Math.abs(event.start.getTime() - start.getTime()) >= MOVED_MS)) {
      if (start !== null && event.status !== 'cancelled') {
        note = `Moved on your calendar. The bookings file still says ${riyadhLabel(start)}.`;
        flag = 'moved';
      }
      if (event.status !== 'cancelled' || start === null) {
        start = event.start;
        end = endOf(event);
      }
    } else if (timed && start !== null) {
      end = endOf(event);
    }
    if (event.status === 'cancelled') {
      note = 'Cancelled on your calendar.';
      flag = 'cancelled';
    } else if (note === '') {
      const others = event.attendees.filter((person) => !person.me);
      const only = others.length === 1 ? (others[0] as CalEvent['attendees'][number]) : null;
      if (only && only.status === 'declined') {
        note = `${plainName(only.name) ?? 'The guest'} declined the invitation.`;
        flag = 'declined';
      }
    }
    call.start = isoOrNull(start);
    call.end = isoOrNull(end);
    call.calendarNote = note;
    call.calendarFlag = flag;
    call.status = start && end ? statusFor(end, now) : 'unscheduled';
    // The notes name the day and time nobody came to. For an event the founder has moved since, that is a
    // new call. For one that was moved before nobody came, the notes name the time in the calendar.
    if (flag === 'moved') {
      if (start !== null && start.getTime() <= now.getTime() && saysMissed(booking.notes, start)) call.missed = true;
      else delete call.missed;
    }
    if (call.missed) call.status = 'past';
    return { ...booking, call, start };
  });

  // An interview that the founder put on their own calendar and bookings.csv does not have. An invitation from
  // someone else never becomes a call here, whatever its title says: it stays in the day's list below.
  const made = new Set<number>();
  let row = 10_000;
  events.forEach((event, ei) => {
    if (taken.has(ei) || event.allDay || event.status === 'cancelled' || !event.mine || !INTERVIEW_TITLE.test(event.title)) return;
    made.add(ei);
    const colon = event.title.indexOf(':');
    const after = colon >= 0 ? event.title.slice(colon + 1).trim() : '';
    const end = endOf(event);
    // Its link is never offered as "Join": an event that the bookings file does not have may have
    // been put on a shared calendar by someone else. The founder joins it from the Calendar app, where the founder
    // sees whose event it is. A place stays, as plain words.
    const found = joinOf(event);
    const join: JoinTarget = found.kind === 'link' ? { kind: 'calendar' } : found;
    out.push({
      start: event.start,
      row: row++,
      email: '',
      notes: '',
      call: {
        id: shortId('call-calendar', event.id),
        person: after || event.title,
        organisation: '',
        segment: '',
        start: toIso(event.start),
        theirTime: '',
        join,
        backup: { kind: 'none' },
        briefId: null,
        tentative: event.status === 'tentative',
        status: statusFor(end, now),
        note: '',
        checkJoin: null,
        end: toIso(end),
        source: 'calendar',
        calendarNote: found.kind === 'link' ? 'On your calendar, not in the bookings file. Join it from the Calendar app.' : 'On your calendar. Not in the bookings file.',
        calendarFlag: 'extra',
      },
    });
  });

  // 4. Everything else of today and tomorrow.
  const from = riyadhMidnight(now);
  const to = riyadhMidnight(now, 2);
  const names = new Map(data.calendars.map((calendar) => [calendar.id, calendar.title]));
  const today: DayEvent[] = events
    .filter(
      (event, ei) =>
        !taken.has(ei) &&
        !made.has(ei) &&
        event.status !== 'cancelled' &&
        event.start.getTime() < to.getTime() &&
        endOf(event).getTime() > from.getTime(),
    )
    .sort((a, b) => Number(b.allDay) - Number(a.allDay) || a.start.getTime() - b.start.getTime() || a.title.localeCompare(b.title))
    .slice(0, 12)
    .map((event) => ({
      id: event.id,
      title: event.title,
      start: toIso(event.start),
      end: event.allDay || event.end.getTime() <= event.start.getTime() ? null : toIso(event.end),
      allDay: event.allDay,
      calendar: names.get(event.calendarId) ?? '',
      location: event.location,
    }));

  return { bookings: out, today };
}
