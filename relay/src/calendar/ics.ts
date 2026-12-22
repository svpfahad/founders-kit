// iCalendar (RFC 5545) handling for the calendar module: build one VEVENT, read VEVENTs, convert their times,
// and edit an existing event at the text level so every line Relay does not touch stays byte-for-byte.
import { RelayError } from '../errors.ts';

export const RIYADH = 'Asia/Riyadh';

// ---- Text values and lines ----

export function escapeText(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r\n|\r|\n/g, '\\n');
}

export function unescapeText(value: string): string {
  return value.replace(/\\([\\;,nN])/g, (_, c: string) => (c === 'n' || c === 'N' ? '\n' : c));
}

/** Folds one content line to at most 75 octets per physical line (continuations start with one space). */
export function fold(line: string, eol = '\r\n'): string {
  const out: string[] = [];
  let current = '';
  let bytes = 0;
  for (const ch of line) {
    const size = Buffer.byteLength(ch, 'utf8');
    const limit = out.length === 0 ? 75 : 74; // a continuation's leading space counts
    if (bytes + size > limit) {
      out.push(current);
      current = '';
      bytes = 0;
    }
    current += ch;
    bytes += size;
  }
  out.push(current);
  return out.join(`${eol} `);
}

/** Joins folded lines back into content lines. */
export function unfold(text: string): string[] {
  return text.replace(/\r\n|\r/g, '\n').replace(/\n[ \t]/g, '').split('\n');
}

export interface Prop {
  name: string;
  params: Record<string, string>;
  value: string;
}

/** Splits "NAME;P=v;Q="a:b":value" (parameter values may be quoted and hold ":" or ";"). */
export function parseLine(line: string): Prop | null {
  let i = 0;
  while (i < line.length && line[i] !== ';' && line[i] !== ':') i++;
  const name = line.slice(0, i).toUpperCase();
  if (!name || i >= line.length) return null;
  const params: Record<string, string> = {};
  while (line[i] === ';') {
    i++;
    const eq = line.indexOf('=', i);
    if (eq < 0) return null;
    const key = line.slice(i, eq).toUpperCase();
    i = eq + 1;
    let value = '';
    for (;;) {
      if (line[i] === '"') {
        const close = line.indexOf('"', i + 1);
        if (close < 0) return null;
        value += line.slice(i + 1, close);
        i = close + 1;
      } else {
        const start = i;
        while (i < line.length && line[i] !== ',' && line[i] !== ';' && line[i] !== ':') i++;
        value += line.slice(start, i);
      }
      if (line[i] === ',') {
        value += ',';
        i++;
        continue;
      }
      break;
    }
    params[key] = value;
  }
  if (line[i] !== ':') return null;
  return { name, params, value: line.slice(i + 1) };
}

// ---- Dates ----

/** A DTSTART-like value. No time means an all-day date. No utc and no tzid means floating (read as Riyadh). */
export interface IcsDate {
  date: string; // YYYYMMDD
  time?: string; // HHMMSS
  utc?: boolean;
  tzid?: string;
}

export function parseDate(value: string, params: Record<string, string> = {}): IcsDate | null {
  const m = /^(\d{8})(?:T(\d{6})(Z?))?$/.exec(value.trim());
  if (!m) return null;
  if (!m[2]) return { date: m[1] as string };
  const out: IcsDate = { date: m[1] as string, time: m[2] };
  if (m[3]) out.utc = true;
  else if (params.TZID) out.tzid = params.TZID;
  return out;
}

export function parseDateList(prop: Prop): IcsDate[] {
  return prop.value
    .split(',')
    .map((v) => parseDate(v, prop.params))
    .filter((d): d is IcsDate => d !== null);
}

const formatters = new Map<string, Intl.DateTimeFormat | null>();

function formatter(tz: string): Intl.DateTimeFormat | null {
  if (!formatters.has(tz)) {
    try {
      formatters.set(tz, new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }));
    } catch {
      formatters.set(tz, null);
    }
  }
  return formatters.get(tz) ?? null;
}

/** Minutes the zone is ahead of UTC at that instant, or null when the zone name is unknown. */
export function zoneOffset(ms: number, tz: string): number | null {
  const f = formatter(tz);
  if (!f) return null;
  const parts: Record<string, number> = {};
  for (const p of f.formatToParts(new Date(Math.floor(ms / 1000) * 1000))) if (p.type !== 'literal') parts[p.type] = Number(p.value);
  const asUtc = Date.UTC(parts.year as number, (parts.month as number) - 1, parts.day as number, parts.hour as number, parts.minute as number, parts.second as number);
  return Math.round((asUtc - Math.floor(ms / 1000) * 1000) / 60000);
}

/** Wall-clock time in a zone to an instant. `fallback` holds offsets read from the file's own VTIMEZONE blocks. */
export function wallToInstant(y: number, mo: number, d: number, h: number, mi: number, s: number, tz: string, fallback: Record<string, number> = {}): number {
  const guess = Date.UTC(y, mo - 1, d, h, mi, s);
  const first = zoneOffset(guess, tz);
  if (first === null) {
    const off = fallback[tz];
    if (off === undefined) throw new RelayError('calendar_unreadable', `An event uses a time zone Relay does not know (${tz.slice(0, 40)}).`);
    return guess - off * 60000;
  }
  let t = guess - first * 60000;
  const second = zoneOffset(t, tz);
  if (second !== null && second !== first) t = guess - second * 60000;
  return t;
}

export function dateParts(d: IcsDate): [number, number, number, number, number, number] {
  const t = d.time ?? '000000';
  return [Number(d.date.slice(0, 4)), Number(d.date.slice(4, 6)), Number(d.date.slice(6, 8)), Number(t.slice(0, 2)), Number(t.slice(2, 4)), Number(t.slice(4, 6))];
}

/** The instant of a timed value (an all-day value gives Riyadh midnight of that date). */
export function toInstant(d: IcsDate, fallback: Record<string, number> = {}): number {
  const [y, mo, day, h, mi, s] = dateParts(d);
  if (d.utc) return Date.UTC(y, mo - 1, day, h, mi, s);
  return wallToInstant(y, mo, day, h, mi, s, d.tzid ?? RIYADH, fallback);
}

export function utcStamp(ms: number | Date): string {
  return new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
}

/** "20270314T100000" Riyadh wall time. */
export function riyadhWall(ms: number): string {
  return utcStamp(ms + 3 * 3600_000).replace(/Z$/, '');
}

/** "P1D", "PT30M", "P1DT2H", "-PT15M" to milliseconds (weeks and days as fixed lengths). */
export function parseDuration(value: string): number | null {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(value.trim());
  if (!m) return null;
  const ms = (((Number(m[2] ?? 0) * 7 + Number(m[3] ?? 0)) * 24 + Number(m[4] ?? 0)) * 60 + Number(m[5] ?? 0)) * 60_000 + Number(m[6] ?? 0) * 1000;
  return m[1] === '-' ? -ms : ms;
}

// ---- Reading ----

export interface Attendee {
  email: string;
  status: string;
  cn: string;
}

export interface VEvent {
  uid: string;
  summary: string;
  status: string;
  transp: string;
  start: IcsDate | null;
  end: IcsDate | null;
  duration: string | null;
  rrule: string | null;
  rdates: IcsDate[];
  exdates: IcsDate[];
  recurrenceId: IcsDate | null;
  attendees: Attendee[];
  organizer: string | null;
  conference: string | null;
  location: string;
  description: string;
  sequence: number;
}

export interface Calendar {
  events: VEvent[];
  /** TZID to its standard offset in minutes, from VTIMEZONE blocks (used only when the zone name is unknown). */
  tzOffsets: Record<string, number>;
}

function mailto(value: string): string {
  return value.replace(/^mailto:/i, '').trim().toLowerCase();
}

export function parseCalendar(text: string): Calendar {
  const events: VEvent[] = [];
  const tzOffsets: Record<string, number> = {};
  const stack: string[] = [];
  let ev: VEvent | null = null;
  let tzid = '';
  for (const line of unfold(text)) {
    const p = parseLine(line);
    if (!p) continue;
    if (p.name === 'BEGIN') {
      const comp = p.value.trim().toUpperCase();
      stack.push(comp);
      if (comp === 'VEVENT' && stack.length === 2) {
        ev = { uid: '', summary: '', status: '', transp: '', start: null, end: null, duration: null, rrule: null, rdates: [], exdates: [], recurrenceId: null, attendees: [], organizer: null, conference: null, location: '', description: '', sequence: 0 };
      }
      if (comp === 'VTIMEZONE') tzid = '';
      continue;
    }
    if (p.name === 'END') {
      const comp = stack.pop();
      if (comp === 'VEVENT' && ev && stack.length === 1) {
        events.push(ev);
        ev = null;
      }
      continue;
    }
    const where = stack.at(-1);
    if (where === 'VTIMEZONE' && p.name === 'TZID') tzid = p.value.trim();
    if ((where === 'STANDARD' || where === 'DAYLIGHT') && p.name === 'TZOFFSETTO' && tzid) {
      const m = /^([+-])(\d{2})(\d{2})/.exec(p.value.trim());
      if (m && (where === 'STANDARD' || tzOffsets[tzid] === undefined)) tzOffsets[tzid] = (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3]));
    }
    if (!ev || where !== 'VEVENT') continue;
    switch (p.name) {
      case 'UID':
        ev.uid = p.value.trim();
        break;
      case 'SUMMARY':
        ev.summary = unescapeText(p.value);
        break;
      case 'STATUS':
        ev.status = p.value.trim().toUpperCase();
        break;
      case 'TRANSP':
        ev.transp = p.value.trim().toUpperCase();
        break;
      case 'DTSTART':
        ev.start = parseDate(p.value, p.params);
        break;
      case 'DTEND':
        ev.end = parseDate(p.value, p.params);
        break;
      case 'DURATION':
        ev.duration = p.value.trim();
        break;
      case 'RRULE':
        ev.rrule = p.value.trim();
        break;
      case 'RDATE':
        if ((p.params.VALUE ?? '').toUpperCase() === 'PERIOD') ev.rrule = ev.rrule ?? 'UNSUPPORTED=RDATE-PERIOD';
        else ev.rdates.push(...parseDateList(p));
        break;
      case 'EXDATE':
        ev.exdates.push(...parseDateList(p));
        break;
      case 'RECURRENCE-ID':
        ev.recurrenceId = parseDate(p.value, p.params);
        break;
      case 'ATTENDEE':
        ev.attendees.push({ email: mailto(p.value), status: (p.params.PARTSTAT ?? 'NEEDS-ACTION').toUpperCase(), cn: p.params.CN ?? '' });
        break;
      case 'ORGANIZER':
        ev.organizer = mailto(p.value);
        break;
      case 'X-GOOGLE-CONFERENCE':
        ev.conference = p.value.trim();
        break;
      case 'LOCATION':
        ev.location = unescapeText(p.value);
        break;
      case 'DESCRIPTION':
        ev.description = unescapeText(p.value);
        break;
      case 'SEQUENCE':
        ev.sequence = Number(p.value.trim()) || 0;
        break;
    }
  }
  return { events, tzOffsets };
}

// ---- Building ----

export interface NewEvent {
  uid: string;
  start: number;
  end: number;
  summary: string;
  location?: string;
  description?: string;
  organizer?: { name: string; email: string };
  attendees: { email: string; cn?: string }[];
  stamp: number;
}

/** A parameter value, quoted when it holds a character that would end it. */
function param(value: string): string {
  const clean = value.replace(/["\r\n]/g, '');
  return /[;:,]/.test(clean) ? `"${clean}"` : clean;
}

export function attendeeLine(email: string, cn?: string): string {
  return `ATTENDEE${cn ? `;CN=${param(cn)}` : ''};CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:${email}`;
}

export function organizerLine(name: string, email: string): string {
  return `ORGANIZER;CN=${param(name)}:mailto:${email}`;
}

export function buildEvent(e: NewEvent): string {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Relay//calendar//EN', 'CALSCALE:GREGORIAN', 'BEGIN:VEVENT', `UID:${e.uid}`, `DTSTAMP:${utcStamp(e.stamp)}`, `DTSTART:${utcStamp(e.start)}`, `DTEND:${utcStamp(e.end)}`, `SUMMARY:${escapeText(e.summary)}`];
  if (e.location) lines.push(`LOCATION:${escapeText(e.location)}`);
  if (e.description) lines.push(`DESCRIPTION:${escapeText(e.description)}`);
  if (e.organizer && e.attendees.length > 0) lines.push(organizerLine(e.organizer.name, e.organizer.email));
  for (const a of e.attendees) lines.push(attendeeLine(a.email, a.cn));
  lines.push('SEQUENCE:0', 'STATUS:CONFIRMED', 'TRANSP:OPAQUE', 'END:VEVENT', 'END:VCALENDAR');
  return lines.map((l) => fold(l)).join('\r\n') + '\r\n';
}

// ---- Text-level edits of an existing event ----

interface Logical {
  /** The exact original text, folded continuations and line ending included. */
  raw: string;
  unfolded: string;
  name: string;
}

function logicalLines(text: string): Logical[] {
  const physical = text.match(/[^\r\n]*(?:\r\n|\n|\r)|[^\r\n]+$/g) ?? [];
  const out: Logical[] = [];
  for (const ph of physical) {
    const prev = out.at(-1);
    if ((ph.startsWith(' ') || ph.startsWith('\t')) && prev) {
      prev.raw += ph;
      prev.unfolded += ph.replace(/[\r\n]+$/, '').slice(1);
      continue;
    }
    const unfolded = ph.replace(/[\r\n]+$/, '');
    out.push({ raw: ph, unfolded, name: (/^[A-Za-z0-9-]+/.exec(unfolded)?.[0] ?? '').toUpperCase() });
  }
  return out;
}

export interface EventEdit {
  /** Property name to its new full content line (unfolded). Replaces the existing line, or is added when missing. */
  set?: Record<string, string>;
  /** New full content lines added at the end of the event. */
  add?: string[];
}

/**
 * Applies edits to the one VEVENT in a calendar object. Every line not named in the edit keeps its exact bytes.
 * Refuses objects with more than one VEVENT (a recurring series with changed instances).
 */
export function editEvent(text: string, edit: EventEdit): string {
  const lines = logicalLines(text);
  const eol = /\r\n/.test(text) ? '\r\n' : '\n';
  let depth = 0;
  let begin = -1;
  let end = -1;
  let count = 0;
  const inEvent: number[] = [];
  lines.forEach((l, i) => {
    const value = l.unfolded.slice(l.unfolded.indexOf(':') + 1).trim().toUpperCase();
    if (l.name === 'BEGIN') {
      depth++;
      if (value === 'VEVENT' && depth === 2) {
        count++;
        begin = i;
      }
      return;
    }
    if (l.name === 'END') {
      if (value === 'VEVENT' && depth === 2) end = i;
      depth--;
      return;
    }
    if (depth === 2 && begin >= 0 && end < begin) inEvent.push(i);
  });
  if (count !== 1 || begin < 0 || end < begin) throw new RelayError('not_single', 'This calendar entry is not one single event (it may be a recurring series), so Relay will not edit it.');
  const set = { ...(edit.set ?? {}) };
  const out = lines.map((l) => l.raw);
  for (const i of inEvent) {
    const name = (lines[i] as Logical).name;
    if (name in set) {
      out[i] = fold(set[name] as string, eol) + eol;
      delete set[name];
    }
  }
  const added = [...Object.values(set), ...(edit.add ?? [])].map((l) => fold(l, eol) + eol).join('');
  out[end] = added + out[end];
  return out.join('');
}

/** The FREEBUSY periods of a VFREEBUSY answer, with their type (BUSY when none is given). */
export function parseFreeBusy(text: string): { start: number; end: number; type: string }[] {
  const out: { start: number; end: number; type: string }[] = [];
  for (const line of unfold(text)) {
    const p = parseLine(line);
    if (!p || p.name !== 'FREEBUSY') continue;
    const type = (p.params.FBTYPE ?? 'BUSY').toUpperCase();
    for (const period of p.value.split(',')) {
      const [a, b] = period.trim().split('/');
      const s = a ? parseDate(a) : null;
      if (!s || !b) throw new RelayError('calendar_unreadable', 'The free/busy answer has a period Relay cannot read.');
      const start = toInstant(s);
      let end: number;
      if (/^[+-]?P/.test(b)) {
        const d = parseDuration(b.replace(/^\+/, ''));
        if (d === null) throw new RelayError('calendar_unreadable', 'The free/busy answer has a period Relay cannot read.');
        end = start + d;
      } else {
        const e = parseDate(b);
        if (!e) throw new RelayError('calendar_unreadable', 'The free/busy answer has a period Relay cannot read.');
        end = toInstant(e);
      }
      out.push({ start, end, type });
    }
  }
  return out;
}
