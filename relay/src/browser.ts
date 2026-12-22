// Relay's own Chrome, kept apart from the founder's Chrome by its own profile folder (~/.relay/chrome-profile).
// It is used in two ways that never overlap:
//   - the sign-in window: a plain Chrome window on that profile with no automation interface at all.
//     The founder signs in there by hand. Relay cannot see or touch it; it can only ask it to quit.
//   - the reader: Chrome started by Relay itself and driven over a private pipe between the two processes.
//     There is no network port, so no other program on the Mac (and no web page) can drive it.
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { chromium, type BrowserContext } from 'playwright-core';
import { FILES, HOME_DIR, config, ensureHome } from './config.ts';
import { RelayError } from './errors.ts';
import { refuseInTest } from './testrun.ts';

const PROFILE_FLAG = () => `--user-data-dir=${FILES.chromeProfile}`;
/** While this file exists the reader stays closed: the profile belongs to the sign-in window. */
const HOLD = path.join(HOME_DIR, 'browser-hold');
/** A hold with no sign-in window is kept this long: Chrome may still be starting, or just quitting. */
const HOLD_GRACE_MS = 2 * 60_000;

export function profileExists(): boolean {
  return fs.existsSync(path.join(FILES.chromeProfile, 'Default')) || fs.existsSync(path.join(FILES.chromeProfile, 'Local State'));
}

interface Proc {
  pid: number;
  reader: boolean;
}

/**
 * Is this process a Chrome on Relay's profile, and which kind? `executable` is the program's own path and
 * `commandLine` its full command line. Only Chrome's main program counts, and only when one whole argument names
 * exactly Relay's profile: a path that merely starts the same way, or another program whose arguments happen to
 * contain the text, is not Relay's and is never signalled.
 */
export function profileChrome(executable: string, commandLine: string, profile: string): 'reader' | 'window' | null {
  if (!/\/Contents\/MacOS\/Google Chrome$/.test(executable.trim())) return null;
  const args = commandLine.startsWith(executable) ? commandLine.slice(executable.length) : commandLine;
  const flag = `--user-data-dir=${profile}`;
  const at = args.indexOf(` ${flag}`);
  if (at < 0) return null;
  const next = args[at + 1 + flag.length];
  if (next !== undefined && next !== ' ') return null; // a longer path that starts with Relay's
  if (/ --type=/.test(args)) return null; // a helper process
  return / --remote-debugging-pipe( |$)/.test(args) ? 'reader' : 'window';
}

function ps(columns: string): Map<number, string> {
  const out = new Map<number, string>();
  let text = '';
  try {
    text = execFileSync('/bin/ps', ['-axo', columns], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  } catch {
    return out;
  }
  for (const line of text.split('\n')) {
    const m = /^\s*(\d+)\s(.*)$/.exec(line);
    if (m) out.set(Number(m[1]), m[2] as string);
  }
  return out;
}

/** The main Chrome processes running on Relay's profile (not their helper processes). */
export function profileProcesses(): Proc[] {
  const programs = ps('pid=,comm=');
  const found: Proc[] = [];
  for (const [pid, commandLine] of ps('pid=,command=')) {
    const kind = profileChrome(programs.get(pid) ?? '', commandLine, FILES.chromeProfile);
    if (kind) found.push({ pid, reader: kind === 'reader' });
  }
  return found;
}

export const signInWindowOpen = (): boolean => profileProcesses().some((p) => !p.reader);
export const held = (): boolean => fs.existsSync(HOLD);

function holdAge(): number {
  try {
    const age = Date.now() - fs.statSync(HOLD).mtimeMs;
    return age < -5000 ? Infinity : age; // a time in the future (the clock was set back) is not a fresh hold
  } catch {
    return Infinity;
  }
}

/**
 * True while the profile belongs to the sign-in window. A hold whose window is gone is cleared, but only once it
 * is older than two minutes: right after "browser open" the window is not up yet, and a reader started in that
 * gap would be handed the sign-in page.
 */
export function stillHeld(): boolean {
  if (signInWindowOpen()) return true;
  if (!held()) return false;
  if (holdAge() < HOLD_GRACE_MS) return true;
  fs.rmSync(HOLD, { force: true });
  return false;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function quit(pids: number[], waitMs = 15_000): Promise<void> {
  for (const pid of pids) {
    try {
      process.kill(pid, 'SIGTERM'); // Chrome quits cleanly on this and saves its cookies
    } catch {
      // already gone
    }
  }
  const until = Date.now() + waitMs;
  while (Date.now() < until && profileProcesses().some((p) => pids.includes(p.pid))) await sleep(300);
}

/** Opens the plain sign-in window. Any reader on the profile is stopped first and stays stopped until `finishSignIn`. */
export async function openSignInWindow(url: string): Promise<void> {
  if (seams.openWindow === realSeams.openWindow) refuseInTest('browser');
  ensureHome();
  fs.mkdirSync(FILES.chromeProfile, { recursive: true, mode: 0o700 });
  fs.writeFileSync(HOLD, new Date().toISOString(), { mode: 0o600 });
  // From here no reader starts (it looks for the hold before and after it launches). Stop the ones running, and
  // go on only once the profile has had no Chrome at all for a moment: a Chrome started on a profile that is in
  // use hands its page to the running one, and the sign-in page must never land in a browser Relay drives.
  const until = Date.now() + 25_000;
  let clear = 0;
  while (clear < 2 && Date.now() < until) {
    const running = profileProcesses();
    if (running.length === 0) clear++;
    else {
      clear = 0;
      await quit(running.map((p) => p.pid), 8000);
    }
    await sleep(700);
  }
  if (clear < 2) throw new RelayError('browser_busy', 'Relay\'s Chrome did not stop, so the sign-in window was not opened. Run this again in a minute.');
  fs.writeFileSync(HOLD, new Date().toISOString(), { mode: 0o600 });
  seams.openWindow(url);
}

/** Quits the sign-in window (its cookies are saved) and lets the reader use the profile again. */
export async function finishSignIn(): Promise<boolean> {
  const windows = profileProcesses().filter((p) => !p.reader).map((p) => p.pid);
  await quit(windows);
  if (signInWindowOpen()) throw new RelayError('browser_busy', 'The sign-in window did not quit. Quit that Chrome window yourself (Cmd+Q in it), then run this again.');
  fs.rmSync(HOLD, { force: true });
  return windows.length > 0;
}

let reader: BrowserContext | null = null;
export const limits = { closeMs: 15_000 };

/** The result of some work, or an error once it takes too long. (The work itself is not stopped.) */
export async function within<T>(ms: number, work: Promise<T>, late: () => Error): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, refuse) => {
        timer = setTimeout(() => refuse(late()), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** Tests replace the launch. */
export const seams = {
  launch: (): Promise<BrowserContext> =>
    chromium.launchPersistentContext(FILES.chromeProfile, {
      channel: 'chrome',
      headless: config().browser?.headless !== false,
      // Playwright's test defaults would encrypt cookies with a fixed key; the profile was signed in by a normal
      // Chrome window, whose cookies are protected by the Mac Keychain. Keep Chrome's own behaviour.
      ignoreDefaultArgs: ['--use-mock-keychain', '--password-store=basic'],
      args: ['--no-first-run', '--no-default-browser-check', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'],
      // Tall, so that Outlook draws about thirty rows of each list: a burst of mail between two looks stays in view.
      viewport: { width: 1280, height: 2400 },
    }),
  openWindow: (url: string): void => {
    // No --remote-debugging flag of any kind: nothing can drive this window.
    spawn('/usr/bin/open', ['-n', '-a', 'Google Chrome', '--args', PROFILE_FLAG(), '--no-first-run', '--no-default-browser-check', url], { detached: true, stdio: 'ignore' }).unref();
  },
};
const realSeams = { ...seams };

/** The reader's browser, started on first use and kept for this process. Refused while the sign-in window has the profile. */
export async function readerContext(): Promise<BrowserContext> {
  if (reader) return reader;
  if (seams.launch === realSeams.launch) refuseInTest('browser');
  if (!profileExists()) throw new RelayError('not_set_up', 'Relay\'s Chrome profile does not exist yet. Run: ./relay browser open   and sign in to Outlook.');
  if (stillHeld()) throw new RelayError('outlook_sign_in', 'The sign-in window is open. When your inbox shows there, run: ./relay browser done');
  if (profileProcesses().some((p) => p.reader)) throw new RelayError('browser_busy', 'Another Relay process is reading Outlook right now (the background watcher).');
  let started: BrowserContext;
  try {
    started = await seams.launch();
  } catch (e) {
    throw new RelayError('browser_down', `Relay could not start its Chrome: ${String((e as Error).message).split('\n')[0]?.slice(0, 160)}`);
  }
  // "browser open" may have been run while this Chrome was starting: the profile is then the sign-in window's.
  if (held()) {
    await started.close().catch(() => undefined);
    throw new RelayError('outlook_sign_in', 'The sign-in window is open. When your inbox shows there, run: ./relay browser done');
  }
  reader = started;
  started.on('close', () => {
    if (reader === started) reader = null;
  });
  return started;
}

/** True for a Chrome that this very process started. */
function mine(pid: number): boolean {
  try {
    return execFileSync('/bin/ps', ['-o', 'ppid=', '-p', String(pid)], { encoding: 'utf8' }).trim() === String(process.pid);
  } catch {
    return false; // already gone
  }
}

/**
 * Stops the reader of this process. Nothing of Relay's stays attached to any page afterwards. With a context, only
 * that one is stopped: work left over from an earlier look never closes the browser of the next one.
 */
export async function closeReader(of?: BrowserContext): Promise<void> {
  const r = reader;
  if (!r || (of && of !== r)) return;
  reader = null;
  // A frozen Chrome does not answer a close either: it is then stopped from outside.
  const closed = await within(limits.closeMs, r.close().then(() => true, () => true), () => new Error('late')).catch(() => false);
  if (closed) return;
  const left = () => profileProcesses().filter((p) => p.reader && mine(p.pid)).map((p) => p.pid);
  await quit(left(), 5000);
  for (const pid of left()) {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // already gone
    }
  }
}

process.on('exit', () => {
  // The pipe closes with this process, and Chrome quits when its pipe closes; this is the belt to that brace.
  for (const p of reader ? profileProcesses().filter((x) => x.reader) : []) {
    try {
      process.kill(p.pid, 'SIGTERM');
    } catch {
      // already gone
    }
  }
});
