/**
 * Outreach numbers by channel, counted from the logs the autopilot keeps.
 * "Answered" is worked out from free-text status cells, so it is a careful
 * estimate: a person counts once when a log says they replied, agreed,
 * declined, booked or were interviewed.
 */
import type { ChannelId, NewTimes } from '../../../shared/types.ts';
import { PATHS } from '../config.ts';
import { Cache, listDir, readText, signature } from '../lib/files.ts';
import { parseCsv, type CsvTable } from '../lib/csv.ts';
import { count } from '../lib/text.ts';
import { parseStamp } from '../lib/time.ts';
import { badLinesWarning, type Sources } from './sources.ts';

export interface ChannelNumbers {
  id: ChannelId;
  sent: number;
  answered: number;
  bounced: number;
  queued: number;
  lastSentAt: Date | null;
}

export type OutreachNumbers = Record<ChannelId, ChannelNumbers>;

/** A person with a booked call and the tracker note that says how they booked ("booked via email …"). */
export interface BookedVia {
  name: string;
  notes: string;
}

const REPLIED_WORD = /\b(replied|agreed|booked|interviewed|declined|answered|said (yes|no))\b/i;
const NOT_REPLIED = /\b(not|never|hasn't|has not|didn't|did not)\s+(yet\s+)?(replied|answered|agreed|booked)\b/i;
/** True when a status cell says the person answered. "sent - no reply" does not. */
function replied(status: string): boolean {
  return REPLIED_WORD.test(status) && !NOT_REPLIED.test(status);
}

function personKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/\b(dr|prof|mr|mrs|ms|eng)\.?\s+/g, '')
    .replace(/[^a-z0-9\u0600-\u06ff]+/g, ' ')
    .trim();
}

function later(a: Date | null, b: Date | null): Date | null {
  if (!a) return b;
  if (!b) return a;
  return a.getTime() >= b.getTime() ? a : b;
}

const tables = new Map<string, Cache<CsvTable>>();

function table(file: string): CsvTable {
  let cache = tables.get(file);
  if (!cache) {
    cache = new Cache<CsvTable>();
    tables.set(file, cache);
  }
  return cache.get(signature([file]), () => parseCsv(readText(file)));
}

/** Daily send files in the outreach folder: "email-sent-day1.csv", "linkedin-sent-day1.csv". */
function dailyFiles(prefix: string): string[] {
  try {
    return listDir(PATHS.stage02)
      .filter((entry) => !entry.isDir && entry.name.startsWith(`${prefix}-sent-`) && entry.name.endsWith('.csv'))
      .map((entry) => entry.path)
      .sort();
  } catch {
    return [];
  }
}

const EMPTY_TABLE: CsvTable = { header: [], rows: [], badLines: [] };

/** "founder_follows", anywhere in a status: the founder writes to this person, and the autopilot does not. */
const FOUNDER_CHAT = /(?:^|;)\s*founder_follows\b/i;
/** "do_not_contact" in the same place: nobody writes to this person. */
const NO_CONTACT = /(?:^|;)\s*do_not_contact\b/i;

/**
 * Tells who offers a person a new time after a missed call: the autopilot, unless a mark in the WhatsApp
 * log or in the prospect list says that the founder keeps the chat, or that nobody may write to them.
 * The autopilot for everyone, when neither file can be read.
 */
export function newTimesFrom(): (name: string) => NewTimes {
  const kept = new Set<string>();
  const silent = new Set<string>();
  for (const file of [PATHS.whatsappLog, PATHS.prospects]) {
    try {
      for (const row of table(file).rows) {
        const person = personKey(row.person ?? '');
        if (person !== '' && FOUNDER_CHAT.test(row.status ?? '')) kept.add(person);
        if (person !== '' && NO_CONTACT.test(row.status ?? '')) silent.add(person);
      }
    } catch {
      // readOutreach says on Health that the file cannot be read.
    }
  }
  return (name) => (silent.has(personKey(name)) ? 'nobody' : kept.has(personKey(name)) ? 'founder' : 'autopilot');
}

export function readOutreach(sources: Sources, booked: ReadonlyArray<BookedVia> = []): OutreachNumbers {
  const one = (id: string, label: string, readFrom: string, file: string, unit: string, units?: string): CsvTable =>
    sources.read(
      { id, label, readFrom },
      () => {
        const value = table(file);
        return { value, found: count(value.rows.length, unit, units), warn: badLinesWarning(value.badLines) };
      },
      EMPTY_TABLE,
    );

  const many = (id: string, label: string, prefix: string): CsvTable[] =>
    sources.read(
      { id, label, readFrom: `${prefix}-sent-*.csv` },
      () => {
        const files = dailyFiles(prefix);
        const value = files.map((file) => table(file));
        const rows = value.reduce((sum, t) => sum + t.rows.length, 0);
        const bad = value.flatMap((t) => t.badLines);
        return {
          value,
          found: `${count(files.length, 'file')}, ${count(rows, 'row')}`,
          warn: badLinesWarning(bad),
        };
      },
      [],
    );

  const linkedinLog = one('outreach-log', 'LinkedIn log', 'outreach-log.csv', PATHS.outreachLog, 'person', 'people');
  const linkedinDaily = many('linkedin-daily', 'LinkedIn daily sends', 'linkedin');
  const queue = one('send-queue', 'Email queue', 'queue/send-queue.csv', PATHS.sendQueue, 'email');
  const sentLog = one('sent-log', 'Email sent log', 'queue/sent-log.csv', PATHS.sentLog, 'row');
  const emailDaily = many('email-daily', 'Email daily sends', 'email');
  const whatsapp = one('whatsapp-log', 'WhatsApp log', 'whatsapp-log.csv', PATHS.whatsappLog, 'person', 'people');
  const prospects = sources.read(
    { id: 'prospects', label: 'Prospect list', readFrom: 'prospects.csv' },
    () => {
      const value = table(PATHS.prospects);
      const todo = value.rows.filter((row) => /^todo/i.test(row.status ?? '')).length;
      return {
        value,
        found: `${count(value.rows.length, 'person', 'people')}, ${todo.toLocaleString('en-US')} to do`,
        warn: badLinesWarning(value.badLines),
      };
    },
    EMPTY_TABLE,
  );

  // LinkedIn
  const linkedinPeople = new Set<string>();
  const linkedinAnswered = new Set<string>();
  let linkedinLast: Date | null = null;
  for (const row of linkedinLog.rows) {
    const key = personKey(row.person ?? '');
    if (!key) continue;
    linkedinPeople.add(key);
    if (replied(row.status ?? '')) linkedinAnswered.add(key);
    linkedinLast = later(linkedinLast, parseStamp(row.sent_date ?? ''));
  }
  for (const daily of linkedinDaily) {
    for (const row of daily.rows) {
      if (/^skipped/i.test(row.result ?? '')) continue;
      const key = personKey(row.person ?? '');
      if (!key) continue;
      linkedinPeople.add(key);
      linkedinLast = later(linkedinLast, parseStamp(row.time_riyadh ?? ''));
    }
  }

  // Email
  // The newest row for an address decides: an email is logged "sent", and "bounced" later if it came back.
  const emailState = new Map<string, 'sent' | 'bounced'>();
  const emailAnswered = new Set<string>();
  let emailLast: Date | null = null;
  const sentNumbers = new Set<string>();
  const addEmail = (address: string, result: string, time: string): void => {
    const key = address.toLowerCase();
    if (!key) return;
    if (/bounc/i.test(result)) {
      emailState.set(key, 'bounced');
      return;
    }
    if (!/^(sent|emailed)/i.test(result)) return;
    emailState.set(key, 'sent');
    emailLast = later(emailLast, parseStamp(time));
  };
  for (const row of sentLog.rows) {
    if (row.qno) sentNumbers.add(row.qno);
    addEmail(row.email ?? '', row.result ?? '', row.time_riyadh ?? '');
  }
  for (const daily of emailDaily) {
    for (const row of daily.rows) addEmail(row.email ?? '', row.result ?? '', row.time_riyadh ?? '');
  }
  let emailSentCount = 0;
  let emailBouncedCount = 0;
  for (const state of emailState.values()) {
    if (state === 'sent') emailSentCount += 1;
    else emailBouncedCount += 1;
  }
  const emailQueued = queue.rows.filter((row) => row.qno && !sentNumbers.has(row.qno)).length;

  // The prospect list says who answered after an email or a LinkedIn message.
  let linkedinQueued = 0;
  for (const row of prospects.rows) {
    const status = row.status ?? '';
    const key = personKey(row.person ?? '');
    if (/^todo/i.test(status)) linkedinQueued += 1;
    if (!key || !replied(status)) continue;
    if (/^email/i.test(status)) emailAnswered.add(key);
    else if (/^(messaged|invited)/i.test(status)) linkedinAnswered.add(key);
  }

  // WhatsApp
  let whatsappSent = 0;
  let whatsappLast: Date | null = null;
  const whatsappAnswered = new Set<string>();
  for (const row of whatsapp.rows) {
    whatsappSent += Number.parseInt(row.messages_sent ?? '0', 10) || 0;
    whatsappLast = later(whatsappLast, parseStamp(row.last_sent ?? ''));
    if (replied(row.status ?? '')) whatsappAnswered.add(personKey(row.person ?? ''));
  }

  // People who booked a call answered, on the channel the tracker says they booked through.
  const answeredBy: Record<ChannelId, Set<string>> = {
    linkedin: linkedinAnswered,
    email: emailAnswered,
    whatsapp: whatsappAnswered,
  };
  for (const person of booked) {
    const via = /\bbooked via (linkedin|e-?mail|gmail|outlook|kfupm|whatsapp)/i.exec(person.notes);
    const key = personKey(person.name);
    if (!via || !key) continue;
    const word = (via[1] as string).toLowerCase();
    answeredBy[word === 'linkedin' ? 'linkedin' : word === 'whatsapp' ? 'whatsapp' : 'email'].add(key);
  }

  return {
    linkedin: {
      id: 'linkedin',
      sent: linkedinPeople.size,
      answered: linkedinAnswered.size,
      bounced: 0,
      queued: linkedinQueued,
      lastSentAt: linkedinLast,
    },
    email: {
      id: 'email',
      sent: emailSentCount,
      answered: emailAnswered.size,
      bounced: emailBouncedCount,
      queued: emailQueued,
      lastSentAt: emailLast,
    },
    whatsapp: {
      id: 'whatsapp',
      sent: whatsappSent,
      answered: whatsappAnswered.size,
      bounced: 0,
      queued: 0,
      lastSentAt: whatsappLast,
    },
  };
}
