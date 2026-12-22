/**
 * The only way HQ brings an app on this Mac to the front: macOS's "open" with a fixed app name, and for Chrome with a
 * page that HQ chose itself.
 * Tests put a stand-in in its place; the real one refuses in a test run.
 */
import { execFile } from 'node:child_process';
import { IN_TESTS } from '../config.ts';

export type OpenableApp = 'Claude' | 'Google Chrome';
/** Resolves to false when the app did not open. `page`: an https address for the app to show. */
export type Opener = (app: OpenableApp, hidden: boolean, page?: string) => Promise<boolean>;

/** The opener on top of execFile. Tests give it a stand-in, so that no app is opened. */
export function opensWith(run: typeof execFile): Opener {
  return (app, hidden, page) =>
    new Promise((resolve) => {
      // "-gj": hidden and in the background.
      const shows = page?.startsWith('https://') ? [page] : [];
      try {
        run('/usr/bin/open', [...(hidden ? ['-gj'] : []), '-a', app, ...shows], { timeout: 10_000 }, (error) => resolve(!error));
      } catch {
        // Some refusals come at once, not through the callback: that is "did not open" too.
        resolve(false);
      }
    });
}

const real: Opener = (app, hidden, page) => {
  if (IN_TESTS) return Promise.reject(new Error('HQ opens no app in a test. Put a stand-in in its place first (replaceOpener).'));
  return opensWith(execFile)(app, hidden, page);
};

let opener: Opener = real;

/** For tests. null puts the real one back. */
export function replaceOpener(standIn: Opener | null): void {
  opener = standIn ?? real;
}

export function openApp(app: OpenableApp, options: { hidden?: boolean; page?: string } = {}): Promise<boolean> {
  return opener(app, options.hidden === true, options.page);
}
