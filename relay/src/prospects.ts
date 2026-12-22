// Who counts as a prospect: everyone the outreach files say was emailed or booked.
// Read fresh from the project's CSV files each time, so Relay never keeps its own copy of the lists.
import fs from 'node:fs';
import path from 'node:path';
import { canon } from './address.ts';
import { config, isOwnAddress, stage02 } from './config.ts';
import { readCsv, readCsvStrict, type Row } from './csv.ts';

export interface Prospect {
  email: string;
  name: string;
  organisation: string;
  source: string;
}

const ADDRESS = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/;

export function isAddress(value: string): boolean {
  return ADDRESS.test(value.trim());
}

export function normalise(address: string): string {
  return address.trim().toLowerCase();
}

interface Source {
  file: string;
  email: string;
  name: string[];
  organisation: string[];
}

/** The files that hold email addresses, and which columns to read. */
const SOURCES: Source[] = [
  { file: 'queue/send-queue.csv', email: 'email', name: ['person'], organisation: ['organisation'] },
  { file: 'bookings.csv', email: 'official_email', name: ['person'], organisation: ['organisation'] },
  { file: 'interview-tracker.csv', email: 'official_email', name: ['customer_name_or_code'], organisation: ['organisation'] },
];

/** The dated files the outreach runs write, such as email-sent-<day>.csv. */
function dated(prefix: string): string[] {
  try {
    return fs.readdirSync(stage02()).filter((n) => n.startsWith(prefix) && n.endsWith('.csv')).sort();
  } catch {
    return [];
  }
}

/** The dated email logs, read like the fixed sources. */
const datedSources = (): Source[] => dated('email-sent-').map((file) => ({ file, email: 'email', name: ['person'], organisation: ['organisation'] }));

function first(row: Row, keys: string[]): string {
  for (const k of keys) if (row[k]?.trim()) return row[k].trim();
  return '';
}

export function loadProspects(): Map<string, Prospect> {
  const out = new Map<string, Prospect>();
  // The queue first, then the dated logs, then what was booked and interviewed: the first row for an address wins.
  const [queue, ...rest] = SOURCES;
  for (const src of [queue as Source, ...datedSources(), ...rest]) {
    for (const row of readCsv(stage02(src.file))) {
      const email = normalise(row[src.email] ?? '');
      if (!isAddress(email) || isOwnAddress(email) || out.has(email)) continue;
      out.set(email, { email, name: first(row, src.name), organisation: first(row, src.organisation), source: src.file });
    }
  }
  return out;
}

/**
 * Every address the project's own logs say an email went to, from Gmail or from KFUPM Outlook.
 * Strict on the main log: if it cannot be read this throws, because "nobody was emailed" would be a wrong answer.
 */
export function loggedAddresses(): Set<string> {
  const out = new Set<string>();
  const add = (value: string | undefined) => {
    const a = normalise(value ?? '');
    if (isAddress(a)) out.add(a);
  };
  for (const row of readCsvStrict(stage02('queue', 'sent-log.csv'))) add(row.email);
  let names: string[] = [];
  try {
    names = fs.readdirSync(stage02()).filter((n) => /^email-sent-.*\.csv$/.test(n));
  } catch {
    // The daily files are a second source; the main log above is the one that must be readable.
  }
  for (const name of names) for (const row of readCsv(stage02(name))) add(row.email);
  return out;
}

/** Is this address on one of the founder's lists, or in a log of what was sent? */
export function isListed(address: string): boolean {
  const a = canon(address);
  if ([...loadProspects().keys()].some((known) => canon(known) === a)) return true;
  try {
    return [...loggedAddresses()].some((known) => canon(known) === a);
  } catch {
    return false; // the main log cannot be read: then the lists alone say who is known
  }
}

/**
 * Is a message from this address, under this name, the founder's own? Their name alone never makes somebody on a
 * list the founder: two people at one university can carry the same names.
 */
export function isFounder(address: string, name = ''): boolean {
  return isOwnAddress(address) || (isOwnAddress(address, name) && !isListed(address));
}

export function hasSubjectMarker(subject: string): boolean {
  const s = subject.toLowerCase();
  return config().subjectMarkers.some((m) => s.includes(m.toLowerCase()));
}

/** Files searched by `lookup`, most useful first. */
const lookupFiles = (): string[] => [
  'bookings.csv',
  'interview-tracker.csv',
  'outreach-log.csv',
  'whatsapp-log.csv',
  ...dated('email-sent-'),
  ...dated('linkedin-sent-'),
  'prospects.csv',
  'queue/sent-log.csv',
  'queue/send-queue.csv',
];

/** Columns that are too long to be worth showing in a lookup (the email body, source file names). */
const SKIP_COLUMNS = new Set(['body', 'source_file', 'what_was_sent']);

/**
 * Finds a person, address or organisation in the outreach files. Returns short lines, never whole files:
 * this is what a wake reads instead of opening the CSVs.
 */
export function lookup(query: string, max = 8, leaveOut?: RegExp): string[] {
  const q = query.trim().toLowerCase();
  if (q.length < 3) return [];
  const lines: string[] = [];
  for (const file of lookupFiles()) {
    const full = stage02(file);
    if (!fs.existsSync(full)) continue;
    for (const row of readCsv(full)) {
      const hit = Object.entries(row).some(([k, v]) => !SKIP_COLUMNS.has(k) && v.toLowerCase().includes(q));
      if (!hit) continue;
      const cells = Object.entries(row)
        .filter(([k, v]) => !SKIP_COLUMNS.has(k) && !leaveOut?.test(k) && v.trim() !== '')
        .map(([k, v]) => `${k}=${v.replace(/\s+/g, ' ').trim().slice(0, 220)}`);
      lines.push(`${path.basename(file)}: ${cells.join('; ')}`);
      if (lines.length >= max) return lines;
    }
  }
  return lines;
}
