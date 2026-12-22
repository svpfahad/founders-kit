/**
 * Time helpers. The outreach files write times in Riyadh time (UTC+3, no
 * summer time), so those are converted with a fixed offset and never with the
 * Mac's own zone. The times and days on the screens are Riyadh time too. Only the
 * Claude app's timetable runs on the Mac's own clock: see cron.ts.
 */

const RIYADH_OFFSET_HOURS = 3;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
export const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function pad(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

/** ISO 8601 with the Mac's own offset: "2027-01-05T09:00:00+03:00". */
export function toIso(d: Date): string {
  const offset = -d.getTimezoneOffset();
  const sign = offset >= 0 ? '+' : '-';
  const abs = Math.abs(offset);
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` +
    `T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}` +
    `${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
  );
}

export function isoOrNull(d: Date | null): string | null {
  return d && !Number.isNaN(d.getTime()) ? toIso(d) : null;
}

/** Today's date in Riyadh, "YYYY-MM-DD". */
export function riyadhDate(now: Date): string {
  const shifted = new Date(now.getTime() + RIYADH_OFFSET_HOURS * 3600_000);
  return `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}`;
}

/** "YYYY-MM-DD" + "HH:MM" or "HH:MM:SS" in Riyadh time. null when either part is not a real date or time. */
export function riyadhToDate(day: string, time: string): Date | null {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day.trim());
  const t = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(time.trim());
  if (!d || !t) return null;
  const [year, month, date] = [Number(d[1]), Number(d[2]), Number(d[3])];
  const [hour, minute, second] = [Number(t[1]), Number(t[2]), Number(t[3] ?? 0)];
  if (month < 1 || month > 12 || date < 1 || date > 31 || hour > 23 || minute > 59 || second > 59) return null;
  const result = new Date(Date.UTC(year, month - 1, date, hour - RIYADH_OFFSET_HOURS, minute, second));
  // Reject dates such as 31 Feb, which Date would roll over.
  const check = new Date(result.getTime() + RIYADH_OFFSET_HOURS * 3600_000);
  if (check.getUTCDate() !== date || check.getUTCMonth() !== month - 1) return null;
  return result;
}

/** "2027-01-05 09:00:00", "2027-01-05 09:00" or "2027-01-05" (Riyadh). */
export function parseStamp(value: string): Date | null {
  const m = /^(\d{4}-\d{2}-\d{2})(?:[ T](\d{1,2}:\d{2}(?::\d{2})?))?/.exec(value.trim());
  if (!m) return null;
  return riyadhToDate(m[1] as string, m[2] ?? '00:00');
}

/** Whole days from one "YYYY-MM-DD" to another. Negative when `to` is earlier. */
export function daysBetween(from: string, to: string): number {
  const a = riyadhToDate(from, '00:00');
  const b = riyadhToDate(to, '00:00');
  if (!a || !b) return 0;
  return Math.round((b.getTime() - a.getTime()) / 86_400_000);
}

export interface LooseStamp {
  /** When the note was written, if it said. */
  at: Date | null;
  /** The stamp as written, tidied: "5 Jan 2027 09:00". Empty when there was none. */
  when: string;
  /** The text without the leading stamp. */
  rest: string;
}

const MONTH_RE = 'Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec';
const LEADING_STAMP = new RegExp(
  `^(\\d{1,2}) (${MONTH_RE})[a-z]*(?: (\\d{4}))?` + // 5 Jan [2027]
    `(?:,?\\s*~?(\\d{1,2}):(\\d{2})(?:\\s*[-–]\\s*\\d{1,2}:\\d{2})?)?` + // [~]19:15[-19:30]
    `(?: Riyadh)?(?:\\s*\\([^)]{0,90}\\))?\\s*:\\s*`,
);
const INNER_STAMP = new RegExp(`\\((\\d{1,2}) (${MONTH_RE})(?: (\\d{4}))?(?:,? ~?(\\d{1,2}):(\\d{2}))?\\)`);

/**
 * The autopilot starts its notes with a stamp such as "5 Jan 09:00:" and
 * leaves the year out. The year is taken as the latest one that does not put
 * the note in the future.
 */
export function parseLooseStamp(text: string, now: Date): LooseStamp {
  const lead = LEADING_STAMP.exec(text);
  if (lead) {
    const at = resolveLoose(lead[1], lead[2], lead[3], lead[4], lead[5], now);
    const time = lead[4] ? ` ${pad(Number(lead[4]))}:${lead[5]}` : '';
    const year = at ? ` ${at.year}` : lead[3] ? ` ${lead[3]}` : '';
    return { at: at?.date ?? null, when: `${Number(lead[1])} ${lead[2]}${year}${time}`, rest: text.slice(lead[0].length) };
  }
  const inner = INNER_STAMP.exec(text.slice(0, 48));
  if (inner) {
    const at = resolveLoose(inner[1], inner[2], inner[3], inner[4], inner[5], now);
    return { at: at?.date ?? null, when: '', rest: text };
  }
  return { at: null, when: '', rest: text };
}

function resolveLoose(
  dayText: string | undefined,
  monthText: string | undefined,
  yearText: string | undefined,
  hourText: string | undefined,
  minuteText: string | undefined,
  now: Date,
): { date: Date; year: number } | null {
  const month = MONTHS.indexOf((monthText ?? '').toLowerCase().slice(0, 3));
  const day = Number(dayText);
  if (month < 0 || !day) return null;
  const time = `${pad(Number(hourText ?? 0))}:${minuteText ?? '00'}`;
  const thisYear = Number(riyadhDate(now).slice(0, 4));
  const years = yearText ? [Number(yearText)] : [thisYear + 1, thisYear, thisYear - 1];
  const latestAllowed = now.getTime() + 36 * 3600_000;
  for (const year of years) {
    const date = riyadhToDate(`${year}-${pad(month + 1)}-${pad(day)}`, time);
    if (!date) continue;
    if (yearText || date.getTime() <= latestAllowed) return { date, year };
  }
  return null;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** "Tue 5 Jan" for a "YYYY-MM-DD" day. The day as written when it is not a real date. */
export function dayLabel(day: string): string {
  const noon = riyadhToDate(day, '12:00');
  if (!noon) return day;
  const shifted = new Date(noon.getTime() + RIYADH_OFFSET_HOURS * 3600_000);
  return `${WEEKDAYS[shifted.getUTCDay()]} ${shifted.getUTCDate()} ${MONTH_NAMES[shifted.getUTCMonth()]}`;
}

/** "13:00" in Riyadh time. */
export function riyadhClock(date: Date): string {
  const shifted = new Date(date.getTime() + RIYADH_OFFSET_HOURS * 3600_000);
  return `${pad(shifted.getUTCHours())}:${pad(shifted.getUTCMinutes())}`;
}

/** The start of the day in Riyadh that `date` is in, or of one some days later. */
export function riyadhMidnight(date: Date, plusDays = 0): Date {
  return riyadhToDate(riyadhDate(new Date(date.getTime() + plusDays * 86_400_000)), '00:00') as Date;
}

/** "20270105-090000" in Riyadh time, for the names of backups. */
export function riyadhFileStamp(date: Date): string {
  const shifted = new Date(date.getTime() + RIYADH_OFFSET_HOURS * 3600_000).toISOString();
  return `${shifted.slice(0, 10).replaceAll('-', '')}-${shifted.slice(11, 19).replaceAll(':', '')}`;
}

/** "2027-01-05 09:00" in Riyadh time, the form the autopilot writes its own times in. */
export function riyadhStampOf(date: Date): string {
  return `${riyadhDate(date)} ${riyadhClock(date)}`;
}

/** "Tue 5 Jan 09:00" in Riyadh time. */
export function riyadhLabel(date: Date): string {
  return `${dayLabel(riyadhDate(date))} ${riyadhClock(date)}`;
}
