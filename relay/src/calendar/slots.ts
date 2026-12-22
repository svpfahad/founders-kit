// The slot rules. They are the founder's standing instructions, read from the "calls" block of the settings:
// by default calls are 30 minutes, Sunday to Thursday, fully inside 09:00-22:00 Riyadh (UTC+3, no daylight
// saving), with nothing on any calendar from 30 minutes before to 30 minutes after, at least 18 hours from now
// and within the next 14 days.
import { config } from '../config.ts';
import { RelayError } from '../errors.ts';

export interface SlotRules {
  /** 0 = Sunday ... 6 = Saturday. A day not listed is never offered. */
  days: readonly number[];
  /** Minutes after Riyadh midnight: the call lies fully between the two. */
  dayStart: number;
  dayEnd: number;
  /** Length of a call, and the time that must be free before and after it. */
  minutes: number;
  buffer: number;
  leadHours: number;
  horizonDays: number;
}

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const LONG_DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function clock(value: unknown, fallback: string, key: string): number {
  const m = /^([01]?\d|2[0-4]):([0-5]\d)$/.exec(String(value ?? fallback));
  if (!m) throw new RelayError('bad_config', `calls.${key} must be a time such as "09:00".`);
  return Number(m[1]) * 60 + Number(m[2]);
}

function whole(value: unknown, fallback: number, min: number, max: number, key: string): number {
  const n = value === undefined ? fallback : Number(value);
  if (!Number.isInteger(n) || n < min || n > max) throw new RelayError('bad_config', `calls.${key} must be a whole number from ${min} to ${max}.`);
  return n;
}

export function rules(): SlotRules {
  const c = config().calls ?? {};
  const names = c.days ?? ['Sun', 'Mon', 'Tue', 'Wed', 'Thu'];
  const days = Array.isArray(names) ? names.map((d) => DAY_NAMES.indexOf(String(d))).sort((a, b) => a - b) : [];
  if (days.length === 0 || days.includes(-1)) throw new RelayError('bad_config', `calls.days must be a list of ${DAY_NAMES.join(', ')}.`);
  const r: SlotRules = {
    days,
    dayStart: clock(c.start, '09:00', 'start'),
    dayEnd: clock(c.end, '22:00', 'end'),
    minutes: whole(c.minutes, 30, 10, 120, 'minutes'),
    buffer: whole(c.gapMinutes, 30, 0, 240, 'gapMinutes'),
    leadHours: whole(c.minLeadHours, 18, 0, 168, 'minLeadHours'),
    horizonDays: whole(c.windowDays, 14, 1, 60, 'windowDays'),
  };
  if (r.dayEnd - r.dayStart < r.minutes) throw new RelayError('bad_config', 'calls.start and calls.end leave no room for one call.');
  return r;
}

/** "Sunday to Thursday" for a run of days, else the days by name. */
export function daysText(days = rules().days): string {
  const run = days.length > 2 && days.every((d, i) => i === 0 || d === (days[i - 1] as number) + 1);
  if (run) return `${LONG_DAYS[days[0] as number]} to ${LONG_DAYS[days.at(-1) as number]}`;
  return days.map((d) => LONG_DAYS[d]).join(', ');
}

const clockText = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/** "09:00-22:00" */
export function hoursText(r = rules()): string {
  return `${clockText(r.dayStart)}-${clockText(r.dayEnd)}`;
}

const MIN = 60_000;
const OFFSET = 3 * 60 * MIN;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export interface Busy {
  start: number;
  end: number;
  /** Where it came from: "primary", "personal", "shared", "bookings file". */
  source: string;
}

export interface BusyState {
  intervals: Busy[];
  /** Riyadh dates (YYYY-MM-DD) blocked whole, to the sources that blocked them. */
  allDay: Record<string, string[]>;
}

export function riyadh(ms: number): { date: string; dow: number; minutes: number; y: number; mo: number; d: number } {
  const t = new Date(ms + OFFSET);
  const y = t.getUTCFullYear();
  const mo = t.getUTCMonth() + 1;
  const d = t.getUTCDate();
  return { date: `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`, dow: t.getUTCDay(), minutes: t.getUTCHours() * 60 + t.getUTCMinutes() + t.getUTCSeconds() / 60, y, mo, d };
}

/** Riyadh wall time to an instant. */
export function riyadhInstant(y: number, mo: number, d: number, h: number, mi: number): number {
  return Date.UTC(y, mo - 1, d, h, mi) - OFFSET;
}

export function hhmm(ms: number): string {
  const t = new Date(ms + OFFSET);
  return `${String(t.getUTCHours()).padStart(2, '0')}:${String(t.getUTCMinutes()).padStart(2, '0')}`;
}

/** "Sun 14 Mar 10:00" (Riyadh). */
export function riyadhLabel(ms: number): string {
  const t = new Date(ms + OFFSET);
  return `${DAY_NAMES[t.getUTCDay()]} ${t.getUTCDate()} ${MONTHS[t.getUTCMonth()]} ${hhmm(ms)}`;
}

/** The rules that do not depend on the calendar: weekday, hours, enough notice, inside the window. */
export function ruleReasons(start: number, now: number): string[] {
  const reasons: string[] = [];
  const c = rules();
  const r = riyadh(start);
  if (!c.days.includes(r.dow)) reasons.push(`${DAY_NAMES[r.dow]} is not a call day (${daysText(c.days)} only)`);
  if (r.minutes < c.dayStart || r.minutes + c.minutes > c.dayEnd) reasons.push(`the call must lie fully inside ${hoursText(c)} Riyadh`);
  if (start < now + c.leadHours * 60 * MIN) reasons.push(`less than ${c.leadHours} hours from now`);
  if (start > now + c.horizonDays * 24 * 60 * MIN) reasons.push(`more than ${c.horizonDays} days from now`);
  return reasons;
}

/** What blocks a call at `start`: anything inside the buffer before or after it, and all-day blocks. */
export function clashReasons(start: number, state: BusyState): string[] {
  const c = rules();
  const from = start - c.buffer * MIN;
  const to = start + (c.minutes + c.buffer) * MIN;
  const reasons = new Set<string>();
  const day = riyadh(start).date;
  for (const source of state.allDay[day] ?? []) reasons.add(`the whole day is blocked by an all-day entry (${source})`);
  for (const b of state.intervals) {
    // Half-open intervals: an entry ending exactly one buffer before the call does not clash.
    const hits = b.end > b.start ? b.start < to && b.end > from : b.start > from && b.start < to;
    if (hits) reasons.add(`busy ${hhmm(b.start)}-${hhmm(b.end)} Riyadh (${b.source}); a call needs ${c.buffer} minutes free before and after`);
  }
  return [...reasons];
}

export function slotReasons(start: number, now: number, state: BusyState): string[] {
  return [...ruleReasons(start, now), ...clashReasons(start, state)];
}

/** Every half-hour start from `from` for `days` days that passes the fixed rules. */
export function candidateStarts(now: number, from: number, days: number, daysOfWeek: readonly number[] = rules().days): number[] {
  const c = rules();
  const step = 30 * MIN;
  const first = Math.ceil(Math.max(from, now + c.leadHours * 60 * MIN) / step) * step;
  const last = Math.min(from + days * 24 * 60 * MIN, now + c.horizonDays * 24 * 60 * MIN);
  const out: number[] = [];
  for (let t = first; t <= last; t += step) {
    if (!daysOfWeek.includes(riyadh(t).dow)) continue;
    if (ruleReasons(t, now).length === 0) out.push(t);
  }
  return out;
}

const bucket = (ms: number) => {
  const m = riyadh(ms).minutes;
  return m < 12 * 60 ? 0 : m < 17 * 60 ? 1 : 2; // morning, afternoon, evening
};

/**
 * Picks `count` starts spread over different days and times of day: one per day first (rotating morning,
 * afternoon, evening), then a second per day in another part of the day, never more than `perDay` on a day.
 */
export function spread(free: number[], count: number, perDay: number): number[] {
  const byDay = new Map<string, number[]>();
  for (const t of [...free].sort((a, b) => a - b)) {
    const d = riyadh(t).date;
    byDay.set(d, [...(byDay.get(d) ?? []), t]);
  }
  const days = [...byDay.keys()];
  const picked = new Map<string, number[]>();
  let total = 0;
  for (let round = 0; round < perDay && total < count; round++) {
    days.forEach((day, i) => {
      if (total >= count) return;
      const slots = byDay.get(day) as number[];
      const mine = picked.get(day) ?? [];
      if (mine.length !== round) return;
      const usedBuckets = new Set(mine.map(bucket));
      const preferred = (i + round) % 3;
      const farEnough = (t: number) => mine.every((p) => Math.abs(p - t) >= 2 * 60 * MIN);
      const choice =
        slots.find((t) => bucket(t) === preferred && !usedBuckets.has(preferred)) ??
        slots.find((t) => !usedBuckets.has(bucket(t)) && farEnough(t)) ??
        (round > 0 ? slots.find((t) => farEnough(t) && !mine.includes(t)) : slots[0]);
      if (choice === undefined) return;
      picked.set(day, [...mine, choice]);
      total++;
    });
  }
  return [...picked.values()].flat().sort((a, b) => a - b);
}

/** Overlapping or touching intervals joined, each with every source that contributed. */
export function mergeBusy(intervals: Busy[]): { start: number; end: number; sources: string[] }[] {
  const sorted = [...intervals].sort((a, b) => a.start - b.start || a.end - b.end);
  const out: { start: number; end: number; sources: string[] }[] = [];
  for (const b of sorted) {
    const last = out.at(-1);
    if (last && b.start <= last.end) {
      last.end = Math.max(last.end, b.end);
      if (!last.sources.includes(b.source)) last.sources.push(b.source);
    } else out.push({ start: b.start, end: b.end, sources: [b.source] });
  }
  return out;
}

/** Removes [start, end) from busy intervals of one source (a moved event must not clash with itself). */
export function subtract(intervals: Busy[], start: number, end: number, source: string): Busy[] {
  const out: Busy[] = [];
  for (const b of intervals) {
    if (b.source !== source || b.end <= start || b.start >= end) {
      out.push(b);
      continue;
    }
    if (b.start < start) out.push({ ...b, end: start });
    if (b.end > end) out.push({ ...b, start: end });
  }
  return out;
}
