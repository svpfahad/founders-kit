/** Booked calls (bookings.csv) and their briefs (interviews/briefs: a web page, a PDF, or both). */
import type { Call, JoinTarget } from '../../../shared/types.ts';
import { PATHS, STAGE02 } from '../config.ts';
import { Cache, listDir, readText, shortId, signature, SourceError } from '../lib/files.ts';
import { missingColumns, parseCsv } from '../lib/csv.ts';
import { findLink, firstSentence, slug } from '../lib/text.ts';
import { isoOrNull, MONTH_NAMES, riyadhClock, riyadhDate, riyadhToDate } from '../lib/time.ts';

export interface Brief {
  /** File name without its ending. Also the id in /api/briefs/:id. */
  id: string;
  /** "YYYY-MM-DD" from the file name, or "". */
  date: string;
  /** "example" from "2031-03-04-example-brief". */
  name: string;
  /** The web page when there is one: the PDF next to it is for paper. */
  path: string;
  page: boolean;
}

const BRIEF_NAME = /^(\d{4}-\d{2}-\d{2})-(.+?)(?:-brief)?$/;
const BRIEF_FILE = /^([A-Za-z0-9_-]{1,64})\.(html|pdf)$/i;

const briefCache = new Cache<Brief[]>();

export function readBriefs(): Brief[] {
  let names: string;
  try {
    names = listDir(PATHS.briefsDir)
      .map((entry) => entry.name)
      .sort()
      .join('|');
  } catch (error) {
    // No briefs folder yet is normal: there are simply no briefs.
    if (error instanceof SourceError && /was not found/.test(error.plain)) return [];
    throw error;
  }
  return briefCache.get(names, () => {
    const byId = new Map<string, Brief>();
    for (const entry of listDir(PATHS.briefsDir)) {
      const file = entry.isDir ? null : BRIEF_FILE.exec(entry.name);
      if (!file) continue;
      const id = file[1] as string;
      const page = (file[2] as string).toLowerCase() === 'html';
      const m = BRIEF_NAME.exec(id);
      // A page without a day in its name is not a brief: the list of all calls sits in this folder too.
      if (page ? !m : byId.has(id)) continue;
      byId.set(id, { id, date: m?.[1] ?? '', name: m?.[2] ?? id, path: entry.path, page });
    }
    return [...byId.values()];
  });
}

/** The brief for a person: same day first, then the only brief that carries their name. */
export function briefFor(briefs: Brief[], person: string, date: string): string | null {
  const personSlug = `-${slug(person)}-`;
  const named = briefs.filter((brief) => brief.name.length >= 2 && personSlug.includes(`-${brief.name}-`));
  const sameDay = named.find((brief) => brief.date === date);
  if (sameDay) return sameDay.id;
  return named.length === 1 ? (named[0] as Brief).id : null;
}

export interface Booking {
  call: Call;
  start: Date | null;
  /** Row number in the file, for a stable order. */
  row: number;
  /** The person's official email as written in the file, or "". Used only to match calendar events. */
  email: string;
  /** The notes as written in the file, or "". Read once more when the calendar has another time for the call. */
  notes: string;
}

/** The other person's local time, left out when it is the founder's own clock (Riyadh, UTC+3). */
export function otherClock(cell: string): string {
  return cell
    .split('/')
    .map((part) => part.trim())
    .filter((part) => part !== '' && !/\b(riyadh|ksa|ast|saudi)\b|\b(utc|gmt)\s*\+\s*0?3\b(?!:)/i.test(part))
    .join(' / ');
}

/** "Tentative", unless the words before it take it back ("not tentative any more"). */
const TENTATIVE = /(?<!\b(?:not|no longer|isn't|is not|was)\s+)\btentative\b/i;

/**
 * What the autopilot writes into the notes when nobody came: "The call did not happen: Ada Moss did
 * not join on Wed 23 Dec 10:00 Riyadh". The day and the time are part of it, because a booking keeps
 * this note when it gets a new time in the same row.
 */
const MISSED = new RegExp(
  String.raw`\bcall did not happen\b[^;|\n]{0,140}?\bdid not (?:join|come|show up)(?: on| at)?\s+(?:[a-z]{3,9},?\s+)?(\d{1,2})\s+(${MONTH_NAMES.join('|')})[a-z]*(?:\s+(\d{4}))?(?:,|\s+at)?\s+(\d{1,2}:\d{2})\b`,
  'gi',
);

/** The notes say that nobody came to the call of exactly this day and time. */
export function saysMissed(notes: string, start: Date): boolean {
  const [year, month, day] = riyadhDate(start).split('-').map(Number);
  return [...notes.matchAll(MISSED)].some(
    ([, on, name, inYear, at]) =>
      Number(on) === day &&
      MONTH_NAMES.findIndex((short) => short.toLowerCase() === name?.toLowerCase()) + 1 === month &&
      (inYear === undefined || Number(inYear) === year) &&
      at?.padStart(5, '0') === riyadhClock(start),
  );
}

const COLUMNS = ['person', 'organisation', 'date_riyadh', 'time_riyadh', 'meeting_link', 'notes'] as const;

function joinTargets(cell: string): { join: JoinTarget; backup: JoinTarget } {
  const text = cell.trim();
  const link = findLink(text);
  if (/^https?:\/\//i.test(text) && link) {
    return { join: { kind: 'link', url: link.url, host: link.host, label: link.label }, backup: { kind: 'none' } };
  }
  if (text === '') return { join: { kind: 'none' }, backup: { kind: 'none' } };
  // A place in words ("IN PERSON: their office …"), sometimes with a backup link inside.
  const words = text
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/^IN PERSON\b:?\s*/i, 'In person: ')
    .replace(/\(\s*[^()]*\bbackup\b[^()]*\)?/i, '')
    .replace(/[\s,;:(]+$/, '')
    .trim();
  return {
    join: { kind: 'place', text: words || 'In person' },
    backup: link ? { kind: 'link', url: link.url, host: link.host, label: link.label } : { kind: 'none' },
  };
}

export function parseBookings(text: string, briefs: Brief[], now: Date): Booking[] {
  const table = parseCsv(text);
  const missing = missingColumns(table, COLUMNS);
  if (missing.length > 0) {
    throw new SourceError(`bookings.csv has no "${missing.join('", "')}" column. HQ expects: ${COLUMNS.join(', ')}.`);
  }
  const callMs = STAGE02.callMinutes * 60_000;
  // One id per booking, the same every time the file is read. It is made from the person, the
  // organisation, the day and the time, so a second call with the same person has an id of its own;
  // a row written twice is told apart by its place among its copies.
  const copies = new Map<string, number>();
  return table.rows
    .filter((row) => (row.person ?? '') !== '')
    .map((row, index) => {
      const person = row.person as string;
      const date = row.date_riyadh ?? '';
      const idParts = ['call', person, row.organisation ?? '', date, row.time_riyadh ?? ''];
      const nth = (copies.get(idParts.join('\u0000')) ?? 0) + 1;
      copies.set(idParts.join('\u0000'), nth);
      const start = riyadhToDate(date, row.time_riyadh ?? '');
      const { join, backup } = joinTargets(row.meeting_link ?? '');
      const notes = row.notes ?? '';
      const missed = start !== null && start.getTime() <= now.getTime() && saysMissed(notes, start);
      const status: Call['status'] = !start ? 'unscheduled' : missed || start.getTime() + callMs < now.getTime() ? 'past' : 'upcoming';
      const call: Call = {
        id: nth === 1 ? shortId(...idParts) : shortId(...idParts, String(nth)),
        person,
        organisation: row.organisation ?? '',
        segment: row.segment ?? '',
        start: isoOrNull(start),
        theirTime: otherClock(row.their_timezone ?? ''),
        join,
        backup,
        briefId: briefFor(briefs, person, date),
        tentative: TENTATIVE.test(notes) || TENTATIVE.test(row.meeting_link ?? ''),
        status,
        note: firstSentence(notes.replace(/^TENTATIVE[.:;]?\s*/i, ''), 160),
        checkJoin: status === 'upcoming' ? joinCheck(join, notes) : null,
        end: isoOrNull(start ? new Date(start.getTime() + callMs) : null),
        source: 'bookings',
        calendarNote: '',
        calendarFlag: '',
        ...(missed ? { missed } : {}),
      };
      return { call, start, row: index, email: row.official_email ?? '', notes };
    });
}

/** Call services a note can name. WhatsApp is left out: in these files it is a way to write, not to call. */
const SERVICES: Array<[string, RegExp]> = [
  ['Teams', /\b(?:MS |Microsoft )?Teams\b/gi],
  ['Zoom', /\bZoom\b/gi],
  // With a capital only: "we meet at 9" is not the service.
  ['Meet', /\b(?:Google )?Meet\b/g],
  ['Webex', /\bWebex\b/gi],
  ['Skype', /\bSkype\b/gi],
  ['Jitsi', /\bJitsi\b/gi],
];
/** Words that say the service named next is the old or refused one. */
const SET_ASIDE = /(?:earlier|former|old|replac\w*|in place of|instead of|no longer|rather than|not(?: on| via| by)?)\s+(?:the\s+|an?\s+)?$/i;

/**
 * A line for a call whose notes name another call service than its join link, so that a call the
 * other person asked to hold on Teams is not joined on Meet by habit. null when they agree.
 */
export function joinCheck(join: JoinTarget, notes: string): string | null {
  if (join.kind !== 'link') return null;
  let first: { name: string; at: number } | null = null;
  for (const [name, pattern] of SERVICES) {
    if (name.toLowerCase() === join.label.toLowerCase()) continue;
    for (const match of notes.matchAll(pattern)) {
      const at = match.index ?? 0;
      if (SET_ASIDE.test(notes.slice(Math.max(0, at - 24), at))) continue;
      if (!first || at < first.at) first = { name, at };
      break;
    }
  }
  return first ? `The notes mention ${first.name}, the link is ${join.label}. Check how to join.` : null;
}

const cache = new Cache<Booking[]>();

export function readBookings(now: Date): Booking[] {
  const briefs = readBriefs();
  // Whether a call is past depends on the time, so the key changes every minute.
  const minute = Math.floor(now.getTime() / 60_000);
  const key = `${signature([PATHS.bookings])}|${briefs.map((b) => b.id).join(',')}|${minute}`;
  return cache.get(key, () => parseBookings(readText(PATHS.bookings), briefs, now));
}

/** Upcoming soonest first, then calls without a time, then past calls newest first. */
export function orderCalls(bookings: Booking[]): Call[] {
  const upcoming = bookings
    .filter((b) => b.call.status === 'upcoming')
    .sort((a, b) => (a.start?.getTime() ?? 0) - (b.start?.getTime() ?? 0));
  const unscheduled = bookings.filter((b) => b.call.status === 'unscheduled');
  const past = bookings
    .filter((b) => b.call.status === 'past')
    .sort((a, b) => (b.start?.getTime() ?? 0) - (a.start?.getTime() ?? 0));
  return [...upcoming, ...unscheduled, ...past].map((b) => b.call);
}
