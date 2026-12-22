// The KFUPM watcher: looks at the Outlook inbox in Relay's own Chrome window about once a minute (a script,
// no model), classifies each new row with the same fixed rules as Gmail, and records the ones that matter.
// A real reply is opened once, saved as a snapshot, and marked unread again so the founder's mailbox looks untouched.
// Because only this process can use Relay's Chrome, it also sends the answers that wait for this mailbox (post.ts).
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from 'playwright-core';
import { closeReader, profileExists, readerContext, stillHeld, within } from '../browser.ts';
import { classify, type MailFacts } from '../classify.ts';
import { FILES, HOME_DIR, config, ensureHome, isOwnAddress, isProtected, stage02 } from '../config.ts';
import { readCsv } from '../csv.ts';
import { RelayError, describe } from '../errors.ts';
import { addEvent, eventId, WAKE_KINDS, type RelayEvent } from '../events.ts';
import { loadSentIndex } from '../gmail/imap.ts';
import { touchLock, tryLock, unlock } from '../lock.ts';
import { online, pauses, untilOnline } from '../network.ts';
import { hasSubjectMarker, isAddress, isFounder, loadProspects, loggedAddresses, normalise } from '../prospects.ts';
import { answerLive, stop, type AnswerJob, type Answered, type Hands } from './answer.ts';
import { chooseTab, hasInboxTabs, hasList, hasRow, markUnread, openFolder, openMessage, readInbox, scrollList, type InboxRead, type OutlookRow, type PaneRead, type RowKey } from './page.ts';
import { sentLines, went } from '../sentlog.ts';
import { recover, refuseAll, serve, waiting } from './post.ts';
import { newText, cutText, saveSnapshot } from './thread.ts';

const OUTLOOK_HOSTS = ['outlook.cloud.microsoft', 'outlook.office.com', 'outlook.office365.com'];
const SIGN_IN_HOSTS = ['login.microsoftonline.com', 'login.microsoft.com', 'login.live.com', 'login.windows.net', 'microsoftonline.com'];

export function inboxUrl(): string {
  return config().kfupm?.url ?? 'https://outlook.cloud.microsoft/mail/inbox';
}

function hostOf(url: string): string {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' ? u.host.toLowerCase() : '';
  } catch {
    return '';
  }
}

/**
 * What a page is, from its address alone. Outlook is an exact list of hosts; Microsoft's sign-in hosts match
 * with their subdomains. Relay reads and clicks on "outlook" pages only.
 */
export function pageKind(url: string): 'outlook' | 'sign_in' | 'other' {
  const host = hostOf(url);
  if (OUTLOOK_HOSTS.includes(host)) return 'outlook';
  if (SIGN_IN_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))) return 'sign_in';
  return 'other';
}

/** Is the page at the inbox? After an answer it was at Sent Items: its list must never be read as the inbox. */
export function atInbox(url: string): boolean {
  try {
    return /^\/mail\/(?:\d+\/)?(?:inbox\b.*|id\/.*)?$/.test(new URL(url).pathname);
  } catch {
    return false;
  }
}

export type TabRow = OutlookRow & { tab: string | null };

/**
 * A row's date text in sortable form: "Mon 3/2/2026 12:20 PM" gives "2026-03-02T12:20". No time zone is
 * applied. Outlook shows the mailbox's own zone, which need not be this Mac's (a university mailbox may show UTC while
 * the Mac is on Riyadh time), so these times are only ever compared with each other, never with the clock.
 */
export function shownTime(text: string): string | null {
  const m = /(\d{1,2})\/(\d{1,2})\/(\d{4}),? (\d{1,2}):(\d{2})\s*(AM|PM)?/i.exec(text);
  if (!m) return null;
  let month = Number(m[1]);
  let day = Number(m[2]);
  // Some regional formats write the day first. The weekday in the text tells which order it is.
  const weekday = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].indexOf(text.trim().slice(0, 3).toLowerCase());
  const falls = (mo: number, d: number) => mo <= 12 && d <= 31 && (weekday < 0 || new Date(Date.UTC(Number(m[3]), mo - 1, d)).getUTCDay() === weekday);
  if (!falls(month, day) && falls(day, month)) [month, day] = [day, month];
  let hour = Number(m[4]);
  if (m[6]) hour = (hour % 12) + (/pm/i.test(m[6]) ? 12 : 0);
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || Number(m[5]) > 59) return null;
  const two = (v: number) => String(v).padStart(2, '0');
  return `${m[3]}-${two(month)}-${two(day)}T${two(hour)}:${m[5]}`;
}

/** The page, as the watcher uses it. Tests replace it. */
export interface Driver {
  /**
   * The rows of the inbox, newest first in each tab. With `reached`, the list is scrolled down until a row that
   * was there at the last look comes into view, so that mail of a long gap is not missed.
   */
  read(reached?: (row: TabRow) => boolean): Promise<TabRow[]>;
  /** True when the last read stopped before it reached a row of the look before. */
  cut?(): boolean;
  /** Opens the row's message and reads it. */
  capture(row: TabRow): Promise<PaneRead>;
  /** Marks messages that `capture` opened unread again. Returns those where that did not work. Done last, once every text is saved. */
  unreadAgain(rows: TabRow[]): Promise<TabRow[]>;
  /** Answers a message through Outlook's form, and leaves the page at a fresh inbox. */
  answer?(job: AnswerJob): Promise<Answered>;
  close(): Promise<void>;
}

const SIGN_IN = 'Outlook asks for a sign-in. Run ./relay browser open, sign in there, then run ./relay browser done.';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let lastReload = 0;
/** The inbox showed its Focused and Other tabs in this process: a read without them is then a half-drawn page. */
let tabsSeen = false;
let readsWithoutTabs = 0;
/** At most this many screens are scrolled through in one tab: about 300 emails. */
const MAX_SCREENS = 12;
const UNREACHABLE = 'Outlook did not load: the connection failed.';

/** Where the lock on the reader's page is: one process at a time uses it. */
const PAGE_LOCK = path.join(HOME_DIR, 'locks', 'outlook-page.lock');

/** Waits for the message list. The address is looked at before every step: a page that left Outlook is not touched. */
async function waitForList(page: Page): Promise<boolean> {
  for (let i = 0; i < listWait.tries && pageKind(page.url()) === 'outlook'; i++) {
    if (await page.evaluate(hasList).catch(() => false)) return true; // the page may be navigating: look again
    await sleep(listWait.everyMs);
  }
  return false;
}

/**
 * The reader's Outlook page. The reader is Relay's own Chrome, driven over a private pipe. The moment its page
 * is anywhere but on Outlook (a sign-in page, above all) the whole reader is shut, so that nothing of Relay's
 * is attached to a page where a password could be typed.
 */
async function openLive(): Promise<Driver> {
  const context = await readerContext();
  const leave = async (): Promise<never> => {
    // A page that never loaded (still blank, or Chrome's own error page) is not a sign-in page: it is tried again,
    // and the founder is not asked to sign in.
    const failed = reading !== null && /^(?:chrome-error:|chrome:|about:blank)/.test(reading.url());
    await closeReader(context);
    if (failed) throw new RelayError('outlook_unreachable', UNREACHABLE);
    throw new RelayError('outlook_sign_in', SIGN_IN);
  };
  const onOutlook = (p: Page) => pageKind(p.url()) === 'outlook';
  let reading: Page | null = null;
  try {
    // One tab only. Anything else Outlook may have opened is closed without being read.
    const pages = context.pages();
    const page = pages.find(onOutlook) ?? pages[0] ?? (await context.newPage());
    reading = page;
    for (const other of context.pages()) if (other !== page) await other.close().catch(() => undefined);
    // An open page keeps showing its old list when the internet is gone: that must not pass for a look at the inbox.
    if (!(await online(new URL(inboxUrl()).hostname))) throw new RelayError('outlook_unreachable', 'This Mac is offline, so the KFUPM inbox cannot be read.');
    let loaded = false;
    let failed = false;
    const load = async () => {
      loaded = true;
      await page.goto(inboxUrl(), { waitUntil: 'domcontentloaded', timeout: 45_000 }).catch(() => {
        failed = true;
      });
    };
    if (!onOutlook(page)) {
      if (page.url() !== 'about:blank' && !page.url().startsWith('chrome://')) return await leave();
      await load();
    } else if (Date.now() - lastReload > 10 * 60_000 || !atInbox(page.url())) {
      // The list updates itself, but a windowless page may fall behind: reload it every 10 minutes.
      lastReload = Date.now();
      await load();
    }
    if (failed) {
      // The old page may still be there, or a half-loaded sign-in page: neither is read, and neither asks for a sign-in.
      await closeReader(context);
      throw new RelayError('outlook_unreachable', UNREACHABLE);
    }
    // A sign-in that renews itself passes through Microsoft's page and comes back within seconds. Only the address
    // is watched meanwhile; nothing is run on that page.
    for (let i = 0; loaded && i < signInWait.tries && pageKind(page.url()) !== 'outlook' && !/^(?:chrome-error:|chrome:|about:blank)/.test(page.url()); i++) await sleep(signInWait.everyMs);
    if (!onOutlook(page)) return await leave();
    if (!(await waitForList(page))) {
      if (!onOutlook(page)) return await leave();
      throw new RelayError('outlook_unreadable', 'Outlook is open but its message list did not appear. Relay reads Outlook in English only: set the language of Outlook to English (Settings, General, Language). If it is English already, the page layout has changed.');
    }
    // The Focused and Other tabs are drawn a moment after the list. A read before they are there would take the
    // Focused list for the whole inbox, so they get a few seconds.
    for (let i = 0; loaded && i < tabWait.tries; i++) {
      if (!onOutlook(page)) return await leave();
      if (await page.evaluate(hasInboxTabs)) break;
      await sleep(tabWait.everyMs);
    }
    if (!onOutlook(page)) return await leave();
    lastReload ||= Date.now();
    /** Loads the inbox afresh: nothing is selected then, and the list is at its top. */
    const reload = async (): Promise<void> => {
      failed = false;
      await load();
      lastReload = 0; // if this load does not work out, the next look loads the page again
      if (failed || !onOutlook(page) || !(await waitForList(page))) throw new RelayError('outlook_unreachable', UNREACHABLE);
      for (let i = 0; tabsSeen && i < tabWait.tries && onOutlook(page) && !(await page.evaluate(hasInboxTabs)); i++) await sleep(tabWait.everyMs);
      lastReload = Date.now();
    };
    // Every step looks at the address first: a page that left Outlook is never read or clicked.
    const on = async <T>(fn: () => Promise<T>): Promise<T> => {
      if (!onOutlook(page)) return leave();
      return fn();
    };
    let cut = false;
    /** One tab's rows, from the ones drawn now down to the first screen that ends with a row already known. */
    const readDown = async (first: InboxRead, tab: string | null, reached?: (row: TabRow, all: TabRow[]) => boolean): Promise<TabRow[]> => {
      const rows = new Map<string, TabRow>();
      let view = first.rows;
      let screens = 0;
      for (;;) {
        const drawn = view.map((r) => ({ ...r, time: shownTime(r.timeText), tab }));
        for (const r of drawn) rows.set(`${r.convId}|${r.timeText}|${r.from}`, r);
        // The list is newest first; pinned rows may stand above, so the last dated row decides.
        const last = drawn.filter((r) => r.time).at(-1);
        if (!reached || !last || reached(last, [...rows.values()])) break;
        if (screens >= MAX_SCREENS) {
          cut = true;
          break;
        }
        touchLock(PAGE_LOCK);
        if (!(await on(() => page.evaluate(scrollList, 'down' as const)))) {
          // The end of the list, or older mail that Outlook did not load. A list that fills the pane (25 rows, or
          // some fewer when they are tall) ends with mail that is known, unless something is missing: that is
          // said, not hidden. A tab with a few new emails and nothing else is no gap.
          if (rows.size >= 15) cut = true;
          break;
        }
        screens++;
        const next = await on(() => page.evaluate(readInbox));
        if (!next.list) {
          cut = true;
          break;
        }
        view = next.rows;
      }
      if (screens > 0) await on(() => page.evaluate(scrollList, 'top' as const));
      return [...rows.values()];
    };
    const read = (reached?: (row: TabRow) => boolean): Promise<TabRow[]> =>
      on(async () => {
        cut = false;
        const first = await page.evaluate(readInbox);
        if (!first.list) throw new RelayError('outlook_unreadable', 'Outlook\'s message list is not on the page.');
        if (!first.tabs.includes('Other')) {
          // An inbox that showed its two tabs before and shows none now is half drawn: this look is given up.
          // After five such looks in a row the tabs are taken to be switched off (Focused Inbox turned off).
          if (tabsSeen && ++readsWithoutTabs < 5) throw new RelayError('outlook_unreadable', 'Outlook\'s Focused and Other tabs are not on the page yet.');
          tabsSeen = false;
          return readDown(first, null, reached);
        }
        tabsSeen = true;
        readsWithoutTabs = 0;
        const rows: TabRow[] = [];
        try {
          for (const tab of ['Focused', 'Other']) {
            if (!(await on(() => page.evaluate(chooseTab, tab)))) throw new RelayError('outlook_unreadable', `Outlook's ${tab} tab could not be opened.`);
            let r = await on(() => page.evaluate(readInbox));
            // Right after the page is loaded the other tab's list takes a moment to be drawn.
            for (let i = 0; i < tabWait.tries && (!r.list || r.tab !== tab); i++) {
              await sleep(tabWait.everyMs);
              r = await on(() => page.evaluate(readInbox));
            }
            if (!r.list || r.tab !== tab) throw new RelayError('outlook_unreadable', `Outlook's ${tab} list could not be read.`);
            rows.push(...(await readDown(r, tab, reached)));
          }
        } finally {
          if (onOutlook(page)) await page.evaluate(chooseTab, 'Focused').catch(() => undefined);
        }
        return rows;
      });
    const key = (r: OutlookRow): RowKey => ({ convId: r.convId, timeText: r.timeText, from: r.from });
    /** Scrolls to a row that is further down than the rows drawn now. Returns how many screens that took. */
    const toRow = async (row: TabRow): Promise<number> => {
      let screens = 0;
      // The list may still be being drawn, after a change of tab above all.
      for (let i = 0; i < 6 && !(await on(() => page.evaluate(hasRow, key(row)))); i++) await sleep(tabWait.everyMs);
      while (screens < MAX_SCREENS && !(await on(() => page.evaluate(hasRow, key(row)))) && (await on(() => page.evaluate(scrollList, 'down' as const)))) screens++;
      return screens;
    };
    const capture = (row: TabRow) =>
      on(async () => {
        if (row.tab) await page.evaluate(chooseTab, row.tab);
        let screens = 0;
        try {
          screens = await toRow(row);
          return await on(() => page.evaluate(openMessage, key(row)));
        } finally {
          if (screens > 0 && onOutlook(page)) await page.evaluate(scrollList, 'top' as const).catch(() => undefined);
          if (row.tab && row.tab !== 'Focused' && onOutlook(page)) await page.evaluate(chooseTab, 'Focused').catch(() => undefined);
        }
      });
    /**
     * The founder's mailbox should look as it was left. Outlook marks an opened message read when the view changes after
     * it, not when it is opened. So the view is changed first, then the messages are
     * marked unread, and then the page is loaded afresh: nothing stays selected that the next look would mark read.
     */
    const unreadAgain = (rows: TabRow[]) =>
      on(async () => {
        const left: TabRow[] = [];
        if (rows.some((r) => r.tab)) {
          await on(() => page.evaluate(chooseTab, 'Other'));
          await on(() => page.evaluate(chooseTab, 'Focused'));
        } else await reload();
        for (const row of rows) {
          if (row.tab) await on(() => page.evaluate(chooseTab, row.tab as string));
          await toRow(row);
          if (!(await on(() => page.evaluate(markUnread, key(row))))) left.push(row);
          await on(() => page.evaluate(scrollList, 'top' as const));
        }
        await sleep(markWait.ms); // the change is on its way to the server
        await reload().catch(() => undefined); // the marks are set: the next look loads the page again
        return left;
      });
    const hands: Hands = {
      page,
      on,
      reload,
      beat: () => touchLock(PAGE_LOCK),
      folder: async (name, back) => {
        const open = await on(() => page.evaluate(openFolder, name));
        if (!open) return stop(`Outlook's ${name} folder did not open`);
        // Drafts is often empty. Sent Items never is: "nothing there" is not believed, an answer of yours could be missed.
        if (open.items === 0 && name === 'drafts') return [];
        const first = await on(() => page.evaluate(readInbox));
        if (!first.list) return stop(`Outlook's ${name} folder could not be read`);
        cut = false;
        const rows = await readDown(first, null, back);
        if (cut) return stop(`Outlook's ${name} folder could not be read back to their message`);
        return rows;
      },
      open: async (row) => {
        if (!(await on(() => page.evaluate(openFolder, 'inbox' as const)))) return stop('the inbox did not open again');
        if (row.tab && !(await on(() => page.evaluate(chooseTab, row.tab as string)))) return stop(`Outlook's ${row.tab} tab did not open`);
        await toRow(row);
        return on(() => page.evaluate(openMessage, key(row)));
      },
    };
    const answer = async (job: AnswerJob): Promise<Answered> => {
      try {
        return await answerLive(hands, job);
      } finally {
        // Back to the inbox with nothing open. When that fails, the next look loads the page again.
        if (onOutlook(page)) await reload().catch(() => undefined);
      }
    };
    // The reader stays open between looks; the process that owns it closes it (closeReader).
    return { read, cut: () => cut, capture, unreadAgain, answer, close: async () => undefined };
  } catch (e) {
    // After any failure the reader starts afresh next time.
    if (!(e instanceof RelayError && e.code === 'outlook_sign_in')) await closeReader(context);
    throw e;
  }
}

/**
 * The wait between two looks. An answer that waits to be sent ends it early, because it goes out right after a
 * look. While Outlook cannot be read, such an answer is refused instead: whoever wrote it keeps it as a draft.
 * One step is always waited: when the look before was skipped (another process has the page), looking again at once
 * would leave this process no time for anything else, the Gmail connection above all.
 */
async function nap(ms: number): Promise<void> {
  const until = Date.now() + ms;
  do {
    await sleep(Math.min(napStep.ms, Math.max(until - Date.now(), 1)));
    if (!waiting()) continue;
    if (health.state === 'ok') return;
    refuseAll(whyNotNow());
  } while (Date.now() < until);
}
export const napStep = { ms: 1500 };

function whyNotNow(): string {
  if (health.state === 'needs_sign_in') return 'KFUPM Outlook needs your sign-in.';
  if (health.state === 'not_set_up') return 'KFUPM Outlook is not set up yet.';
  return `KFUPM Outlook cannot be used right now (${health.lastError ?? 'unknown'}).`;
}

export const seams = { open: openLive, sleep: nap };
/** How long openLive waits for the message list, and then for the two tabs. Tests shorten both. */
export const listWait = { tries: 60, everyMs: 500 };
/** How long Outlook gets to send "unread" to the server before the page is loaded again. */
export const markWait = { ms: 2500 };
/** How long a page that passes through the sign-in address gets to come back by itself. */
export const signInWait = { tries: 30, everyMs: 500 };
/** The longest that opening, reading and opening one message may take before the page counts as frozen. */
export const limits = { openMs: 3 * 60_000, readMs: 5 * 60_000, captureMs: 3 * 60_000, unreadMs: 2 * 60_000, unreadEachMs: 10_000 };
export const tabWait = { tries: 16, everyMs: 500 };

interface State {
  /**
   * Rows already dealt with: "<conversation id>|<shown time>|<sender>". Files written by an earlier version have
   * "<conversation id>|<date text>": they are read as "<conversation id>|<shown time>", good for any sender.
   */
  seen: string[];
  /** When Relay started watching this mailbox, by the Mac's clock. For the record only. */
  since: string;
  /**
   * The newest time any row showed when Relay started watching, as Outlook showed it ("2027-03-14T04:10").
   * Mail that shows an older time was in the inbox before: never an event. It is compared only with other
   * shown times, so the mailbox's time zone does not matter. Null when no row's time could be read.
   */
  sinceShown: string | null;
}

/** A shown time in its sortable form. */
const TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d$/;
/** How many dealt-with rows are remembered. Rows in view are always kept. */
const REMEMBER = 2000;

/** The newest of these shown times, or null. */
function newest(times: (string | null)[]): string | null {
  return times.reduce<string | null>((max, t) => (t && (!max || t > max) ? t : max), null);
}

function loadState(): State | null {
  try {
    const raw = JSON.parse(fs.readFileSync(FILES.outlookState, 'utf8')) as Partial<State>;
    if (!Array.isArray(raw.seen) || typeof raw.since !== 'string') return null;
    // A state file from an earlier version has no shown time: it is worked out from the bookmarked rows' own
    // date texts (each key ends with one).
    const seen = raw.seen.map((key) => {
      const parts = String(key).split('|');
      return parts.length === 2 ? `${parts[0]}|${shownTime(parts[1] ?? '') ?? parts[1]}` : String(key);
    });
    const sinceShown = typeof raw.sinceShown === 'string' ? raw.sinceShown : newest(seen.map((key) => TIME.exec(key.split('|')[1] ?? '')?.[0] ?? null));
    return { seen, since: raw.since, sinceShown };
  } catch {
    return null;
  }
}

function saveState(state: State): void {
  ensureHome();
  if (state.seen.length > REMEMBER) {
    // What is forgotten stays old: when the founder clears newer mail away, those rows come back into view and must not
    // count as new. (A time later than everything remembered would be a misread one: it is not used.)
    const times = (keys: string[]) => keys.map((k) => k.split('|')[1] ?? '').filter((t) => TIME.test(t));
    const kept = state.seen.slice(-REMEMBER);
    const latest = newest(times(kept));
    const forgotten = newest(times(state.seen.slice(0, -REMEMBER)).filter((t) => latest !== null && t <= latest));
    if (forgotten && (!state.sinceShown || forgotten >= state.sinceShown)) state.sinceShown = moved(forgotten, 1);
    state.seen = kept;
  }
  const tmp = `${FILES.outlookState}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ since: state.since, sinceShown: state.sinceShown, seen: state.seen }), { mode: 0o600 });
  fs.renameSync(tmp, FILES.outlookState);
}

export interface OutlookHealth {
  state: 'ok' | 'needs_sign_in' | 'not_set_up' | 'error';
  lastCheckAt: string | null;
  lastOkAt: string | null;
  lastEventAt: string | null;
  lastError: string | null;
  lastErrorAt: string | null;
  rows: number;
  pid: number;
  writtenAt: string;
}

const health: OutlookHealth = { state: 'not_set_up', lastCheckAt: null, lastOkAt: null, lastEventAt: null, lastError: null, lastErrorAt: null, rows: 0, pid: process.pid, writtenAt: '' };

function saveHealth(): void {
  try {
    ensureHome();
    health.writtenAt = new Date().toISOString();
    fs.writeFileSync(FILES.outlookHealth, JSON.stringify(health), { mode: 0o600 });
  } catch {
    // Health is for display only.
  }
}

export function readOutlookHealth(): OutlookHealth | null {
  try {
    return JSON.parse(fs.readFileSync(FILES.outlookHealth, 'utf8')) as OutlookHealth;
  } catch {
    return null;
  }
}

/** Addresses that got an outreach email from the KFUPM mailbox, by the project's log and Relay's own. */
export function kfupmSentTo(): Set<string> {
  const out = new Set<string>();
  for (const row of readCsv(stage02('queue', 'sent-log.csv'))) {
    const a = normalise(row.email ?? '');
    if (isAddress(a) && /kfupm outlook/i.test(row.note ?? '')) out.add(a);
  }
  try {
    for (const l of sentLines()) if (l.channel === 'kfupm' && l.to && went(l)) out.add(normalise(l.to));
  } catch {
    // Relay's own list cannot be read: the look goes on, and an answer to such a person waits for the founder
  }
  return out;
}

export function factsOfRow(row: OutlookRow, known: { prospects: Map<string, unknown>; sentTo: Record<string, unknown>; logged: Set<string> }): MailFacts {
  const from = normalise(row.from);
  return {
    fromAddress: from,
    fromName: row.name,
    subject: row.subject,
    headers: {}, // Outlook's list shows no headers: automatic mail is recognised by sender and subject only
    inOutreachThread: false,
    knownAddress: known.prospects.has(from) || Boolean(known.sentTo[from]) || known.logged.has(from),
    subjectMarker: hasSubjectMarker(row.subject),
    own: isFounder(from, row.name),
    protected: isProtected(from),
  };
}

export interface WatchOptions {
  /** Send the answers that wait for this mailbox. Only the background watcher does. */
  serve?: boolean;
  onWakeEvent?: (event: RelayEvent) => void;
  log?: (line: string) => void;
  /** Something the founder should know (shown with Relay's notes). */
  note?: (text: string) => void;
}

export interface PollResult {
  ok: true;
  skipped?: string;
  /** Set on the very first poll: the rows already there were bookmarked, not turned into events. */
  baseline?: number;
  rows: number;
  fresh: number;
  events: { id: string; kind: string }[];
}

const keyOf = (r: OutlookRow) => `${r.convId}|${r.time ?? r.timeText}|${r.from}`;
/** The key without its sender, as state files from an earlier version had it. */
const oldKeyOf = (r: OutlookRow) => `${r.convId}|${r.time ?? r.timeText}`;

const minutes = (shown: string) => Date.parse(`${shown}:00Z`) / 60_000;
const moved = (shown: string, by: number) => new Date((minutes(shown) + by) * 60_000).toISOString().slice(0, 16);

/**
 * The minutes by which the known rows moved since the last look, or 0. When the mailbox's time zone is changed in
 * Outlook, all rows show other times at once: they are the same emails, not new ones. It counts only when most
 * known rows moved by the same quarter-hours, hardly any stayed, and at least half of the list is known. (A whole
 * day is no time zone.)
 */
export function zoneShift(rows: OutlookRow[], seen: string[]): number {
  const known = new Map<string, string[]>();
  for (const key of seen) {
    const [conv = '', time = ''] = key.split('|');
    if (TIME.test(time)) known.set(conv, [...(known.get(conv) ?? []), time]);
  }
  const votes = new Map<number, number>();
  let voters = 0;
  let stayed = 0;
  for (const r of rows) {
    const times = r.time ? known.get(r.convId) : undefined;
    if (!r.time || !times) continue;
    voters++;
    if (times.includes(r.time)) stayed++;
    for (const by of new Set(times.map((t) => minutes(r.time as string) - minutes(t)))) if (by !== 0) votes.set(by, (votes.get(by) ?? 0) + 1);
  }
  const [by = 0, count = 0] = [...votes].filter(([m]) => m % 15 === 0 && m % 1440 !== 0 && Math.abs(m) <= 26 * 60).sort((a, b) => b[1] - a[1])[0] ?? [];
  const most = count === voters ? count >= 2 : count >= 3 && count >= voters * 0.6;
  const dated = rows.filter((r) => r.time).length;
  return most && stayed <= voters * 0.2 && voters >= dated / 2 ? by : 0;
}

/** Rows seen without a sender or a date, and in how many looks: they are half drawn, and get a few looks more. */
const halfDrawn = new Map<string, number>();
const HALF_DRAWN_LOOKS = 5;

/** One look at the inbox. Records events for new rows and moves the bookmark. */
export async function pollOnce(opts: WatchOptions = {}): Promise<PollResult> {
  const lock = PAGE_LOCK;
  if (!tryLock(lock, 3 * 60_000)) return { ok: true, skipped: 'another Relay process is using the Outlook page', rows: 0, fresh: 0, events: [] };
  try {
    /** No step may hang for ever: a page that stops answering is closed, and the next look starts a new one. */
    const limited = async <T>(ms: number, work: Promise<T>): Promise<T> => {
      let late = false;
      try {
        return await within(ms, work, () => {
          late = true;
          return new RelayError('outlook_unreadable', 'Outlook\'s page stopped answering, so Relay closed it. The next look starts it again.');
        });
      } catch (e) {
        if (late) await closeReader();
        throw e;
      }
    };
    const driver = await limited(limits.openMs, seams.open());
    try {
      let state = loadState();
      const isKnown = (r: OutlookRow, seen: Set<string>) => seen.has(keyOf(r)) || seen.has(oldKeyOf(r));
      let rows = await limited(limits.readMs, driver.read());
      if (!state) {
        // First look: everything already in the inbox is history. A row still without its sender is good for any.
        state = { since: new Date().toISOString(), sinceShown: newest(rows.map((r) => r.time)), seen: rows.map((r) => (r.from ? keyOf(r) : oldKeyOf(r))) };
        saveState(state);
        health.rows = rows.length;
        opts.log?.(`KFUPM: bookmark set (${rows.length} rows already in the inbox)`);
        return { ok: true, baseline: rows.length, rows: rows.length, fresh: 0, events: [] };
      }
      const by = zoneShift(rows, state.seen);
      if (by !== 0) {
        state.seen = state.seen.map((key) => key.split('|').map((part, n) => (n === 1 && TIME.test(part) ? moved(part, by) : part)).join('|'));
        if (state.sinceShown) state.sinceShown = moved(state.sinceShown, by);
        saveState(state);
        opts.log?.(`KFUPM: Outlook now shows every time ${by} minutes later than before (another time zone): the bookmark moved with it`);
      }
      // Does each tab's list, as drawn, go back to mail of the last look? If not, there was a gap: read further down.
      const before = new Set(state.seen);
      const start = state.sinceShown;
      const reached = (r: OutlookRow) => isKnown(r, before) || Boolean(r.time && start && r.time < start);
      const lastOf = new Map(rows.filter((r) => r.time).map((r) => [r.tab, r]));
      if ([...lastOf.values()].some((r) => !reached(r))) {
        rows = await limited(limits.readMs, driver.read(reached));
        if (driver.cut?.()) {
          opts.log?.('KFUPM: could not read the list back to mail of the last look; the oldest new mail was not looked at');
          opts.note?.('Relay could not read the KFUPM inbox back to the last email it knew: there were more than about 300 new ones, or Outlook did not load the older ones. Replies among them may be missed: please look through the inbox yourself once.');
        }
      }
      health.rows = rows.length;
      // While a tab is being drawn, the other tab's rows can be read twice: each row counts once.
      const once = new Map<string, TabRow>();
      for (const r of rows) if (!once.has(keyOf(r))) once.set(keyOf(r), r);
      rows = [...once.values()];
      const seen = new Set(state.seen);
      const sinceShown = state.sinceShown;
      const fresh = rows
        .filter((r) => !isKnown(r, seen))
        .filter((r) => {
          // A row drawn without its sender or date is looked at again before it counts as dealt with.
          if (r.from && r.time) return true;
          const looks = (halfDrawn.get(r.convId) ?? 0) + 1;
          halfDrawn.set(r.convId, looks);
          return looks >= HALF_DRAWN_LOOKS;
        })
        .sort((a, b) => (a.time ?? '').localeCompare(b.time ?? ''));
      if (fresh.length > 0) {
        // The marks of the rows in view go to the end of the list: they are never the ones dropped from it.
        const inView = new Set(rows.flatMap((r) => [keyOf(r), oldKeyOf(r)]));
        state.seen = [...state.seen.filter((k) => !inView.has(k)), ...state.seen.filter((k) => inView.has(k))];
      }
      const events: { id: string; kind: string }[] = [];
      const opened: { row: TabRow; id: string }[] = [];
      let gone = false;
      if (fresh.length > 0) {
        const known = { prospects: loadProspects(), sentTo: loadSentIndex().sentTo, logged: loggedAddresses() };
        const fromKfupm = kfupmSentTo();
        for (const row of fresh) {
          touchLock(lock);
          state.seen.push(keyOf(row));
          halfDrawn.delete(row.convId);
          // An old row can come into view when newer mail is moved away: only mail that shows a time no older
          // than the newest row of the bookmark counts. Both are times as Outlook shows them, so the mailbox's
          // time zone plays no part. (A row whose date could not be read counts only while it is unread.)
          const arrivedAfter = row.time && sinceShown ? row.time >= sinceShown : row.unread;
          if (!arrivedAfter || !isAddress(normalise(row.from))) {
            saveState(state);
            continue;
          }
          const facts = factsOfRow(row, known);
          const verdict = classify(facts);
          if (verdict.kind !== 'ignore') {
            const id = eventId('kfupm', keyOf(row));
            // The time the row was first seen stands in for its arrival (within about a minute of it): the time
            // the row itself shows is in the mailbox's zone and cannot be turned into a moment safely.
            const seenAt = new Date().toISOString();
            const event: RelayEvent = {
              id,
              at: seenAt,
              channel: 'kfupm',
              kind: verdict.kind,
              from: facts.fromAddress,
              name: (verdict.name ?? row.name).slice(0, 120),
              subject: row.subject.slice(0, 200),
              threadId: row.convId,
              uid: 0,
              messageId: null,
              receivedAt: seenAt,
              shownAt: row.time,
              reason: `${verdict.reason} (KFUPM mailbox)`,
              // Answered unattended only when the address was emailed from the KFUPM mailbox.
              ...(verdict.kind === 'reply' ? { inThread: fromKfupm.has(facts.fromAddress) } : {}),
              ...(verdict.kind === 'bounce' ? { failedRecipient: verdict.failedRecipient ?? null } : {}),
              state: 'new',
            };
            if (verdict.kind === 'reply') {
              // Read the message now, while its row is on screen; a wake reads the saved copy.
              let pane: PaneRead;
              try {
                pane = await limited(limits.captureMs, driver.capture(row));
              } catch (e) {
                pane = { ok: false, why: describe(e).message, subject: '', from: '', to: '', cc: '', times: [], bodies: [] };
                // The page froze and was closed, or left Outlook: the replies after this one wait for the next look,
                // which reads them in full.
                gone = true;
              }
              if (row.unread && pane.why !== 'the message is not in the list shown') opened.push({ row, id });
              saveSnapshot({
                event: id,
                convId: row.convId,
                savedAt: new Date().toISOString(),
                from: facts.fromAddress,
                name: row.name,
                subject: row.subject,
                ...(pane.ok ? { shownFrom: pane.from } : {}),
                receivedAt: seenAt,
                to: pane.ok ? pane.to : '',
                cc: pane.ok ? pane.cc : '',
                ...(pane.people && pane.people.length > 0 ? { people: pane.people } : {}),
                text: pane.ok ? newText(pane.bodies) : row.preview,
                ...(pane.ok && cutText(pane.bodies) ? { cut: cutText(pane.bodies) } : {}),
                full: pane.ok,
                ...(pane.ok ? {} : { why: pane.why ?? 'unknown' }),
              });
            }
            if (addEvent(event)) {
              health.lastEventAt = event.at;
              events.push({ id, kind: event.kind });
              opts.log?.(`event ${id} ${event.kind} (KFUPM)`);
              if (WAKE_KINDS.includes(event.kind)) opts.onWakeEvent?.(event);
            }
          }
          saveState(state);
          if (gone) break;
        }
      }
      // The answers that wait go out now, while the rows are fresh: a message that came in this very look is seen.
      let broke: { error: unknown } | null = null;
      if (opts.serve && !gone && waiting()) {
        const answer = driver.answer?.bind(driver);
        if (!answer) refuseAll('this reader cannot send.');
        else {
          try {
            await serve({
              rows,
              read: async (back) => {
                const more = await limited(limits.readMs, driver.read(back));
                return driver.cut?.() ? stop('the inbox could not be read back to their message') : more;
              },
              opens: (row, id) => {
                if (!opened.some((o) => keyOf(o.row) === keyOf(row))) opened.push({ row, id });
              },
              answer,
              idOf: (row) => eventId('kfupm', keyOf(row)),
              limited,
              ...(opts.log ? { log: opts.log } : {}),
              ...(opts.note ? { note: opts.note } : {}),
            });
          } catch (error) {
            broke = { error };
          }
        }
      }
      if (opened.length > 0) {
        touchLock(lock);
        const left = await limited(limits.unreadMs + opened.length * limits.unreadEachMs, driver.unreadAgain(opened.map((o) => o.row))).catch(() => opened.map((o) => o.row));
        for (const { row, id } of opened.filter((o) => left.includes(o.row))) {
          opts.log?.(`KFUPM: could not mark the message of ${id} unread again`);
          opts.note?.(`A KFUPM email from ${normalise(row.from)} was opened by Relay to read it and could not be marked unread again: it shows as read in Outlook though you have not read it.`);
        }
      }
      if (broke) throw broke.error;
      return { ok: true, rows: rows.length, fresh: fresh.length, events };
    } finally {
      await driver.close();
    }
  } finally {
    unlock(lock);
  }
}


/** A mailbox that has not been readable for an hour gets one note: the status line alone is easy to miss. */
export function faultWatch(note: WatchOptions['note'], now: () => number = Date.now): (state: string, why: string | null) => void {
  let since = 0;
  let told = false;
  return (state, why) => {
    if (state === 'ok') {
      since = 0;
      told = false;
      return;
    }
    // Signing in has its own note, and an unused mailbox is no fault.
    if (state !== 'error') return;
    since ||= now();
    if (told || now() - since < 3600_000) return;
    told = true;
    note?.(`Relay has not been able to read the KFUPM mailbox for an hour. ${why ?? ''} Outlook has to be in English.`);
  };
}

/** Runs the KFUPM watcher until the process stops. The reader's Chrome is started on the first look and kept. */
export async function outlookForever(opts: WatchOptions & { onNeedsSignIn?: () => void } = {}): Promise<never> {
  const every = Math.max(30, config().kfupm?.pollSeconds ?? 60) * 1000;
  const pause = pauses('outlook_unreachable', 15 * 60_000);
  let errorWait = 2 * 60_000;
  /** While Outlook is signed out there is nothing to read: the next try waits for the founder, or half an hour. */
  let retryAt = 0;
  let said = '';
  const fault = faultWatch(opts.note);
  const say = (line: string) => {
    if (line !== said) opts.log?.(line); // the same state again is said once
    said = line;
  };
  try {
    recover(opts);
  } catch (e) {
    opts.log?.(`KFUPM: could not look at answers left from before: ${describe(e).message}`);
  }
  for (;;) {
    let wait = every;
    health.lastCheckAt = new Date().toISOString();
    try {
      if (stillHeld()) {
        // The founder has the sign-in window open: the profile stays with that window until "relay browser done" or quits it.
        await closeReader();
        health.state = 'needs_sign_in';
        say('KFUPM: the sign-in window is open (./relay browser done when the inbox shows)');
        retryAt = 0;
        wait = 20_000;
      } else if (!profileExists()) {
        health.state = 'not_set_up';
        say('KFUPM: not set up yet (run ./relay browser open and sign in to Outlook)');
        wait = 60_000;
      } else if (Date.now() < retryAt) {
        wait = 20_000;
      } else {
        const r = await pollOnce({ ...opts, serve: true });
        if (!r.skipped) {
          health.state = 'ok';
          health.lastOkAt = new Date().toISOString();
          health.lastError = null;
          say('KFUPM: reading the Outlook inbox');
          errorWait = 2 * 60_000;
        }
      }
    } catch (e) {
      const d = describe(e);
      health.lastError = d.message;
      health.lastErrorAt = new Date().toISOString();
      if (d.code === 'outlook_sign_in') {
        health.state = 'needs_sign_in';
        say('KFUPM: Outlook needs your sign-in (./relay browser open)');
        opts.onNeedsSignIn?.();
        retryAt = Date.now() + 30 * 60_000;
        wait = 20_000;
      } else {
        await closeReader();
        health.state = 'error';
        // Without the internet Outlook opens half drawn: that is an outage to wait out, not a fault of the page.
        const offline = () => {
          health.lastError = 'This Mac is offline. Relay reads the KFUPM inbox again as soon as the internet is back.';
          saveHealth();
        };
        if (await untilOnline(new URL(inboxUrl()).hostname, { log: (line) => say(`KFUPM: ${line}`), beat: offline })) {
          wait = 5_000;
        } else {
          say(`KFUPM error: ${d.message}`);
          wait = pause.now(d.code, errorWait);
          errorWait = pause.next(d.code, wait);
        }
      }
    }
    saveHealth();
    fault(health.state, health.lastError);
    if (health.state !== 'ok') refuseAll(whyNotNow());
    await seams.sleep(wait);
  }
}
