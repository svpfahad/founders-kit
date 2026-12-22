// A test run must never reach anything real: not the founder's Keychain, mail, calendar, browser, timetable or
// files. A run counts as a test under `node --test`, and when the program started is a *.test.ts file.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { RelayError } from './errors.ts';

export const inTestRun = (): boolean => Boolean(process.env.NODE_TEST_CONTEXT) || /\.test\.ts$/.test(process.argv[1] ?? '');

/** Stops a test run in front of the real thing. */
export function refuseInTest(what: string): void {
  if (inTestRun()) throw new RelayError('test_refused', `This is a test, so Relay does not touch the real ${what}: put a fake in first.`);
}

/** The path with every link in it followed, also a link whose target does not exist or may not be looked at. */
function followed(file: string, hops = 0): string {
  const parts = path.resolve(file).split(path.sep).filter(Boolean);
  let at: string = path.sep;
  for (let i = 0; i < parts.length; i++) {
    const next = path.join(at, parts[i] as string);
    try {
      const target = fs.readlinkSync(next);
      if (hops < 32) return followed(path.join(path.resolve(at, target), ...parts.slice(i + 1)), hops + 1);
    } catch {
      // not a link
    }
    at = next;
  }
  return at;
}

/** Is this path Relay's real data folder, or inside it? (The Mac's disk does not tell capitals apart.) */
function real(file: string): boolean {
  // The account's own home, and the one $HOME names: a test that changes $HOME does not change the first.
  return [os.userInfo().homedir, os.homedir()].some((home) => {
    const data = followed(path.join(home, '.relay')).toLowerCase();
    return [path.resolve(file), followed(file)].some((p) => `${p.toLowerCase()}${path.sep}`.startsWith(`${data}${path.sep}`));
  });
}

/** A test may only work on an outreach folder in the temporary folder or inside Relay's scratch folder. */
export function requireScratchFolder(folder: string, home: string): void {
  if (!inTestRun()) return;
  const inside = (root: string) => `${followed(folder)}${path.sep}`.startsWith(`${followed(root)}${path.sep}`);
  if (!inside(os.tmpdir()) && !inside(home)) throw new Error('This is a test, and the settings name an outreach folder outside the temporary folder and outside RELAY_HOME, so Relay does not use them.');
}

/** Called once, when the settings module is loaded: before anything could be read or written. */
export function requireScratch(): void {
  if (!inTestRun()) return;
  const unsafe = [process.env.RELAY_HOME, process.env.RELAY_CONFIG].some((value) => !value || real(value));
  if (unsafe) throw new Error('This is a test, so Relay does not start until RELAY_HOME and RELAY_CONFIG are set and point outside ~/.relay (test/env.ts sets both and has to be imported first).');
}
