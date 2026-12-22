// Calendar settings with their defaults. Read from the "calendar" block of relay.config.json when it is there.
// The slot rules (call days and hours, length, buffers, notice, window) come from the "calls" block: see slots.ts.
import { config } from '../config.ts';
import { RelayError } from '../errors.ts';

export interface CalendarSettings {
  /**
   * Calendars whose events block a slot. "primary" is the Gmail account's own calendar; "*" is every other
   * calendar in the account's calendar list except the ignored ones.
   */
  busyCalendars: string[];
  /** Calendars shared with free/busy access only, read through the scheduling outbox. */
  freeBusyOnly: string[];
  /** Calendar ids (exact, or an ending such as "@virtual") whose entries never count. Added to the holiday ones in DEFAULTS. */
  ignoreCalendars: string[];
  /** Calendars whose all-day events block the whole Riyadh day. */
  allDayBlocks: string[];
  /** The only extra guest ever allowed, added through addWitness. An empty address: no witness is configured. */
  witness: { email: string; name: string };
  /** Where the Meet link comes from: links made beforehand ("pool") or Google's own ("auto"). */
  meet: 'pool' | 'auto';
  /** freeSlots: how many to offer by default, and at most how many on one day. */
  count: number;
  perDay: number;
}

export const DEFAULTS: CalendarSettings = {
  busyCalendars: ['primary', '*'],
  freeBusyOnly: [],
  // The Saudi public-holidays calendar is listed with an id ending in "@virtual" and no write privilege.
  ignoreCalendars: ['@virtual', '#holiday@group.v.calendar.google.com'],
  allDayBlocks: ['primary'],
  witness: { email: '', name: '' },
  meet: 'pool',
  count: 3,
  perDay: 2,
};

export function settings(): CalendarSettings {
  const own = (config() as { calendar?: Partial<CalendarSettings> }).calendar ?? {};
  const s: CalendarSettings = { ...DEFAULTS, ...own, witness: { ...DEFAULTS.witness, ...(own.witness ?? {}) } };
  if (s.meet !== 'pool' && s.meet !== 'auto') throw new RelayError('bad_config', 'calendar.meet must be "pool" or "auto".');
  for (const key of ['busyCalendars', 'freeBusyOnly', 'ignoreCalendars', 'allDayBlocks'] as const) {
    if (!Array.isArray(s[key]) || s[key].some((v) => typeof v !== 'string' || !v)) throw new RelayError('bad_config', `calendar.${key} must be a list of calendar ids.`);
  }
  s.ignoreCalendars = [...new Set([...DEFAULTS.ignoreCalendars, ...s.ignoreCalendars])];
  s.witness.email = String(s.witness.email ?? '').trim().toLowerCase();
  s.witness.name = String(s.witness.name ?? '').trim();
  if (!Number.isInteger(s.count) || s.count < 1 || s.count > 20) s.count = DEFAULTS.count;
  if (!Number.isInteger(s.perDay) || s.perDay < 1 || s.perDay > 6) s.perDay = DEFAULTS.perDay;
  return s;
}

/** The primary calendar's id: the Gmail address. */
export function primaryId(): string {
  return config().gmail.user.toLowerCase();
}

export function isIgnored(id: string, s = settings()): boolean {
  const low = id.toLowerCase();
  return s.ignoreCalendars.some((x) => {
    const p = x.toLowerCase();
    return low === p || (p.startsWith('@') || p.startsWith('#') ? low.endsWith(p) : false);
  });
}
