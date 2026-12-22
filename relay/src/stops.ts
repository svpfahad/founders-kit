// Mails that may ask to stop and that the founder has not ruled on. Until their note is closed, nothing goes to that
// person by itself and nothing is booked, in every conversation and in both mailboxes. Nobody is marked here.
import fs from 'node:fs';
import path from 'node:path';
import { canon } from './address.ts';
import { HOME_DIR, ensureHome } from './config.ts';

const FILE = path.join(HOME_DIR, 'stops.jsonl');

export interface Stop {
  /** The event whose note holds the person. */
  event: string;
  addresses: string[];
  /** The messages whose words matched: once the note is closed they are not asked about again. */
  seen: string[];
}

/** The lines in the order written. A file that is there and cannot be read throws: then nothing is sent. */
function read(): { open: Stop[]; closed: Stop[] } {
  let text = '';
  try {
    text = fs.readFileSync(FILE, 'utf8');
  } catch (e) {
    if ((e as { code?: string }).code !== 'ENOENT') throw e;
  }
  let open: Stop[] = [];
  const closed: Stop[] = [];
  for (const line of text.split('\n')) {
    let l: Partial<Stop> & { closed?: string };
    try {
      l = JSON.parse(line) as typeof l;
    } catch {
      continue; // cut off by a full disk or a power cut
    }
    if (l.closed) {
      closed.push(...open.filter((s) => s.event === l.closed));
      open = open.filter((s) => s.event !== l.closed);
    } else if (l.event && Array.isArray(l.addresses)) open.push({ event: l.event, addresses: l.addresses, seen: l.seen ?? [] });
  }
  return { open, closed };
}

function append(line: object): void {
  ensureHome();
  let start = '';
  try {
    if (!fs.readFileSync(FILE, 'utf8').match(/(^|\n)$/)) start = '\n';
  } catch {
    // not there yet
  }
  fs.appendFileSync(FILE, start + JSON.stringify({ at: new Date().toISOString(), ...line }) + '\n', { mode: 0o600 });
}

export const openStops = (): Stop[] => read().open;

/** The events whose note the founder has closed. */
export const closedStops = (): Set<string> => new Set(read().closed.map((s) => s.event));

/** The messages the founder has looked at and closed the note of. */
export const ruledOn = (): Set<string> => new Set(read().closed.flatMap((s) => s.seen));

/** The open stop that holds one of these addresses, with the address it holds. */
export function openStopFor(addresses: (string | null | undefined)[]): (Stop & { address: string }) | null {
  const wanted = addresses.filter((a): a is string => Boolean(a));
  for (const s of openStops()) {
    const address = wanted.find((a) => s.addresses.includes(canon(a)));
    if (address) return { ...s, address };
  }
  return null;
}

/** Writes the stop down, unless the event holds these messages already. Says whether it was new. */
export function addStop(stop: Stop): boolean {
  const had = openStops().filter((s) => s.event === stop.event).flatMap((s) => s.seen);
  if (stop.seen.every((id) => had.includes(id))) return false;
  append({ ...stop, addresses: [...new Set(stop.addresses.map(canon))] });
  return true;
}

/** Closes the note of an event, or all notes of an address, and every other open one of the same person. */
export function closeStops(ref: string): string[] {
  const open = openStops();
  const freed = new Set(open.filter((s) => s.event === ref || s.addresses.includes(canon(ref))).flatMap((s) => s.addresses));
  for (const event of new Set(open.filter((s) => s.addresses.some((a) => freed.has(a))).map((s) => s.event))) append({ closed: event });
  return [...freed];
}
