// Sends the prepared email queue (queue/send-queue.csv) by script: no model, no browser.
// Each row already holds its subject and body. The project's own log (queue/sent-log.csv) stays the record.
import path from 'node:path';
import { HOME_DIR, config, ensureHome, isProtected, riyadhStamp, stage02 } from './config.ts';
import { readMode } from './control.ts';
import { appendCsvRow, readCsvStrict } from './csv.ts';
import { RelayError, describe } from './errors.ts';
import { loadSentIndex, refreshSentIndex, withImap, type SentIndex } from './gmail/imap.ts';
import { openSender } from './gmail/send.ts';
import { STALE_MS, ownsLock, touchLock, tryLock, unlock } from './lock.ts';
import { doNotContact } from './donotcontact.ts';
import { loggedAddresses, normalise } from './prospects.ts';

export interface QueueRow {
  qno: number;
  email: string;
  person: string;
  organisation: string;
  subject: string;
  body: string;
}

export type Range = [number, number];

/** "51-100,1-50" -> [[51,100],[1,50]]. The order given is the order sent. */
export function parseRanges(text: string): Range[] {
  const out: Range[] = [];
  for (const part of text.split(',').map((p) => p.trim()).filter(Boolean)) {
    const m = /^(\d+)(?:-(\d+))?$/.exec(part);
    if (!m) throw new RelayError('usage', `"${part}" is not a row range. Write ranges like 51-100,1-50.`);
    const a = Number(m[1]);
    const b = Number(m[2] ?? m[1]);
    if (a > b) throw new RelayError('usage', `The range ${part} runs backwards.`);
    out.push([a, b]);
  }
  if (out.length === 0) throw new RelayError('usage', 'Give the rows to send, for example --rows 51-100,1-50.');
  return out;
}

export function readQueue(): QueueRow[] {
  return readCsvStrict(stage02('queue', 'send-queue.csv'))
    .map((r) => ({ qno: Number(r.qno), email: normalise(r.email ?? ''), person: r.person ?? '', organisation: r.organisation ?? '', subject: r.subject ?? '', body: r.body ?? '' }))
    .filter((r) => Number.isInteger(r.qno) && r.qno > 0);
}

interface Logged {
  qnos: Set<number>;
  emails: Set<string>;
}

function readLogged(): Logged {
  const rows = readCsvStrict(stage02('queue', 'sent-log.csv'));
  return { qnos: new Set(rows.map((r) => Number(r.qno)).filter((n) => Number.isInteger(n))), emails: loggedAddresses() };
}

export interface QueuePlan {
  /** Rows that would be sent, in order. */
  next: QueueRow[];
  /** Rows in the ranges that the log already has. */
  alreadyLogged: number;
  /** Rows whose address the log already has under another row number. */
  duplicateAddress: number[];
  /** Rows whose address already got an outreach email according to Gmail's Sent folder. */
  alreadyInSent: number[];
  /** Rows whose address or person the founder marked "do not contact". Never sent, and not a problem with the run. */
  doNotContact: number[];
  /** "Do not contact" marks that name nobody, so they block nobody: whoever reads the plan must see them. */
  unusableMarks: string[];
  /** What the do-not-contact check could use only in part, for whoever plans the run. */
  notices: string[];
}

/** Which rows are still to send. Pure: reads the files, changes nothing. */
export function planQueue(ranges: Range[], index: SentIndex, max = Infinity): QueuePlan {
  const queue = new Map(readQueue().map((r) => [r.qno, r]));
  const logged = readLogged();
  const plan: QueuePlan = { next: [], alreadyLogged: 0, duplicateAddress: [], alreadyInSent: [], doNotContact: [], unusableMarks: [], notices: [] };
  const taken = new Set<string>();
  const blocked = doNotContact();
  plan.unusableMarks = blocked.unusable;
  plan.notices = blocked.notices;
  for (const [a, b] of ranges) {
    for (let qno = a; qno <= b; qno++) {
      const row = queue.get(qno);
      if (!row) continue;
      if (logged.qnos.has(qno)) plan.alreadyLogged++;
      else if (blocked.match(row.email, row.person) || isProtected(row.email)) plan.doNotContact.push(qno);
      else if (logged.emails.has(row.email) || taken.has(row.email)) plan.duplicateAddress.push(qno);
      else if (index.sentTo[row.email]) plan.alreadyInSent.push(qno);
      else if (plan.next.length < max) {
        plan.next.push(row);
        taken.add(row.email);
      }
    }
  }
  return plan;
}

export interface QueueResult {
  ok: boolean;
  mode: 'watch' | 'live';
  sent: number;
  drafted: number;
  skipped: number;
  problems: string[];
  /** Rows left out because the person is marked "do not contact". */
  doNotContact: number[];
  stopped: string | null;
  left: number;
}

const LOCK = path.join(HOME_DIR, 'queue.lock');

function takeLock(): void {
  ensureHome();
  if (!tryLock(LOCK, STALE_MS)) throw new RelayError('queue_running', 'A queue run is already going.');
}

function dropLock(): void {
  unlock(LOCK);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const STOP_CODES = new Set(['gmail_limit', 'daily_limit', 'blocked', 'gmail_login_failed', 'no_secret', 'gmail_unreachable']);

export interface QueueOptions {
  ranges: Range[];
  max: number;
  /** Seconds between two emails: a random wait between the two numbers. */
  gap?: [number, number];
  log?: (line: string) => void;
}

/**
 * Sends up to `max` unsent rows. Before every email it reads the project's log and Gmail's Sent folder
 * again, so a row another sender sent in the meantime is not sent twice.
 */
export async function sendQueue(opts: QueueOptions): Promise<QueueResult> {
  const mode = readMode();
  const gap = opts.gap ?? [config().limits.minGapSeconds, config().limits.maxGapSeconds];
  const result: QueueResult = { ok: true, mode, sent: 0, drafted: 0, skipped: 0, problems: [], doNotContact: [], stopped: null, left: 0 };
  const fake = Boolean(process.env.RELAY_FAKE_SMTP);
  const refresh = async () => (fake ? loadSentIndex() : withImap((c) => refreshSentIndex(c)));
  takeLock();
  const beat = setInterval(() => touchLock(LOCK), 60_000);
  const sender = openSender();
  try {
    let index = await refresh();
    let done = 0;
    const skipped = new Set<number>();
    while (done < opts.max) {
      // Gmail's Sent folder is read again before every email: a row another sender just sent is seen within seconds.
      if (done > 0) index = await refresh();
      const plan = planQueue(opts.ranges, index, 1);
      if (done === 0 && plan.unusableMarks.length > 0) opts.log?.(`warning: ${plan.unusableMarks.length} "do not contact" mark(s) name nobody and block nobody yet (./relay blocked)`);
      // A row whose address already shows in Gmail's Sent folder gets its missing log line, so both records agree.
      if (mode === 'live') {
        for (const qno of plan.alreadyInSent) {
          const row = readQueue().find((r) => r.qno === qno);
          if (row) appendCsvRow(stage02('queue', 'sent-log.csv'), [String(qno), row.email, 'sent', riyadhStamp(new Date(), true), 'Relay: already in Gmail Sent folder, not sent again']);
        }
      }
      for (const qno of [...plan.duplicateAddress, ...plan.alreadyInSent, ...plan.doNotContact]) skipped.add(qno);
      result.skipped = skipped.size;
      // Left out, and reported on their own: a row the founder blocked is not a problem with the run.
      for (const qno of plan.doNotContact) {
        if (result.doNotContact.includes(qno)) continue;
        result.doNotContact.push(qno);
        opts.log?.(`left out ${qno}: marked do not contact`);
      }
      const row = plan.next[0];
      if (!row) break;
      // After a long sleep of the Mac another queue run may have taken over: two of them must not pick the same row.
      if (!ownsLock(LOCK)) {
        result.stopped = 'another queue run took over (this Mac slept): this one sends nothing more';
        break;
      }
      try {
        const r = await sender.deliver({ kind: 'queue', to: row.email, subject: row.subject, text: row.body, qno: String(row.qno) });
        if (r.sent) {
          result.sent++;
          opts.log?.(`sent ${row.qno} ${row.email}`);
          let missed = r.unrecorded;
          try {
            appendCsvRow(stage02('queue', 'sent-log.csv'), [String(row.qno), row.email, 'sent', riyadhStamp(new Date(), true), `Relay: sent by script, Cc ${r.cc.join(' ')}`]);
          } catch {
            missed = [missed, 'its line in sent-log.csv'].filter(Boolean).join(' and ');
          }
          if (missed) {
            result.stopped = `row ${row.qno} went out, but Relay could not write down ${missed}`;
            break;
          }
          if (r.unsure) {
            result.stopped = `row ${row.qno} may have gone out (the line to Gmail broke): look in Sent first. It counts as sent.`;
            break;
          }
        } else {
          result.drafted++;
          opts.log?.(`drafted ${row.qno} ${row.email} (${r.held ?? 'watch mode'})`);
          // In watch mode nothing is logged in the project, so the same row would come up again: stop after one pass.
          opts.ranges = opts.ranges.map(([a, b]) => (row.qno >= a && row.qno <= b ? ([row.qno + 1, b] as Range) : [a, b])).filter(([a, b]) => a <= b) as Range[];
        }
      } catch (e) {
        const d = describe(e);
        if (STOP_CODES.has(d.code)) {
          result.stopped = d.message;
          break;
        }
        // A row that breaks a rule is reported and passed over; it stays unsent in the project's log.
        result.problems.push(`row ${row.qno} (${row.email}): ${d.message}`);
        opts.log?.(`problem ${row.qno}: ${d.message}`);
        opts.ranges = opts.ranges.map(([a, b]) => (row.qno >= a && row.qno <= b ? ([row.qno + 1, b] as Range) : [a, b])).filter(([a, b]) => a <= b) as Range[];
        if (result.problems.length >= 5) {
          result.stopped = 'five rows had problems';
          break;
        }
      }
      done++;
      if (done < opts.max && !fake) await sleep((gap[0] + Math.random() * Math.max(0, gap[1] - gap[0])) * 1000);
    }
    result.left = planQueue(opts.ranges, loadSentIndex()).next.length;
    result.ok = result.stopped === null;
    return result;
  } finally {
    clearInterval(beat);
    sender.close();
    dropLock();
  }
}
