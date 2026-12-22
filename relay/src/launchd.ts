// The Mac's own list of background programs: how the watcher starts at login.
import { spawnSync, type SpawnSyncOptions } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { writeMode } from './control.ts';
import { inTestRun, refuseInTest } from './testrun.ts';

export const LABEL = 'com.founderskit.relay';

/** A test names a stand-in program in RELAY_FAKE_LAUNCHCTL; without one a test run gets no further. */
function stand(): string | undefined {
  const fake = inTestRun() ? process.env.RELAY_FAKE_LAUNCHCTL : undefined;
  if (!fake) refuseInTest('list of background programs');
  return fake;
}

/** The file that describes the watcher to the Mac. */
export function plistFile(): string {
  const fake = stand();
  return fake ? path.join(path.dirname(fake), `${LABEL}.plist`) : path.join(os.homedir(), 'Library', 'LaunchAgents', `${LABEL}.plist`);
}

export function launchctl(args: string[], options: SpawnSyncOptions = { stdio: 'ignore' }) {
  return spawnSync(stand() ?? 'launchctl', args, options);
}

const xml = (value: string): string => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const plain = (value: string): string => value.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

export interface PlistParts {
  node: string;
  cli: string;
  claude: string;
  cwd: string;
  log: string;
  home: string;
}

/** The text of that file. A folder may be called "R&D": every value is written as XML wants it. */
export function plistText(p: PlistParts): string {
  const folders = [...new Set([path.dirname(p.node), path.dirname(p.claude), '/usr/bin', '/bin', '/usr/sbin', '/sbin'])].join(':');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${xml(p.node)}</string>
    <string>${xml(p.cli)}</string>
    <string>watch</string>
  </array>
  <key>WorkingDirectory</key><string>${xml(p.cwd)}</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>30</integer>
  <key>ProcessType</key><string>Background</string>
  <key>StandardOutPath</key><string>${xml(p.log)}</string>
  <key>StandardErrorPath</key><string>${xml(p.log)}</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key><string>${xml(folders)}</string>
    <key>HOME</key><string>${xml(p.home)}</string>
  </dict>
</dict>
</plist>
`;
}

/** The Node program that file starts, when it is gone (a Node update removes the old version). Null when all is well. */
export function goneNode(plist: string): string | null {
  const node = /<key>ProgramArguments<\/key>\s*<array>\s*<string>([^<]*)<\/string>/.exec(plist)?.[1];
  return node && !fs.existsSync(plain(node)) ? plain(node) : null;
}

/**
 * Stops the watcher and takes it off the list. Back to watch mode: the next install must not answer, on its own and at
 * once, the mail that came in meanwhile.
 */
export function uninstallWatcher(): void {
  writeMode('watch');
  launchctl(['bootout', `gui/${process.getuid?.()}/${LABEL}`]);
  fs.rmSync(plistFile(), { force: true });
}

/** The watcher's log is cut to its last part when the watcher starts, so that it does not grow for ever. */
export function cutLog(file: string, keep = 5 * 1024 * 1024): void {
  try {
    const { size } = fs.statSync(file);
    if (size <= keep) return;
    const rest = Buffer.alloc(keep);
    const fd = fs.openSync(file, 'r');
    try {
      fs.readSync(fd, rest, 0, keep, size - keep);
    } finally {
      fs.closeSync(fd);
    }
    // Written into the same file, not a new one: the system goes on adding to the file it has open.
    fs.writeFileSync(file, rest.subarray(rest.indexOf(10) + 1));
  } catch {
    // no log yet
  }
}
