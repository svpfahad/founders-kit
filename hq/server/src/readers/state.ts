/**
 * Reads the autopilot's notes file, autopilot-state.md.
 *
 * The autopilot rewrites this file in every run, in free text, so this
 * reader takes what it recognises and keeps the rest as plain notes. Lines in
 * the file are addressed to the autopilot: HQ shows them and never acts on them.
 */
import type { DoFirstItem, RuleItem, RunEntry } from '../../../shared/types.ts';
import { KIT, PATHS } from '../config.ts';
import { Cache, readText, shortId, signature } from '../lib/files.ts';
import { clip, findLink, firstSentence, plain } from '../lib/text.ts';
import { isoOrNull, parseLooseStamp, riyadhToDate } from '../lib/time.ts';

/** How the notes may name the founder: the first name from the kit's settings, or "the founder". */
const FOUNDER = [KIT.firstName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'the founder'].filter(Boolean).join('|');
/** The same, as a whole word in any alphabet. */
const WHO = String.raw`(?<![\p{L}\p{N}_])(?:${FOUNDER})(?![\p{L}\p{N}_])`;

/** What an entry under "Waiting on the founder" is, from its first words. Only 'ask' can become a need. */
export type WaitingKind = 'ask' | 'note' | 'brief' | 'booked' | 'changed' | 'call' | 'lead' | 'answered';

export interface WaitingEntry {
  id: string;
  kind: WaitingKind;
  /** True for "(done …" entries the autopilot has not removed yet. */
  done: boolean;
  title: string;
  detail: string;
  at: Date | null;
  /** The whole entry as plain text, for finding links and brief names. */
  full: string;
  /** "2031-03-04-example-brief" when the entry names a brief's file. */
  briefId: string | null;
}

export interface StateFile {
  doFirst: DoFirstItem[];
  rules: RuleItem[];
  waiting: WaitingEntry[];
  /** Newest first. */
  runs: Array<RunEntry & { when: Date | null }>;
}

interface Bullet {
  text: string;
  subs: string[];
}

/** Top-level "- " bullets of one section, with wrapped lines and sub-bullets attached. */
function bullets(lines: string[]): Bullet[] {
  const out: Bullet[] = [];
  let current: Bullet | null = null;
  for (const line of lines) {
    if (/^- /.test(line)) {
      current = { text: line.slice(2).trim(), subs: [] };
      out.push(current);
    } else if (current && /^\s+[-*] /.test(line)) {
      current.subs.push(line.replace(/^\s+[-*] /, '').trim());
    } else if (current && /^\s+\S/.test(line)) {
      const last = current.subs.length - 1;
      if (last >= 0) current.subs[last] = `${current.subs[last]} ${line.trim()}`;
      else current.text = `${current.text} ${line.trim()}`;
    } else if (line.trim() === '') {
      // A blank line does not end the list, but it ends the wrapped bullet.
      current = null;
    }
  }
  return out;
}

function sections(text: string): Map<string, string[]> {
  const map = new Map<string, string[]>();
  let name = '';
  for (const line of text.split(/\r?\n/)) {
    const heading = /^##\s+(.+?)\s*$/.exec(line);
    if (heading) {
      name = (heading[1] as string).toLowerCase();
      if (!map.has(name)) map.set(name, []);
      continue;
    }
    if (name) map.get(name)?.push(line);
  }
  return map;
}

function pick(map: Map<string, string[]>, ...starts: string[]): string[] {
  for (const [name, lines] of map) {
    if (starts.some((start) => name.startsWith(start))) return lines;
  }
  return [];
}

const KEEP_UPPER = new Set([
  'CC', 'KFUPM', 'KSU', 'KAUST', 'PDF', 'DM', 'UTC', 'HQ', 'CSV', 'ID', 'URL', 'OK', 'FT', 'AI', 'UK', 'US', 'UAE',
  'KSA', 'PM', 'AM', 'CEO', 'CTO', 'VP', 'MS', 'A', 'B', 'C', 'D',
]);

/** Names that keep their capital letters when a shouted headline is turned into a sentence. */
const PROPER = new Map<string, string>(
  [
    'Google', 'Gmail', 'LinkedIn', 'WhatsApp', 'Outlook', 'Zoom', 'Chrome', 'Claude', 'Riyadh', 'Saudi',
    'Microsoft', 'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday',
    'January', 'February', 'April', 'June', 'July', 'August', 'September', 'October', 'November', 'December',
    ...(KIT.firstName ? [KIT.firstName] : []),
  ].map((name) => [name.toLowerCase(), name]),
);

function properNames(calm: string): string {
  return calm
    .replace(/[a-z]+/g, (word) => PROPER.get(word) ?? word)
    .replace(/\bGoogle meet\b/g, 'Google Meet')
    .replace(/\b(MS|Microsoft|on) teams\b/g, '$1 Teams')
    .replace(/\b(sun|mon|tue|wed|thu|fri|sat)(?= \d)/g, (day) => day.charAt(0).toUpperCase() + day.slice(1))
    .replace(/(?<=\d )(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\b/g, (month) => month.charAt(0).toUpperCase() + month.slice(1));
}

/**
 * The autopilot shouts its headlines ("BOOKED Prof. …", "WARM LEADS FIRST: …").
 * This turns the shouted start into sentence case and leaves the rest alone.
 */
export function calmStart(text: string): string {
  const words = text.split(' ');
  let end = 0;
  while (end < words.length) {
    const word = words[end] as string;
    const letters = word.replace(/[^A-Za-z]/g, '');
    if (letters.length === 0 && end === 0) break;
    if (letters.length > 0 && letters !== letters.toUpperCase()) break;
    end += 1;
    if (/[:.]$/.test(word)) break;
  }
  const shouted = words.slice(0, end).filter((w) => w.replace(/[^A-Za-z]/g, '').length > 1);
  if (shouted.length === 0) return text;
  const calm = words.slice(0, end).map((word, index) => {
    const letters = word.replace(/[^A-Za-z]/g, '');
    if (KEEP_UPPER.has(letters)) return word;
    const lower = word.toLowerCase();
    return index === 0 ? lower.charAt(0).toUpperCase() + lower.slice(1) : lower;
  });
  return [properNames(calm.join(' ')), ...words.slice(end)].join(' ');
}

const ASK = new RegExp(
  [
    String.raw`\b(say yes|please|tell a session|clear it|open the pane|approve|approval|sign in|signed out|your call|decide|confirm|needs? you|reply to|answer (him|her|them)|check (it|them|the)|pick one|choose)\b`,
    String.raw`\bneeds? ${WHO}`,
    String.raw`${WHO} (?:must|should|needs)\b`,
  ].join('|'),
  'iu',
);

function classify(lead: string): { kind: WaitingKind; done: boolean } {
  if (/^\(?done\b/i.test(lead)) return { kind: 'note', done: true };
  if (/^briefs? ready\b/i.test(lead)) return { kind: 'brief', done: false };
  if (/^BOOKED\b/.test(lead)) return { kind: 'booked', done: false };
  if (/^CHANGED\b/.test(lead)) return { kind: 'changed', done: false };
  if (/^CALL\b/.test(lead)) return { kind: 'call', done: false };
  if (/^WARM LEADS?\b/.test(lead)) return { kind: 'lead', done: false };
  if (/^ANSWERED\b/.test(lead)) return { kind: 'answered', done: false };
  if (ASK.test(lead)) return { kind: 'ask', done: false };
  return { kind: 'note', done: false };
}

/** "three of your connections…" becomes "Three of your connections…". Names such as "eBay" stay as written. */
export function capitalStart(text: string): string {
  return /^[a-z]+(?=[\s,.:;!?]|$)/.test(text) ? text.charAt(0).toUpperCase() + text.slice(1) : text;
}

const BRIEF_FILE = /interviews\/briefs\/(?!all-calls\.)([A-Za-z0-9_-]{1,64})\.(?:html|pdf)/;

function parseWaiting(lines: string[], now: Date): WaitingEntry[] {
  return bullets(lines).map((bullet) => {
    const whole = [bullet.text, ...bullet.subs].join(' ');
    const stamp = parseLooseStamp(bullet.text, now);
    const { kind, done } = classify(stamp.rest);
    const calm = plain(calmStart(stamp.rest));
    const title = capitalStart(firstSentence(calm, 120, 40));
    const rest = [calm.slice(title.replace(/…$/, '').length).trim(), ...bullet.subs.map(plain)]
      .filter(Boolean)
      .join(' ');
    return {
      id: shortId('waiting', bullet.text),
      kind,
      done,
      title,
      detail: rest.replace(/^[.,;:]\s*/, ''),
      at: stamp.at,
      full: plain(whole),
      briefId: BRIEF_FILE.exec(whole)?.[1] ?? null,
    };
  });
}

/** A rule's headline, without the "(<first name>, date)" that may follow it. */
const RULE_HEAD = new RegExp(String.raw`^(.{8,90}?)(?:\s*\((?:${FOUNDER})[^)]*\))?[:.](?=\s)`);

function parseRules(lines: string[], now: Date): RuleItem[] {
  return bullets(lines).map((bullet) => {
    const stamp = parseLooseStamp(bullet.text, now);
    const calm = plain(calmStart(stamp.rest));
    // A headline ends at the first colon or full stop when it comes early.
    const head = RULE_HEAD.exec(calm);
    const title = head ? (head[1] as string) : firstSentence(calm, 90);
    const text = [calm, ...bullet.subs.map(plain)].join(' ');
    return { id: shortId('rule', bullet.text), when: stamp.when, title: capitalStart(clip(title, 90)), text };
  });
}

function parseDoFirst(lines: string[]): DoFirstItem[] {
  const out: DoFirstItem[] = [];
  for (const bullet of bullets(lines)) {
    const box = /^\[( |x|X)\]\s+(.*)$/.exec(bullet.text);
    if (!box) continue;
    out.push({
      id: shortId('dofirst', box[2] as string),
      done: box[1] !== ' ',
      text: plain([box[2] as string, ...bullet.subs].join(' ')),
    });
  }
  return out;
}

const RUN_LINE =
  /^(\d{4}-\d{2}-\d{2})(?:[ T](\d{1,2}:\d{2})(?:\s*[-–]\s*\d{1,2}:\d{2})?)?(?:\s+Riyadh)?((?:\s*\([^)]*\))*)\s*:\s*(.*)$/;

/** A run log entry that waits for the founder. */
const NEEDS_FOUNDER = new RegExp(
  [
    String.raw`\b(?:Flag|Blocked):`,
    String.raw`\b(?:needs|waiting on) ${WHO}`,
    String.raw`${WHO} (?:must|should)\b`,
    String.raw`\bneeds you\b`,
  ].join('|'),
  'iu',
);

function parseRuns(lines: string[]): StateFile['runs'] {
  const out: Array<StateFile['runs'][number] & { order: number }> = [];
  bullets(lines).forEach((bullet, order) => {
    const m = RUN_LINE.exec(bullet.text);
    const details = bullet.subs.map(plain);
    if (!m) {
      out.push({
        id: shortId('run', bullet.text),
        at: null,
        when: null,
        kind: 'note',
        text: plain(bullet.text),
        details,
        flag: 'none',
        order,
      });
      return;
    }
    const when = riyadhToDate(m[1] as string, m[2] ?? '00:00');
    const labels = [...(m[3] ?? '').matchAll(/\(([^)]*)\)/g)].map((x) => (x[1] as string).trim());
    const kind = (labels[0] ?? 'run').split(',')[0]?.trim().toLowerCase() || 'run';
    const text = plain(m[4] as string);
    const everything = [text, ...details].join(' ');
    const flag: RunEntry['flag'] = /\bBOOKED\b/.test(everything)
      ? 'booked'
      : NEEDS_FOUNDER.test(everything)
        ? 'needs-you'
        : 'none';
    out.push({ id: shortId('run', bullet.text), at: isoOrNull(when), when, kind, text, details, flag, order });
  });
  // The file is not strictly in time order: sort by time, newest first, later lines first on a tie.
  out.sort((a, b) => (b.when?.getTime() ?? 0) - (a.when?.getTime() ?? 0) || b.order - a.order);
  return out.map(({ order: _order, ...run }) => run);
}

export function parseState(text: string, now: Date): StateFile {
  const map = sections(text);
  return {
    doFirst: parseDoFirst(pick(map, 'do first')),
    rules: parseRules(pick(map, 'standing facts', 'rules'), now),
    waiting: parseWaiting(pick(map, 'waiting on', 'waiting'), now),
    runs: parseRuns(pick(map, 'run log')),
  };
}

const cache = new Cache<StateFile>();

export function readState(now: Date): StateFile {
  // The minute is part of the key: stamps without a year are resolved against "now".
  const day = now.toISOString().slice(0, 10);
  return cache.get(`${signature([PATHS.stateFile])}|${day}`, () => parseState(readText(PATHS.stateFile), now));
}

/** The first link in a waiting entry, for its button. */
export function entryLink(entry: WaitingEntry): ReturnType<typeof findLink> {
  return findLink(entry.full);
}
