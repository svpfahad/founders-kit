/**
 * Five-field cron timetables ("minute hour day-of-month month day-of-week"),
 * as the Claude app stores them. Times are in the Mac's own time zone.
 */
import { MONTH_NAMES, pad } from './time.ts';

export interface Cron {
  minutes: number[];
  hours: number[];
  days: number[];
  months: number[];
  weekdays: number[];
  /** True when the field was "*". */
  anyDay: boolean;
  anyMonth: boolean;
  anyWeekday: boolean;
  fields: [string, string, string, string, string];
}

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function parseField(field: string, min: number, max: number): number[] | null {
  const out = new Set<number>();
  for (const part of field.split(',')) {
    const m = /^(\*|\d+(?:-\d+)?)(?:\/(\d+))?$/.exec(part);
    if (!m) return null;
    const step = m[2] ? Number(m[2]) : 1;
    if (step < 1) return null;
    let from = min;
    let to = max;
    const range = m[1] as string;
    if (range !== '*') {
      const [a, b] = range.split('-');
      from = Number(a);
      to = b === undefined ? (m[2] ? max : from) : Number(b);
    }
    if (from < min || to > max || from > to) return null;
    for (let v = from; v <= to; v += step) out.add(v);
  }
  return out.size > 0 ? [...out].sort((a, b) => a - b) : null;
}

export function parseCron(expression: string): Cron | null {
  const fields = expression.trim().split(/\s+/);
  if (fields.length !== 5) return null;
  const [mi, ho, dm, mo, dw] = fields as [string, string, string, string, string];
  const minutes = parseField(mi, 0, 59);
  const hours = parseField(ho, 0, 23);
  const days = parseField(dm, 1, 31);
  const months = parseField(mo, 1, 12);
  const weekdaysRaw = parseField(dw, 0, 7);
  if (!minutes || !hours || !days || !months || !weekdaysRaw) return null;
  const weekdays = [...new Set(weekdaysRaw.map((d) => d % 7))].sort((a, b) => a - b);
  return {
    minutes,
    hours,
    days,
    months,
    weekdays,
    anyDay: dm === '*',
    anyMonth: mo === '*',
    anyWeekday: dw === '*',
    fields: [mi, ho, dm, mo, dw],
  };
}

function dayMatches(cron: Cron, date: Date): boolean {
  if (!cron.months.includes(date.getMonth() + 1)) return false;
  const byDate = cron.days.includes(date.getDate());
  const byWeekday = cron.weekdays.includes(date.getDay());
  // Cron's rule: when both day fields are set, either one is enough.
  if (!cron.anyDay && !cron.anyWeekday) return byDate || byWeekday;
  return byDate && byWeekday;
}

/** The first run strictly after `after`, or null when there is none within 400 days. */
export function nextRun(cron: Cron, after: Date): Date | null {
  const day = new Date(after.getFullYear(), after.getMonth(), after.getDate());
  for (let i = 0; i < 400; i += 1) {
    if (dayMatches(cron, day)) {
      for (const hour of cron.hours) {
        for (const minute of cron.minutes) {
          const candidate = new Date(day.getFullYear(), day.getMonth(), day.getDate(), hour, minute, 0, 0);
          if (candidate.getTime() > after.getTime()) return candidate;
        }
      }
    }
    day.setDate(day.getDate() + 1);
  }
  return null;
}

/** How many runs fall after `from` and at or before `to`, counted up to `cap`. */
export function runsBetween(cron: Cron, from: Date, to: Date, cap = 200): number {
  let n = 0;
  let cursor = from;
  while (n < cap) {
    const next = nextRun(cron, cursor);
    if (!next || next.getTime() > to.getTime()) break;
    n += 1;
    cursor = next;
  }
  return n;
}

/** Minutes between runs inside a running day, when they are evenly spaced. */
export function intervalMinutes(cron: Cron): number | null {
  if (cron.minutes.length < 2) return cron.hours.length > 1 ? 60 : null;
  const step = (cron.minutes[1] as number) - (cron.minutes[0] as number);
  for (let i = 1; i < cron.minutes.length; i += 1) {
    if ((cron.minutes[i] as number) - (cron.minutes[i - 1] as number) !== step) return null;
  }
  return 60 - (cron.minutes[cron.minutes.length - 1] as number) + (cron.minutes[0] as number) === step ? step : null;
}

function isRun(values: number[]): boolean {
  return values.every((v, i) => i === 0 || v === (values[i - 1] as number) + 1);
}

function clock(hour: number, minute: number): string {
  return `${pad(hour)}:${pad(minute)}`;
}

function weekdayText(cron: Cron): string {
  if (cron.anyWeekday || cron.weekdays.length === 7) return '';
  const names = cron.weekdays.map((d) => DAY_NAMES[d] as string);
  if (names.length > 2 && isRun(cron.weekdays)) return `${names[0]} to ${names[names.length - 1]}`;
  return names.join(', ');
}

function dateText(cron: Cron): string {
  const month = cron.anyMonth
    ? ''
    : cron.months.map((m) => MONTH_NAMES[m - 1] as string).join(', ');
  if (cron.anyDay) return month ? `in ${month}` : '';
  const days =
    cron.days.length > 2 && isRun(cron.days)
      ? `${cron.days[0]} to ${cron.days[cron.days.length - 1]}`
      : cron.days.join(', ');
  if (month) return `${days} ${month}`;
  return cron.days.length === 1 ? `day ${days} of the month` : `days ${days} of the month`;
}

/** "Every 30 min, 08:00 to 21:30" in plain words. Falls back to the expression. */
export function describeCron(expression: string | null): string {
  if (!expression) return 'No timetable';
  const cron = parseCron(expression);
  if (!cron) return expression;
  const tail = [weekdayText(cron), dateText(cron)].filter(Boolean);
  const firstHour = cron.hours[0] as number;
  const lastHour = cron.hours[cron.hours.length - 1] as number;
  const firstMinute = cron.minutes[0] as number;
  const lastMinute = cron.minutes[cron.minutes.length - 1] as number;
  const allDay = cron.hours.length === 24;
  let head: string;

  if (cron.minutes.length === 1 && cron.hours.length === 1) {
    head = tail.length === 0 ? `Daily at ${clock(firstHour, firstMinute)}` : `${clock(firstHour, firstMinute)}`;
    if (tail.length > 0) return `${tail.join(', ')} at ${head}`;
    return head;
  }
  const step = intervalMinutes(cron);
  if (cron.minutes.length === 1 && isRun(cron.hours)) {
    head = allDay
      ? `Every hour at :${pad(firstMinute)}`
      : `Every hour, ${clock(firstHour, firstMinute)} to ${clock(lastHour, firstMinute)}`;
  } else if (cron.minutes.length === 1) {
    head = `At ${cron.hours.map((h) => clock(h, firstMinute)).join(', ')}`;
  } else if (step && isRun(cron.hours)) {
    head = allDay
      ? `Every ${step} min`
      : `Every ${step} min, ${clock(firstHour, firstMinute)} to ${clock(lastHour, lastMinute)}`;
  } else {
    return expression;
  }
  return [head, ...tail].join(', ');
}
