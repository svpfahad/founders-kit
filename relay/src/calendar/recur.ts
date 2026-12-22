// Expands one VEVENT into the times it occupies inside a window, recurring events included. Google's CalDAV
// server ignores <c:expand> (it returns the RRULE master unexpanded), so Relay
// expands the common rules itself: FREQ DAILY/WEEKLY/MONTHLY/YEARLY with INTERVAL, COUNT, UNTIL, BYDAY,
// BYMONTHDAY, BYMONTH, WKST, plus RDATE, EXDATE and changed or cancelled instances (RECURRENCE-ID).
// Any other rule part gives "unsupported", and the caller decides what that means.
import { RIYADH, dateParts, parseDuration, toInstant, wallToInstant, type IcsDate, type VEvent } from './ics.ts';

export interface Occupancy {
  /** Timed occurrences overlapping the window, as instants (ms). */
  timed: { start: number; end: number }[];
  /** All-day occurrences: every date (YYYY-MM-DD) they cover inside the window. */
  days: string[];
}

const DAY_MS = 86_400_000;
const WEEKDAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
const SUPPORTED = new Set(['FREQ', 'INTERVAL', 'COUNT', 'UNTIL', 'BYDAY', 'BYMONTHDAY', 'BYMONTH', 'WKST']);
const MAX_STEPS = 100_000;

type Ymd = [number, number, number];

const ymdKey = ([y, m, d]: Ymd) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const compact = (ymd: Ymd) => ymdKey(ymd).replace(/-/g, '');
const dayNumber = ([y, m, d]: Ymd) => Math.floor(Date.UTC(y, m - 1, d) / DAY_MS);
const fromDayNumber = (n: number): Ymd => {
  const t = new Date(n * DAY_MS);
  return [t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate()];
};
const weekday = (ymd: Ymd) => new Date(dayNumber(ymd) * DAY_MS).getUTCDay();
const daysInMonth = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

export function dateKey(d: IcsDate): string {
  return `${d.date.slice(0, 4)}-${d.date.slice(4, 6)}-${d.date.slice(6, 8)}`;
}

interface Rule {
  freq: string;
  interval: number;
  count: number | null;
  until: IcsDate | null;
  byDay: { n: number; wd: number }[];
  byMonthDay: number[];
  byMonth: number[];
  wkst: number;
}

function parseRule(text: string): Rule | null {
  const parts: Record<string, string> = {};
  for (const kv of text.split(';')) {
    const [k, v] = kv.split('=');
    if (!k || v === undefined) return null;
    parts[k.toUpperCase()] = v.toUpperCase();
  }
  if (Object.keys(parts).some((k) => !SUPPORTED.has(k))) return null;
  const freq = parts.FREQ ?? '';
  if (!['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'].includes(freq)) return null;
  const byDay: { n: number; wd: number }[] = [];
  for (const item of (parts.BYDAY ?? '').split(',').filter(Boolean)) {
    const m = /^([+-]?\d{1,2})?(SU|MO|TU|WE|TH|FR|SA)$/.exec(item);
    if (!m) return null;
    byDay.push({ n: m[1] ? Number(m[1]) : 0, wd: WEEKDAYS.indexOf(m[2] as string) });
  }
  // Ordinal weekdays ("2TU") only make sense per month here.
  if (byDay.some((b) => b.n !== 0) && !(freq === 'MONTHLY' || (freq === 'YEARLY' && parts.BYMONTH))) return null;
  if (freq === 'YEARLY' && byDay.length > 0 && !parts.BYMONTH) return null;
  const nums = (s?: string) => (s ?? '').split(',').filter(Boolean).map(Number);
  const byMonthDay = nums(parts.BYMONTHDAY);
  const byMonth = nums(parts.BYMONTH);
  if (byMonthDay.some((n) => !Number.isInteger(n) || n === 0 || Math.abs(n) > 31) || byMonth.some((n) => !Number.isInteger(n) || n < 1 || n > 12)) return null;
  const untilRaw = parts.UNTIL;
  let until: IcsDate | null = null;
  if (untilRaw) {
    const m = /^(\d{8})(?:T(\d{6})(Z?))?$/.exec(untilRaw);
    if (!m) return null;
    until = m[2] ? { date: m[1] as string, time: m[2], utc: m[3] === 'Z' } : { date: m[1] as string };
  }
  const interval = parts.INTERVAL ? Number(parts.INTERVAL) : 1;
  const count = parts.COUNT ? Number(parts.COUNT) : null;
  if (!Number.isInteger(interval) || interval < 1 || (count !== null && (!Number.isInteger(count) || count < 1))) return null;
  const wkst = parts.WKST ? WEEKDAYS.indexOf(parts.WKST) : 1;
  if (wkst < 0) return null;
  return { freq, interval, count, until, byDay, byMonthDay, byMonth, wkst };
}

/** The days of one month the rule picks, in order. */
function monthDays(rule: Rule, y: number, m: number, baseDay: number): number[] {
  const dim = daysInMonth(y, m);
  let days: number[];
  if (rule.byMonthDay.length > 0) {
    days = rule.byMonthDay.map((n) => (n > 0 ? n : dim + n + 1)).filter((d) => d >= 1 && d <= dim);
    if (rule.byDay.length > 0) days = days.filter((d) => rule.byDay.some((b) => b.wd === weekday([y, m, d])));
  } else if (rule.byDay.length > 0) {
    days = [];
    for (const b of rule.byDay) {
      const all: number[] = [];
      for (let d = 1; d <= dim; d++) if (weekday([y, m, d]) === b.wd) all.push(d);
      if (b.n === 0) days.push(...all);
      else {
        const pick = b.n > 0 ? all[b.n - 1] : all[all.length + b.n];
        if (pick !== undefined) days.push(pick);
      }
    }
  } else days = baseDay <= dim ? [baseDay] : [];
  return [...new Set(days)].sort((a, b) => a - b);
}

/** Candidate dates in order, starting at or before the base date. */
function* candidates(rule: Rule, base: Ymd): Generator<Ymd> {
  const [y0, m0, d0] = base;
  let guard = 0;
  const monthOk = (ymd: Ymd) => rule.byMonth.length === 0 || rule.byMonth.includes(ymd[1]);
  if (rule.freq === 'DAILY') {
    for (let k = 0; ++guard < MAX_STEPS; k += rule.interval) {
      const ymd = fromDayNumber(dayNumber(base) + k);
      if (!monthOk(ymd)) continue;
      if (rule.byDay.length > 0 && !rule.byDay.some((b) => b.wd === weekday(ymd))) continue;
      if (rule.byMonthDay.length > 0 && !monthDays({ ...rule, byDay: [] }, ymd[0], ymd[1], ymd[2]).includes(ymd[2])) continue;
      yield ymd;
    }
  }
  if (rule.freq === 'WEEKLY') {
    const offset = (weekday(base) - rule.wkst + 7) % 7;
    const weekStart = dayNumber(base) - offset;
    const wds = rule.byDay.length > 0 ? rule.byDay.map((b) => b.wd) : [weekday(base)];
    const order = [...new Set(wds)].map((wd) => (wd - rule.wkst + 7) % 7).sort((a, b) => a - b);
    for (let w = 0; ++guard < MAX_STEPS; w += rule.interval) {
      for (const o of order) {
        const ymd = fromDayNumber(weekStart + w * 7 + o);
        if (monthOk(ymd)) yield ymd;
      }
    }
  }
  if (rule.freq === 'MONTHLY') {
    for (let k = 0; ++guard < MAX_STEPS; k += rule.interval) {
      const y = y0 + Math.floor((m0 - 1 + k) / 12);
      const m = ((m0 - 1 + k) % 12) + 1;
      if (!monthOk([y, m, 1])) continue;
      for (const d of monthDays(rule, y, m, d0)) yield [y, m, d];
    }
  }
  if (rule.freq === 'YEARLY') {
    const months = rule.byMonth.length > 0 ? [...rule.byMonth].sort((a, b) => a - b) : [m0];
    for (let k = 0; ++guard < MAX_STEPS && y0 + k < 10000; k += rule.interval) {
      for (const m of months) for (const d of monthDays({ ...rule, byMonth: [] }, y0 + k, m, d0)) yield [y0 + k, m, d];
    }
  }
}

/**
 * What one event occupies inside [from, to). `replaced` holds the instants (or dates) of instances that a
 * RECURRENCE-ID entry changed or cancelled; those come from the separate entries, not from the series.
 * Returns null when the repeat rule is one Relay does not expand.
 */
export function occupancy(ev: VEvent, from: number, to: number, tzOffsets: Record<string, number> = {}, replaced: Set<string> = new Set()): Occupancy | null {
  const out: Occupancy = { timed: [], days: [] };
  const base = ev.start;
  if (!base) return out;
  const allDay = !base.time;
  let lengthMs = 0;
  let lengthDays = 1;
  if (allDay) {
    if (ev.end && !ev.end.time) lengthDays = Math.max(1, dayNumber(dateParts(ev.end).slice(0, 3) as Ymd) - dayNumber(dateParts(base).slice(0, 3) as Ymd));
    else if (ev.duration) lengthDays = Math.max(1, Math.round((parseDuration(ev.duration) ?? DAY_MS) / DAY_MS));
  } else if (ev.end) lengthMs = Math.max(0, toInstant(ev.end, tzOffsets) - toInstant(base, tzOffsets));
  else if (ev.duration) lengthMs = Math.max(0, parseDuration(ev.duration) ?? 0);

  const tz = base.tzid ?? RIYADH;
  const [, , , h, mi, s] = dateParts(base);
  const instantOf = (ymd: Ymd) => (base.utc ? Date.UTC(ymd[0], ymd[1] - 1, ymd[2], h, mi, s) : wallToInstant(ymd[0], ymd[1], ymd[2], h, mi, s, tz, tzOffsets));
  const exTimed = new Set<number>();
  const exDays = new Set<string>();
  for (const x of ev.exdates) {
    if (x.time) exTimed.add(toInstant(x, tzOffsets));
    exDays.add(dateKey(x));
  }
  const fromDay = riyadhDayNumber(from);
  const toDay = riyadhDayNumber(to - 1);

  const addInstant = (start: number) => {
    if (exTimed.has(start) || replaced.has(String(start))) return;
    const end = start + lengthMs;
    if (start < to && Math.max(end, start + 1) > from) out.timed.push({ start, end });
  };
  const add = (ymd: Ymd) => {
    if (allDay) {
      if (exDays.has(ymdKey(ymd)) || replaced.has(ymdKey(ymd))) return;
      const first = dayNumber(ymd);
      for (let n = first; n < first + lengthDays; n++) if (n >= fromDay && n <= toDay) out.days.push(ymdKey(fromDayNumber(n)));
      return;
    }
    if (ev.exdates.some((x) => !x.time && dateKey(x) === ymdKey(ymd))) return;
    addInstant(instantOf(ymd));
  };

  const baseYmd = dateParts(base).slice(0, 3) as Ymd;
  if (!ev.rrule) add(baseYmd);
  else {
    const rule = parseRule(ev.rrule);
    if (!rule) return null;
    const untilKey = rule.until ? (rule.until.time ? toInstant({ ...rule.until, tzid: rule.until.utc ? undefined : tz }, tzOffsets) : null) : null;
    const baseDay = dayNumber(baseYmd);
    let produced = 0;
    let steps = 0;
    const toLimit = to + DAY_MS;
    // The start itself is always the first instance, even when it does not match the rule (RFC 5545).
    add(baseYmd);
    produced++;
    for (const ymd of rule.count !== null && produced >= rule.count ? [] : candidates(rule, baseYmd)) {
      if (++steps > MAX_STEPS) return null;
      if (dayNumber(ymd) <= baseDay) continue;
      if (rule.until) {
        if (rule.until.time ? instantOf(ymd) > (untilKey as number) : compact(ymd) > rule.until.date) break;
      }
      if (allDay ? dayNumber(ymd) > toDay + 1 : instantOf(ymd) > toLimit) break;
      add(ymd);
      produced++;
      if (rule.count !== null && produced >= rule.count) break;
    }
  }
  for (const r of ev.rdates) {
    if (allDay || !r.time) add(dateParts(r).slice(0, 3) as Ymd);
    else addInstant(toInstant(r, tzOffsets));
  }
  return out;
}

/** The Riyadh calendar day (days since 1970) an instant falls on. */
export function riyadhDayNumber(ms: number): number {
  return Math.floor((ms + 3 * 3600_000) / DAY_MS);
}
