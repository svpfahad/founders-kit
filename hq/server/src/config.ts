/**
 * Where HQ reads from and writes to. Every path is derived here, so the rest
 * of the server never builds a path from request data.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fileDigest, onDisk } from './lib/path.ts';

export const VERSION = '0.2.0';

/** The home folder HQ reads. Tests point HQ_HOME at a folder of made-up files. */
export const HOME = path.resolve(process.env.HQ_HOME ?? os.homedir());

/** HQ's own data: token, database. */
export const DATA_DIR = path.resolve(process.env.HQ_DATA_DIR ?? path.join(HOME, 'Library', 'Application Support', 'HQ'));

const here = path.dirname(fileURLToPath(import.meta.url));
/** The folder that holds server/, shared/ and web/. */
export const APP_ROOT = path.resolve(here, '..', '..');
export const WEB_DIST = path.resolve(process.env.HQ_WEB_DIST ?? path.join(APP_ROOT, 'web', 'dist'));

export const PORT = Number(process.env.HQ_PORT ?? 47821);
export const HOST = '127.0.0.1';
export const DEV = process.env.HQ_DEV === '1';

/* ------------------------------------------------------------------ */
/* The kit's settings                                                  */
/* ------------------------------------------------------------------ */

/**
 * The kit's one settings file, written by its setup. KIT_CONFIG points somewhere else. With a
 * made-up home (HQ_HOME) it is looked for there, so tests never read the real one.
 */
export const KIT_CONFIG = path.resolve(process.env.KIT_CONFIG || path.join(HOME, '.founders-kit', 'config.json'));

/* ------------------------------------------------------------------ */
/* Tests never touch this Mac's real files                              */
/* ------------------------------------------------------------------ */

const isWithin = (file: string, folder: string): boolean => file === folder || file.startsWith(folder + path.sep);

/** True while Node runs a test: under "node --test", in a process a test started, or a test file run by itself. */
export const IN_TESTS = process.env.NODE_TEST_CONTEXT !== undefined || /\.test\.ts$/.test(process.argv[1] ?? '');

/**
 * A test that forgot to set up its made-up home would read and write the real one. So HQ does
 * not even load then. (The real home comes from the system's user records, not from $HOME.)
 */
function refuseRealFiles(): void {
  const realHome = os.userInfo().homedir;
  const real = (...parts: string[]): string => onDisk(path.join(realHome, ...parts));
  const unsafe =
    !process.env.HQ_HOME ||
    onDisk(HOME) === real() ||
    isWithin(onDisk(DATA_DIR), real('Library', 'Application Support', 'HQ')) ||
    isWithin(onDisk(KIT_CONFIG), real('.founders-kit'));
  if (unsafe) throw new Error('HQ does not load in a test unless HQ_HOME and HQ_DATA_DIR point at made-up folders, not your real ones.');
}
if (IN_TESTS) refuseRealFiles();

/** What Health says when the settings file is missing or cannot be used. */
export const KIT_MISSING = "Run setup: the kit's settings file is missing";

export interface Kit {
  /** "" when the settings were read; otherwise the one sentence Health shows. */
  problem: string;
  outreachFolder: string;
  /** Folders HQ must never read. */
  neverRead: string[];
  interviewsNeeded: number;
  /** "YYYY-MM-DD" */
  dueDate: string;
  portalUrl: string;
  /** The founder's first name, or "" when unknown. */
  firstName: string;
  /** True when the autopilot submits held interviews itself; false when the founder presses Submit. */
  autopilotSubmits: boolean;
  /** How long a call is taken to last: `calls.minutes`, or 30. */
  callMinutes: number;
}

/** A full path from the settings file: "~" is the home folder HQ reads. Null when it is no full path. */
function folderFrom(value: unknown): string | null {
  // Without the spaces beside it, as the kit's own check reads it: with one, a folder would lose its protection.
  const typed = typeof value === 'string' ? value.trim() : '';
  if (typed === '') return null;
  const full = typed === '~' || typed.startsWith('~/') ? path.join(HOME, typed.slice(1)) : typed;
  return path.isAbsolute(full) ? path.resolve(full) : null;
}

/**
 * Reads the settings. Never throws: a file that is missing or wrong gives a Kit with `problem`
 * set, whose outreach folder does not exist, so HQ starts and reads no project file.
 */
export function readKit(file: string): Kit {
  const kit: Kit = {
    problem: KIT_MISSING,
    outreachFolder: path.join(HOME, '.founders-kit', 'outreach-folder-not-set'),
    neverRead: [],
    interviewsNeeded: 15,
    dueDate: '2027-03-31',
    portalUrl: 'https://portal.example.com/interviews',
    firstName: '',
    autopilotSubmits: false,
    callMinutes: 30,
  };
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    // Kept even when something else in the file is wrong: a folder marked "never read" stays so.
    const minutes: unknown = raw?.calls?.minutes;
    const listed: unknown[] = Array.isArray(raw?.neverRead) ? raw.neverRead : [];
    const neverRead = listed.map(folderFrom).filter((folder): folder is string => folder !== null);
    kit.neverRead = neverRead;
    const outreachFolder = folderFrom(raw?.outreachFolder);
    const interviewsNeeded: unknown = raw?.programme?.interviewsNeeded;
    const dueDate: unknown = raw?.programme?.dueDate;
    const portalUrl: unknown = raw?.programme?.portalUrl;
    const firstName: unknown = raw?.founder?.firstName;
    if (
      outreachFolder === null ||
      neverRead.length !== listed.length ||
      typeof interviewsNeeded !== 'number' ||
      !Number.isInteger(interviewsNeeded) ||
      interviewsNeeded < 1 ||
      typeof dueDate !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}$/.test(dueDate) ||
      typeof portalUrl !== 'string' ||
      !portalUrl.startsWith('https://') ||
      typeof firstName !== 'string' ||
      firstName.trim() === ''
    ) {
      return kit;
    }
    return {
      problem: '',
      outreachFolder,
      neverRead,
      interviewsNeeded,
      dueDate,
      portalUrl,
      firstName: firstName.trim(),
      autopilotSubmits: raw?.afterCall?.portalSubmit === 'autopilot',
      callMinutes: typeof minutes === 'number' && Number.isInteger(minutes) && minutes > 0 && minutes <= 24 * 60 ? minutes : 30,
    };
  } catch {
    return kit;
  }
}

/** What the settings file held when HQ read it: a later change means HQ must start again. */
export const KIT_DIGEST = fileDigest(KIT_CONFIG);
export const KIT = readKit(KIT_CONFIG);

const stage02 = KIT.outreachFolder;
const claudeHome = path.join(HOME, '.claude');
const claudeApp = path.join(HOME, 'Library', 'Application Support', 'Claude');

export const PATHS = {
  stage02,
  stateFile: path.join(stage02, 'autopilot-state.md'),
  bookings: path.join(stage02, 'bookings.csv'),
  tracker: path.join(stage02, 'interview-tracker.csv'),
  outreachLog: path.join(stage02, 'outreach-log.csv'),
  whatsappLog: path.join(stage02, 'whatsapp-log.csv'),
  prospects: path.join(stage02, 'prospects.csv'),
  queueDir: path.join(stage02, 'queue'),
  sendQueue: path.join(stage02, 'queue', 'send-queue.csv'),
  sentLog: path.join(stage02, 'queue', 'sent-log.csv'),
  briefsDir: path.join(stage02, 'interviews', 'briefs'),
  /** The one script that a brief's web page may run. */
  briefScript: path.join(stage02, 'interviews', 'prep-kit', 'page.js'),
  /** Written only by HQ. */
  controlFile: path.join(stage02, 'dashboard-control.md'),
  /** Written only by the autopilot. */
  ackFile: path.join(stage02, 'dashboard-ack.md'),
  /** Written only by the autopilot: what the founder has to do personally, and the news. */
  feedFile: path.join(stage02, 'dashboard-feed.json'),

  tasksDir: path.join(claudeHome, 'scheduled-tasks'),
  liveSessionsDir: path.join(claudeHome, 'sessions'),

  appSessionsDir: path.join(claudeApp, 'claude-code-sessions'),
  usageFile: path.join(claudeApp, 'plan-usage-history.json'),

  token: path.join(DATA_DIR, 'token'),
  database: path.join(DATA_DIR, 'hq.sqlite'),
  /** Written only by the HQ Mac app, from the Mac's own calendar. */
  calendarFile: path.join(DATA_DIR, 'calendar.json'),
} as const;

/**
 * Folders HQ must never read, whatever asks: they come from the kit's settings (a programme
 * folder that holds a signed agreement, for instance).
 */
export const NEVER_READ: string[] = KIT.neverRead;

export const STAGE02 = {
  /** Interviews to submit. */
  target: KIT.interviewsNeeded,
  /** Last day to submit them. */
  dueDate: KIT.dueDate,
  /** The scheduled task that runs the outreach. */
  autopilotTaskId: 'stage02-autopilot',
  /** How long a call is taken to last when no calendar says: for "has it ended". */
  callMinutes: KIT.callMinutes,
  /** Where interviews are submitted. */
  portalUrl: KIT.portalUrl,
} as const;

export const CLAUDE_APP_BINARY = '/Applications/Claude.app/Contents/MacOS/Claude';
export const CHROME_BINARY_SUFFIX = '/Google Chrome.app/Contents/MacOS/Google Chrome';

/** "~/Desktop/FounderProject" for a path under the home folder. */
export function tilde(p: string): string {
  const real = path.resolve(os.homedir());
  if (p === HOME || p === real) return '~';
  for (const root of [HOME, real]) {
    if (p.startsWith(root + path.sep)) return `~${p.slice(root.length)}`;
  }
  return p;
}
