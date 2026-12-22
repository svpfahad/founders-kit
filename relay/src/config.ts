// Paths and settings. Everything Relay keeps for itself (event log, state, logs) lives in ~/.relay.
// Secrets are never here: they are in the Mac Keychain (see secrets.ts).
import { canon } from './address.ts';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { RelayError } from './errors.ts';
import { requireScratch, requireScratchFolder } from './testrun.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
export const TOOL_ROOT = path.resolve(here, '..');

// A test never gets past this line without its own scratch folder and settings.
requireScratch();

/** Relay's own data folder. Tests point RELAY_HOME at a scratch folder. */
export const HOME_DIR = path.resolve(process.env.RELAY_HOME ?? path.join(os.homedir(), '.relay'));

export const FILES = {
  events: path.join(HOME_DIR, 'events.jsonl'),
  state: path.join(HOME_DIR, 'state.json'),
  mode: path.join(HOME_DIR, 'mode.json'),
  sent: path.join(HOME_DIR, 'sent.jsonl'),
  sentIndex: path.join(HOME_DIR, 'sent-index.json'),
  health: path.join(HOME_DIR, 'health.json'),
  outbox: path.join(HOME_DIR, 'outbox'),
  wakes: path.join(HOME_DIR, 'wakes'),
  logs: path.join(HOME_DIR, 'logs'),
  wakeLock: path.join(HOME_DIR, 'wake.lock'),
  /** Relay's own Chrome profile: the window the founder signs in to Outlook in. */
  chromeProfile: path.join(HOME_DIR, 'chrome-profile'),
  outlookState: path.join(HOME_DIR, 'outlook-state.json'),
  outlookHealth: path.join(HOME_DIR, 'outlook-health.json'),
  /** One file per KFUPM reply: the message as it was read when it arrived. */
  outlookThreads: path.join(HOME_DIR, 'outlook-threads'),
  /** Written when the two-message test of the KFUPM mailbox ran to the end. */
  kfupmTrial: path.join(HOME_DIR, 'kfupm-trial.json'),
  /** Claude Code's settings folder for Relay's own runs, and the founder's sign-in there. */
  claudeConfig: path.join(HOME_DIR, 'claude-config'),
} as const;

export interface Config {
  gmail: { user: string; name: string };
  /** How the founder signs an email: used by the test of the KFUPM mailbox. */
  signature?: string;
  /** The founder's first name, as a note in the outreach files would write it. */
  founder?: { firstName?: string };
  /** Added as Cc to every email Relay sends (the kit's rule: both addresses on every email). */
  alwaysCc: string;
  /** The founder's own addresses: never treated as a prospect, never a reply target. */
  ownAddresses: string[];
  /**
   * People Relay never writes to: addresses, or whole domains written "@example.com". The witness and the address for
   * signed confirmation forms count as on this list without being written here.
   */
  neverWriteTo?: string[];
  programme?: { confirmationEmail?: string };
  /** The outreach folder (Customer Discovery files). */
  stage02: string;
  /** A subject containing one of these marks a thread as outreach. */
  subjectMarkers: string[];
  limits: { emailsPer24h: number; minGapSeconds: number; maxGapSeconds: number; wakesPerHour: number; bookingsPer24h?: number };
  wake: { model: string; effort: string; maxTurns: number; maxBudgetUsd: number; debounceSeconds: number; cwd: string };
  /**
   * The KFUPM mailbox, read in Relay's own Chrome window (Outlook on the web). `send` switches on answering from
   * there in live mode; without it answers are kept as drafts. `emailsPer24h` is the limit for those (5 to start with).
   * Read those two with kfupmNow(), never from here.
   */
  kfupm?: { user?: string; url?: string; pollSeconds?: number; send?: boolean; emailsPer24h?: number };
  /** Relay's own Chrome window. */
  /** headless false shows the reader's Chrome window (for debugging, or if Outlook refuses a windowless browser). */
  browser?: { headless?: boolean };
  /** Calendar settings: see src/calendar/settings.ts for the keys and their defaults. */
  calendar?: Record<string, unknown>;
  /** When calls may be booked: see src/calendar/slots.ts for the defaults. */
  calls?: { days?: string[]; start?: string; end?: string; minutes?: number; gapMinutes?: number; minLeadHours?: number; windowDays?: number };
}

let cached: Config | null = null;
let loadedAs = '';
const configFile = () => process.env.RELAY_CONFIG ?? path.join(TOOL_ROOT, 'relay.config.json');

export function config(): Config {
  if (cached) return cached;
  const file = configFile();
  let raw: Config;
  let text = '';
  if (!process.env.RELAY_CONFIG && !fs.existsSync(file)) {
    throw new RelayError('no_config', `The settings file ${file} does not exist yet. Make it from your kit settings: node ${path.resolve(TOOL_ROOT, '..', 'scripts', 'render.mjs')}`);
  }
  try {
    text = fs.readFileSync(file, 'utf8');
    raw = JSON.parse(text) as Config;
  } catch (e) {
    throw new RelayError('no_config', `Cannot read the settings file ${file}: ${String(e instanceof Error ? e.message : e)}`);
  }
  if (process.env.RELAY_STAGE02) raw.stage02 = process.env.RELAY_STAGE02;
  raw.ownAddresses = raw.ownAddresses.map((a) => a.toLowerCase());
  requireScratchFolder(raw.stage02, HOME_DIR);
  loadedAs = fingerprint(text);
  cached = raw;
  return raw;
}

/** The settings as one string, without the two that are read afresh anyway (see kfupmNow). */
function fingerprint(text: string): string {
  const all = JSON.parse(text) as { kfupm?: Record<string, unknown> };
  if (all.kfupm) all.kfupm = { ...all.kfupm, send: undefined, emailsPer24h: undefined };
  return JSON.stringify(all);
}

/**
 * Has the settings file changed since this process read it? Then it may still hold the old outreach folder, with that
 * folder's switches, so nothing may be sent from here any more (see sendBlock). `readable` is false for a file that
 * is missing or broken.
 */
export function settingsChanged(): { readable: boolean; why: string } | null {
  try {
    if (!cached) config();
    if (fingerprint(fs.readFileSync(configFile(), 'utf8')) === loadedAs) return null;
    return { readable: true, why: 'the settings changed since this part of Relay started, so sending is held until it has started again' };
  } catch {
    return { readable: false, why: 'the settings file cannot be read, so sending is held' };
  }
}

/**
 * May answers leave the KFUPM mailbox, and how many a day, as the settings file says at this moment. The watcher and a
 * run keep the other settings in memory for hours; switching this off has to hold in all of them at once. A file that
 * cannot be read counts as switched off. So does sending before the two-message test ran to the end for the two
 * addresses the settings name now (./relay outlook test --send).
 */
export function kfupmNow(): { send: boolean; emailsPer24h: number | null } {
  const k = kfupmAsWritten();
  const n = k?.emailsPer24h;
  return { send: k?.send === true && kfupmTrialDone(), emailsPer24h: typeof n === 'number' && n >= 0 ? n : null };
}

/** The "kfupm" part of the settings file as it stands now; nothing when the file cannot be read. */
function kfupmAsWritten(): Config['kfupm'] {
  try {
    return (JSON.parse(fs.readFileSync(configFile(), 'utf8')) as Config).kfupm;
  } catch {
    return undefined;
  }
}

/** The switch is on, and only the two-message test is missing before Relay may send from the KFUPM mailbox. */
export const kfupmAwaitsTrial = (): boolean => kfupmAsWritten()?.send === true && !kfupmTrialDone();

/** The two addresses the test ran between: a change of either means it has to run again. */
const trialPair = () => ({ gmail: config().gmail.user.trim().toLowerCase(), kfupm: kfupmUser() });

export function kfupmTrialDone(): boolean {
  try {
    const done = JSON.parse(fs.readFileSync(FILES.kfupmTrial, 'utf8')) as { gmail?: unknown; kfupm?: unknown };
    const now = trialPair();
    return done.gmail === now.gmail && done.kfupm === now.kfupm;
  } catch {
    return false;
  }
}

export function recordKfupmTrial(): void {
  ensureHome();
  fs.writeFileSync(FILES.kfupmTrial, JSON.stringify({ ...trialPair(), at: new Date().toISOString() }) + '\n', { mode: 0o600 });
}

/** For tests: forget the loaded settings. */
export function resetConfig(): void {
  cached = null;
}

export function stage02(...parts: string[]): string {
  return path.join(config().stage02, ...parts);
}

export function ensureHome(): void {
  for (const dir of [HOME_DIR, FILES.outbox, FILES.wakes, FILES.logs]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
}

/** The KFUPM address: from the settings, else the address that is in Cc on every Gmail send. */
export function kfupmUser(): string {
  return (config().kfupm?.user ?? config().alwaysCc).trim().toLowerCase();
}

const nameWordsOf = (name: string): string[] => name.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/**
 * Is this the founder? By address, however it is spelled. A university also shows a second address of the same
 * mailbox: someone there under the founder's own full name is the founder too.
 */
export function isOwnAddress(address: string, name = ''): boolean {
  const a = canon(address);
  if (config().ownAddresses.some((own) => canon(own) === a)) return true;
  const university = kfupmUser().split('@')[1];
  if (!university || a.split('@')[1] !== university) return false;
  return showsOwnName(name);
}

/** Does this display name hold the founder's full name? */
export function showsOwnName(name: string): boolean {
  const [mine, shown] = [nameWordsOf(config().gmail.name), nameWordsOf(name)];
  return mine.length >= 2 && mine.every((word) => shown.includes(word));
}

/** Is this somebody Relay never writes to? See neverWriteTo. The founder's own addresses never are. */
export function isProtected(address: string): boolean {
  const a = canon(address);
  const at = a.lastIndexOf('@');
  if (at < 1 || isOwnAddress(a)) return false;
  const domain = a.slice(at + 1);
  const c = config();
  const witness = (c.calendar as { witness?: { email?: unknown } } | undefined)?.witness?.email;
  return [...(c.neverWriteTo ?? []), witness, c.programme?.confirmationEmail].some((raw) => {
    const entry = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
    if (!entry.startsWith('@')) return entry !== '' && canon(entry) === a;
    const theirs = entry.slice(1).replace(/^googlemail\.com$/, 'gmail.com');
    return domain === theirs || domain.endsWith(`.${theirs}`);
  });
}

/** "2026-12-21 07:45" in Riyadh time, the format the project's CSV files use. */
export function riyadhStamp(date = new Date(), seconds = false): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Riyadh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '00';
  const base = `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}`;
  return seconds ? `${base}:${get('second')}` : base;
}
