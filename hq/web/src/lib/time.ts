import { useEffect, useState } from 'react';
import type { Iso } from '../../../shared/types.ts';

/* The clock. Demo mode moves it to the made-up "now" of the demo data. */
let offsetMs = 0;
const clockListeners = new Set<() => void>();

export function setClock(nowIso: Iso): void {
  const target = Date.parse(nowIso);
  if (Number.isFinite(target)) {
    offsetMs = target - Date.now();
    clockListeners.forEach((fn) => fn());
  }
}

export function nowMs(): number {
  return Date.now() + offsetMs;
}

/** Re-renders every `everyMs` (30 s by default) so ages and countdowns stay true. */
export function useNow(everyMs = 30_000): number {
  const [now, setNow] = useState(nowMs);
  useEffect(() => {
    const tick = () => setNow(nowMs());
    const id = window.setInterval(tick, everyMs);
    clockListeners.add(tick);
    return () => {
      window.clearInterval(id);
      clockListeners.delete(tick);
    };
  }, [everyMs]);
  return now;
}

export function ms(iso: Iso | null | undefined): number | null {
  if (!iso) return null;
  const v = Date.parse(iso);
  return Number.isFinite(v) ? v : null;
}

const DAY = 86_400_000;
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const WEEKDAYS_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function pad(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

/** Riyadh time, whatever zone the Mac is in: read with the getUTC functions. The kit's files, the calls and the pauses all go by it. */
const RIYADH = 3 * 3_600_000;
const inRiyadh = (v: number): Date => new Date(v + RIYADH);

/** "14:00" */
export function hhmm(iso: Iso | null | undefined): string {
  const v = ms(iso);
  if (v == null) return '';
  const d = inRiyadh(v);
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

/** "Mon" */
export function weekday(iso: Iso | null | undefined): string {
  const v = ms(iso);
  return v == null ? '' : (WEEKDAYS[inRiyadh(v).getUTCDay()] ?? '');
}

/** "Mon 21 Dec" */
export function dayDate(iso: Iso | number | null | undefined): string {
  const v = typeof iso === 'number' ? iso : ms(iso);
  if (v == null) return '';
  const d = inRiyadh(v);
  return `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

/** "Wed 31 Mar" from "YYYY-MM-DD" */
export function ymdLabel(ymd: string | null | undefined): string {
  if (!ymd) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) return ymd;
  return dayDate(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
}

export function startOfDay(v: number): number {
  return Math.floor((v + RIYADH) / DAY) * DAY - RIYADH;
}

/** Whole calendar days from now's day to iso's day. */
export function dayDiff(iso: Iso | null | undefined, now: number): number | null {
  const v = ms(iso);
  if (v == null) return null;
  return Math.round((startOfDay(v) - startOfDay(now)) / DAY);
}

/** For lists of past items: "11:02" today, "Sat" this week, "14 Dec" before. */
export function listStamp(iso: Iso | null | undefined, now: number): string {
  const v = ms(iso);
  if (v == null) return '';
  const dd = dayDiff(iso, now);
  if (dd === 0) return hhmm(iso);
  if (dd != null && dd > -7 && dd < 0) return weekday(iso);
  const d = inRiyadh(v);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

/** Elapsed time: "8 min", "5 h", "1 d". Under a minute: "now". */
export function age(iso: Iso | null | undefined, now: number): string {
  const v = ms(iso);
  if (v == null) return '';
  const mins = Math.floor((now - v) / 60_000);
  if (mins < 1) return 'now';
  if (mins < 60) return `${mins} min`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} h`;
  return `${Math.floor(hours / 24)} d`;
}

/** Time to go: "in 42 min", "in 21 h", "in 3 d". Started: "started 4 min ago". */
export function until(iso: Iso | null | undefined, now: number): string {
  const v = ms(iso);
  if (v == null) return '';
  const diff = v - now;
  if (diff <= 0) {
    const mins = Math.floor(-diff / 60_000);
    return mins < 1 ? 'now' : `started ${age(iso, now)} ago`;
  }
  const mins = Math.ceil(diff / 60_000);
  if (mins < 60) return `in ${mins} min`;
  const hours = Math.round(mins / 60);
  if (hours < 48) return `in ${hours} h`;
  return `in ${Math.round(hours / 24)} d`;
}

export function minutesUntil(iso: Iso | null | undefined, now: number): number | null {
  const v = ms(iso);
  return v == null ? null : (v - now) / 60_000;
}

/** "9,999" */
export function num(n: number): string {
  return n.toLocaleString('en-US');
}

/** "1 call", "3 calls" */
export function plural(n: number, one: string, many: string): string {
  return `${num(n)} ${n === 1 ? one : many}`;
}

/** "Monday 21 December" */
export function longDate(v: number): string {
  const d = inRiyadh(v);
  return `${WEEKDAYS_LONG[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS_LONG[d.getUTCMonth()]}`;
}

/** "Today", "Yesterday", "Tomorrow", else "Sat 19 Dec". For group headings. */
export function dayName(iso: Iso | null | undefined, now: number): string {
  const dd = dayDiff(iso, now);
  if (dd === null) return '';
  if (dd === 0) return 'Today';
  if (dd === -1) return 'Yesterday';
  if (dd === 1) return 'Tomorrow';
  return dayDate(iso);
}

/** For a time column: "" today, "Tue" within a week, "8 Jan" after. */
export function dayTag(iso: Iso | null | undefined, now: number): string {
  const v = ms(iso);
  const dd = dayDiff(iso, now);
  if (v == null || dd == null || dd === 0) return '';
  if (dd === 1) return 'Tomorrow';
  if (dd === -1) return 'Yesterday';
  if (dd > 1 && dd < 7) return weekday(iso);
  const d = inRiyadh(v);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

/** A call's countdown: "in 42 min", "in 1 h 52 min", "now" while it runs, "ended" after. */
export function countdown(start: Iso | null, end: Iso | null, now: number): string {
  const s = ms(start);
  if (s == null) return 'No time yet';
  const e = ms(end) ?? s + 30 * 60_000;
  if (now >= s && now < e) return 'now';
  if (now >= e) return 'ended';
  const mins = Math.ceil((s - now) / 60_000);
  if (mins < 60) return `in ${mins} min`;
  if (mins < 24 * 60) {
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return m === 0 ? `in ${h} h` : `in ${h} h ${m} min`;
  }
  const dd = dayDiff(start, now) ?? 2;
  return dd === 1 ? 'tomorrow' : `in ${dd} days`;
}

/** "07:23" today, "Tue 07:23" this week, "8 Jan 07:23" after. */
export function stamp(iso: Iso | null | undefined, now: number): string {
  const tag = dayTag(iso, now);
  const t = hhmm(iso);
  return tag ? `${tag} ${t}` : t;
}
