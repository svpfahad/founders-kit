// Claude Code, the program Anthropic publishes, run as it is. Relay never asks for, reads or stores a Claude
// token or key. The founder signs in with Claude Code's own command, into a settings folder that only Relay uses
// (./relay claude prints it). Relay only asks `claude auth status` whether that sign-in is there.
import { execFile, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { FILES, HOME_DIR, ensureHome } from './config.ts';
import { refuseInTest } from './testrun.ts';

/** Where `relay install` writes the full path of Claude Code, for the watcher, whose PATH is short. */
const STORED = path.join(HOME_DIR, 'claude-path');

const runs = (file: string): boolean => {
  try {
    fs.accessSync(file, fs.constants.X_OK);
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
};

/** The full path of Claude Code: in the folders of this PATH, then where its installers put it. Null when not there. */
export function findClaude(pathVar: string, home: string): string | null {
  const folders = [...pathVar.split(':').filter((d) => path.isAbsolute(d)), path.join(home, '.local/bin'), path.join(home, '.claude/local'), '/opt/homebrew/bin', '/usr/local/bin'];
  return folders.map((d) => path.join(d, 'claude')).find(runs) ?? null;
}

export function rememberClaude(file: string): void {
  ensureHome();
  fs.writeFileSync(STORED, `${file}\n`, { mode: 0o600 });
}

/** The path kept at install time, when there is still a program there. */
export function storedClaude(): string | null {
  try {
    const file = fs.readFileSync(STORED, 'utf8').trim();
    return file && runs(file) ? file : null;
  } catch {
    return null;
  }
}

/** RELAY_CLAUDE, when set, is the only program used (tests set it to a stand-in). */
export function claudeBinary(): string {
  if (process.env.RELAY_CLAUDE) return process.env.RELAY_CLAUDE;
  refuseInTest('Claude Code');
  return storedClaude() ?? findClaude(process.env.PATH ?? '', process.env.HOME ?? '') ?? 'claude';
}

/** The environment of every `claude` Relay starts. */
export function claudeEnv(extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ...extra,
    // Relay's own settings folder: none of the founder's instructions, skills, plugins or connectors load there.
    CLAUDE_CONFIG_DIR: FILES.claudeConfig,
  };
  // A key or token in the shell would be used instead of the sign-in, and might be billed separately.
  delete env.ANTHROPIC_API_KEY;
  delete env.ANTHROPIC_AUTH_TOKEN;
  delete env.CLAUDE_CODE_OAUTH_TOKEN;
  return env;
}

export function makeClaudeFolder(): void {
  ensureHome();
  fs.mkdirSync(FILES.claudeConfig, { recursive: true, mode: 0o700 });
}

/** The one command the founder runs in Terminal to sign Relay in. */
export function loginCommand(): string {
  return `CLAUDE_CONFIG_DIR="${FILES.claudeConfig}" claude auth login`;
}

export type SignIn = 'signed in' | 'not signed in' | 'not installed';

/** How long `claude auth status` may take. Tests shorten it. */
export const signInCheck = { timeoutMs: 15_000 };

/** Signed in only when the command ended well and said so in as many words. Every surprise is "not signed in". */
function read(ended: boolean, out: string): SignIn {
  if (!ended) return 'not signed in';
  try {
    return (JSON.parse(out) as { loggedIn?: unknown } | null)?.loggedIn === true ? 'signed in' : 'not signed in';
  } catch {
    return 'not signed in';
  }
}

const missing = (e: unknown): boolean => (e as NodeJS.ErrnoException | null | undefined)?.code === 'ENOENT';

export function signInState(): SignIn {
  try {
    makeClaudeFolder();
    const r = spawnSync(claudeBinary(), ['auth', 'status'], { env: claudeEnv(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: signInCheck.timeoutMs, killSignal: 'SIGKILL' });
    return missing(r.error) ? 'not installed' : read(!r.error && r.status === 0, r.stdout ?? '');
  } catch {
    return 'not signed in';
  }
}

/** The same without blocking: the watcher goes on reading mail while it waits. */
export function signInStateLater(): Promise<SignIn> {
  return new Promise((resolve) => {
    try {
      makeClaudeFolder();
      // The second timer is for a program that leaves something behind which holds its output open.
      const late = setTimeout(() => resolve('not signed in'), signInCheck.timeoutMs + 1000);
      execFile(claudeBinary(), ['auth', 'status'], { env: claudeEnv(), encoding: 'utf8', timeout: signInCheck.timeoutMs, killSignal: 'SIGKILL' }, (error, stdout) => {
        clearTimeout(late);
        resolve(missing(error) ? 'not installed' : read(!error, stdout));
      });
    } catch {
      resolve('not signed in');
    }
  });
}

/** One plain sentence about the state, for screens. */
export function signInText(state: SignIn): string {
  if (state === 'signed in') return 'signed in';
  if (state === 'not installed') return 'Claude Code is not installed, so replies are recorded but Claude is not started (./relay claude)';
  return 'not signed in, so replies are recorded but Claude is not started (./relay claude)';
}

/** What `relay claude` prints. */
export function signInHelp(state: SignIn): string {
  const now =
    state === 'signed in'
      ? 'signed in. Nothing more to do.'
      : state === 'not installed'
        ? 'Claude Code is not installed on this Mac. Install it first (see README.md), then run the command above.'
        : 'not signed in. Replies are recorded, but Claude is not started until you sign in.';
  return `Claude for Relay

Relay starts the Claude Code program on this Mac when a real reply arrives. It never asks for, reads or keeps a
Claude password or token. You sign in with Claude Code's own command, into a folder that only Relay uses.
Run this one command in Terminal, and follow what it says:

  ${loginCommand()}

Right now: ${now}
Check again with: ./relay claude`;
}
