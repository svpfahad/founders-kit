// Relay's own list of the emails it sent and the drafts it kept (sent.jsonl), one line each. The limits, "already
// answered" and "three answers a day" are all counted from it, so one bad line must never hide the others.
import fs from 'node:fs';
import path from 'node:path';
import { canon } from './address.ts';
import { FILES, HOME_DIR, ensureHome } from './config.ts';
import { RelayError } from './errors.ts';

export interface SentLine {
  at: string;
  kind?: string;
  /** 'kfupm': from the KFUPM mailbox. Not there: from Gmail. */
  channel?: string;
  to?: string;
  cc?: string[];
  subject?: string;
  eventId?: string;
  thread?: string | null;
  /** Kept as a draft, not sent. */
  drafted?: boolean;
  /** The mail server refused it. */
  failed?: string;
  /** Send was pressed and Relay could not see how it went. It counts as sent. */
  unsure?: boolean;
}

/** Did this email leave, as far as Relay knows? */
export const went = (l: SentLine): boolean => !l.drafted && !l.failed;

/**
 * All lines, oldest first. A line that was cut off (the Mac went down while it was written) is left out. Throws when
 * the list is there and cannot be read: then nobody knows what was sent, and nothing more may go out.
 */
export function sentLines(): SentLine[] {
  let raw: string;
  try {
    raw = fs.readFileSync(FILES.sent, 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw new RelayError('sent_list_unreadable', `Not sent: Relay cannot read its own list of sent emails (${(e as NodeJS.ErrnoException).code ?? 'unknown'}).`);
  }
  const out: SentLine[] = [];
  for (const line of raw.split('\n')) {
    try {
      const l = JSON.parse(line) as SentLine | null;
      if (l && typeof l === 'object' && typeof l.at === 'string') out.push(l);
    } catch {
      // an empty line, or one that was cut off
    }
  }
  return out;
}

/** Adds a line. After a line that was cut off it starts a new one, so that it does not become part of the torn one. */
export function addSentLine(entry: Omit<SentLine, 'at'> & Record<string, unknown>): void {
  ensureHome();
  let start = '';
  try {
    const fd = fs.openSync(FILES.sent, 'r');
    try {
      const { size } = fs.fstatSync(fd);
      const last = Buffer.alloc(1);
      if (size > 0 && fs.readSync(fd, last, 0, 1, size - 1) === 1 && last[0] !== 10) start = '\n';
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    // no list yet
  }
  fs.appendFileSync(FILES.sent, `${start}${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`, { mode: 0o600 });
}

const ANSWERS = () => path.join(HOME_DIR, 'answers.jsonl');

/**
 * Keeps the text of an answer to somebody. Their next mail quotes it, and Relay has to know those lines as the
 * founder's. A text that cannot be kept costs a draft later, never a wrong mail, so nothing here throws.
 */
export function keepAnswer(to: string, text: string): void {
  try {
    ensureHome();
    fs.appendFileSync(ANSWERS(), `\n${JSON.stringify({ to: canon(to), text })}\n`, { mode: 0o600 });
  } catch {
    // see above
  }
}

/** The texts of the answers written to this address, the newest thirty. */
export function keptAnswers(to: string): string[] {
  try {
    const out: string[] = [];
    for (const line of fs.readFileSync(ANSWERS(), 'utf8').split('\n')) {
      try {
        const kept = JSON.parse(line) as { to: string; text: string };
        if (kept.to === canon(to)) out.push(kept.text);
      } catch {
        // an empty line, or one that was cut off
      }
    }
    return out.slice(-30);
  } catch {
    return [];
  }
}
