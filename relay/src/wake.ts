// Starts Claude when a real reply arrived: a fresh, small, unattended run that can use only Relay's own tools.
// One run at a time, a short wait first so several replies share one run, and hard limits on turns and cost.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { claudeBinary, claudeEnv, makeClaudeFolder, signInStateLater } from './claude.ts';
import { FILES, HOME_DIR, TOOL_ROOT, config, ensureHome, riyadhStamp } from './config.ts';
import { readMode, sendBlock } from './control.ts';
import { describe } from './errors.ts';
import { TOOL_USED, noteForFounder, setAsideCopies, setAsideDoNotContact } from './actions.ts';
import { arrivedAt, pendingForWake, setEventState, type RelayEvent } from './events.ts';
import { STALE_MS, isLocked, touchLock, tryLock, unlock } from './lock.ts';
import { inProgress, longestMs } from './outlook/post.ts';
import { kfupmSends } from './outlook/send.ts';

/** The tools a wake may use. Anything else is refused by the run's permission mode. */
export const WAKE_TOOLS = ['events_pending', 'thread_read', 'prospect_lookup', 'reply_send', 'event_done', 'note_for_founder', 'do_not_contact', 'calendar_free', 'calendar_book', 'calendar_move', 'calendar_cancel', 'calendar_witness'].map((t) => `mcp__relay__${t}`);

const MCP_CONFIG = path.join(HOME_DIR, 'wake-mcp.json');
const ATTEMPTS = path.join(HOME_DIR, 'wake-attempts.json');
/** Set while Claude cannot work: when to try again, and that the founder was told. A run that works removes it. */
const WAITING = path.join(HOME_DIR, 'wake-waiting.json');
const RETRY_MS = 30 * 60_000;

interface Waiting {
  until?: number;
  told?: boolean;
}

/** Keeps the replies waiting, and tells the founder once, not once a try. */
function waitAndTell(note: string, until?: number): void {
  const waiting = readJson<Waiting>(WAITING, {});
  ensureHome();
  if (!waiting.told) noteForFounder(note);
  fs.writeFileSync(WAITING, JSON.stringify({ ...(until ? { until } : {}), told: true } satisfies Waiting));
}

/**
 * The first message of a wake. It names the events by id only: who wrote and what they wrote is read through
 * thread_read, where it is marked as data. Nothing a stranger typed (a name, a subject) is ever in the prompt.
 */
export function wakePrompt(events: RelayEvent[], mode: 'watch' | 'live'): string {
  const modeLine =
    mode === 'watch'
      ? 'Relay is in watch mode: reply_send keeps your reply as a draft and sends nothing, and the calendar tools change nothing. Write the reply exactly as you would send it.'
      : 'Relay is live: reply_send sends the email.';
  return [`${events.length} new repl${events.length === 1 ? 'y' : 'ies'} to handle: ${events.map((e) => `event ${e.id}`).join(', ')}.`, modeLine, 'Handle each event as your instructions say, then stop.'].join('\n');
}

/** The wake's instructions, made from the kit's template by scripts/render.mjs. */
export function promptFile(): string {
  return path.resolve(process.env.RELAY_PROMPT ?? path.join(TOOL_ROOT, 'prompts', 'reply-handler.md'));
}

/** The command line of one wake. Kept apart from running it, so tests can check it. */
export function wakeArgs(prompt: string): string[] {
  const w = config().wake;
  return [
    '-p',
    prompt,
    '--system-prompt-file',
    promptFile(),
    '--mcp-config',
    MCP_CONFIG,
    '--strict-mcp-config',
    '--setting-sources',
    '',
    '--disable-slash-commands',
    '--tools',
    '',
    '--allowedTools',
    WAKE_TOOLS.join(','),
    '--permission-mode',
    'dontAsk',
    '--max-turns',
    String(w.maxTurns),
    '--max-budget-usd',
    String(w.maxBudgetUsd),
    '--model',
    w.model,
    '--effort',
    w.effort,
    '--output-format',
    'json',
  ];
}

/** The MCP settings of one wake. They name the events this run may touch: Relay's tools refuse every other one. */
function writeMcpConfig(eventIds: string[]): void {
  ensureHome();
  // The limits are given twice, as arguments and as environment, so they hold even if one of the two is dropped on the way.
  const cfg = {
    mcpServers: {
      relay: {
        command: process.execPath,
        args: [path.join(TOOL_ROOT, 'src', 'mcp.ts'), '--wake', eventIds.join(',')],
        env: { RELAY_WAKE: '1', RELAY_WAKE_EVENTS: eventIds.join(',') },
      },
    },
  };
  fs.writeFileSync(MCP_CONFIG, JSON.stringify(cfg, null, 2));
}

function readJson<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
  } catch {
    return fallback;
  }
}

function wakesInLastHour(): number {
  try {
    const cutoff = Date.now() - 3600_000;
    return fs.readdirSync(FILES.wakes).filter((f) => f.endsWith('.json') && fs.statSync(path.join(FILES.wakes, f)).mtimeMs > cutoff).length;
  } catch {
    return 0;
  }
}

export interface WakeResult {
  ran: boolean;
  /** Why no run was started, when none was. */
  skipped?: string;
  events?: string[];
  ok?: boolean;
  turns?: number;
  costUsd?: number;
  tokens?: { input: number; cacheWrite: number; cacheRead: number; output: number };
  result?: string;
  /** Claude refused the sign-in: the replies keep waiting until the founder signs in again. */
  authFailed?: boolean;
  file?: string;
}

interface ClaudeJson {
  is_error?: boolean;
  result?: string;
  num_turns?: number;
  total_cost_usd?: number;
  session_id?: string;
  usage?: { input_tokens?: number; cache_creation_input_tokens?: number; cache_read_input_tokens?: number; output_tokens?: number };
}

/** In watch mode a reply that has waited this long is no longer Relay's to rehearse on. */
const WATCH_BACKLOG_MS = 2 * 3600_000;

/**
 * Watch mode only. The autopilot that still answers the mail has dealt with a reply by the time it is two hours
 * old, so Relay sets it aside instead of starting Claude for it. Without this, every reply recorded while Relay
 * only watched would start a run the moment Claude is signed in. In live mode nothing is set aside: a
 * reply that waited overnight is still Relay's to answer. Returns how many were set aside.
 */
export function setAsideWatchBacklog(now = Date.now()): number {
  if (readMode() !== 'watch') return 0;
  let n = 0;
  for (const e of pendingForWake()) {
    const arrived = Date.parse(e.receivedAt || e.at);
    if (!Number.isFinite(arrived) || now - arrived <= WATCH_BACKLOG_MS) continue;
    setEventState(e.id, 'skipped', 'watch mode: waited over 2 hours, left to the autopilot that still answers the mail');
    n++;
  }
  return n;
}

/** In live mode a reply older than this is the founder's to answer: an answer out of the blue weeks later does harm. */
const LIVE_STALE_MS = 3 * 86400_000;

/**
 * Live mode only: after Relay was off for a while, the mail of that time is read as new. What is older than 3 days is
 * set aside, with one note for the founder. Returns how many.
 */
export function setAsideStale(now = Date.now()): number {
  if (readMode() !== 'live') return 0;
  const old: string[] = [];
  for (const e of pendingForWake()) {
    const arrived = e.channel === 'kfupm' ? arrivedAt(e) : Date.parse(e.receivedAt || e.at);
    if (!Number.isFinite(arrived) || now - arrived <= LIVE_STALE_MS) continue;
    setEventState(e.id, 'skipped', 'arrived more than 3 days ago: not answered by itself');
    old.push(e.name || e.from);
  }
  if (old.length > 0) {
    const who = old.slice(0, 5).join(', ') + (old.length > 5 ? ` and ${old.length - 5} more` : '');
    noteForFounder(`${old.length} repl${old.length === 1 ? 'y' : 'ies'} older than 3 days ${old.length === 1 ? 'was' : 'were'} set aside and not answered (from ${who}). Answer them yourself if they still wait.`);
  }
  return old.length;
}

/** How long a run may take: ten minutes, and the time each answer from KFUPM Outlook can take on top of that. */
export function runLimit(batch: RelayEvent[]): number {
  // Each may be looked at in Outlook when the thread is read and when a call is booked, before the answer itself.
  return 10 * 60_000 + (kfupmSends() ? batch.filter((e) => e.channel === 'kfupm').length * 3 * longestMs() : 0);
}

/** Runs one wake now, if there is something to handle and nothing forbids it. */
export async function runWake(log: (line: string) => void = () => undefined): Promise<WakeResult> {
  if (pendingForWake().length === 0) return { ran: false, skipped: 'nothing is waiting' };
  // People the founder marked "do not contact" never reach Claude. If the marks cannot be read, no run starts.
  try {
    const aside = setAsideDoNotContact();
    if (aside > 0) log(`${aside} repl${aside === 1 ? 'y' : 'ies'} set aside: the sender is marked do not contact`);
  } catch (e) {
    return { ran: false, skipped: `held: ${describe(e).message}` };
  }
  const stale = setAsideStale();
  if (stale > 0) log(`${stale} repl${stale === 1 ? 'y' : 'ies'} older than 3 days set aside`);
  const old = setAsideWatchBacklog();
  if (old > 0) log(`${old} older repl${old === 1 ? 'y' : 'ies'} set aside (watch mode: the autopilot answers them)`);
  // Only a help: if it fails, both entries stay and the run goes on.
  const copies = await setAsideCopies().catch((e) => (log(`the two mailboxes could not be compared: ${describe(e).message}`), 0));
  if (copies > 0) log(`${copies} repl${copies === 1 ? 'y' : 'ies'} set aside: the same email is in the other mailbox`);
  const events = pendingForWake();
  if (events.length === 0) return { ran: false, skipped: 'nothing is waiting' };
  // Paused, Email off, or an unreadable control file: no run is started, and the replies wait until that changes.
  const block = sendBlock('email');
  if (block) return { ran: false, skipped: `held: ${block}` };
  if (!fs.existsSync(promptFile())) return { ran: false, skipped: `the wake's instructions are not made yet (${promptFile()}). Run: node "${path.resolve(TOOL_ROOT, '..', 'scripts', 'render.mjs')}"` };
  if (isLocked(FILES.wakeLock, STALE_MS)) return { ran: false, skipped: 'another wake is running' };
  const { until = 0 } = readJson<Waiting>(WAITING, {});
  // The second test: a clock that was set back must not leave the replies waiting for days.
  if (until > Date.now() && until <= Date.now() + RETRY_MS) return { ran: false, skipped: `the last run could not work (usage limit, sign-in or network): next try at ${riyadhStamp(new Date(until))} Riyadh` };
  if (wakesInLastHour() >= config().limits.wakesPerHour) return { ran: false, skipped: `the limit of ${config().limits.wakesPerHour} wakes an hour is reached` };
  // Asked last, and only when a run would otherwise start: `claude auth status` is a program of its own.
  const signIn = await signInStateLater();
  if (signIn !== 'signed in') {
    const why = signIn === 'not installed' ? 'Claude Code is not installed on this Mac (./relay claude)' : 'Claude is not signed in for Relay. Run ./relay claude to see the one command that signs it in';
    waitAndTell(`Replies are waiting and nobody answers them: ${why.replace(/\.$/, '')}. In Terminal: cd "${TOOL_ROOT}" && ./relay claude`);
    return { ran: false, skipped: why };
  }

  ensureHome();
  if (!tryLock(FILES.wakeLock, STALE_MS)) return { ran: false, skipped: 'another wake is running' };
  const beat = setInterval(() => touchLock(FILES.wakeLock), 60_000);
  try {
    return await runLocked(events.slice(0, 5), log);
  } finally {
    clearInterval(beat);
    unlock(FILES.wakeLock);
  }
}

async function runLocked(batch: RelayEvent[], log: (line: string) => void): Promise<WakeResult> {
  const w = config().wake;
  fs.mkdirSync(w.cwd, { recursive: true });
  makeClaudeFolder();
  writeMcpConfig(batch.map((e) => e.id));
  const mode = readMode();
  const args = wakeArgs(wakePrompt(batch, mode));
  const started = new Date();
  const env = claudeEnv({
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
    // An answer from the KFUPM mailbox is sent by the watcher: the tool waits for it, seven minutes at the most.
    MCP_TOOL_TIMEOUT: String(longestMs() + 60_000),
  });

  fs.rmSync(TOOL_USED, { force: true });
  const child = spawn(claudeBinary(), args, { cwd: w.cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
  log(`wake started for ${batch.map((e) => e.id).join(', ')}`);
  let out = '';
  let err = '';
  child.stdout.on('data', (d: Buffer) => (out += d.toString()));
  child.stderr.on('data', (d: Buffer) => (err += d.toString().slice(0, 4000)));
  const timeout = setTimeout(() => child.kill('SIGTERM'), runLimit(batch));
  const code: number | null = await new Promise((resolve) => {
    child.on('error', () => resolve(-1));
    child.on('close', (c) => resolve(c));
  });
  clearTimeout(timeout);

  let parsed: ClaudeJson = {};
  try {
    parsed = JSON.parse(out.trim().split('\n').pop() ?? '{}') as ClaudeJson;
  } catch {
    // Not JSON: the run failed before it could answer.
  }
  // A run that could not sign in still exits with code 0: the JSON says whether it worked.
  const ok = code === 0 && parsed.is_error === false;
  const authFailed = !ok && /authenticat|not logged in|oauth|invalid api key|\/login/i.test(parsed.result ?? err);
  const u = parsed.usage ?? {};
  const result: WakeResult = {
    ran: true,
    events: batch.map((e) => e.id),
    ok,
    turns: parsed.num_turns ?? 0,
    costUsd: parsed.total_cost_usd ?? 0,
    tokens: { input: u.input_tokens ?? 0, cacheWrite: u.cache_creation_input_tokens ?? 0, cacheRead: u.cache_read_input_tokens ?? 0, output: u.output_tokens ?? 0 },
    result: (parsed.result ?? err ?? '').slice(0, 2000),
    ...(authFailed ? { authFailed: true } : {}),
  };
  const file = path.join(FILES.wakes, `${started.toISOString().replace(/[:.]/g, '-')}.json`);
  fs.writeFileSync(file, JSON.stringify({ startedAt: started.toISOString(), seconds: Math.round((Date.now() - started.getTime()) / 1000), mode, exitCode: code, sessionId: parsed.session_id ?? null, ...result }, null, 2));
  result.file = file;
  log(`wake ${ok ? 'finished' : 'FAILED'}: ${result.turns} turns, ${result.tokens ? result.tokens.input + result.tokens.cacheWrite + result.tokens.cacheRead + result.tokens.output : 0} tokens`);

  // A run that failed before it used a tool never got to the replies (usage limit, sign-in, network): it is no try.
  const usedATool = fs.existsSync(TOOL_USED) || (parsed.num_turns ?? 0) > 1;
  if (!ok && (authFailed || !usedATool)) {
    log(authFailed ? 'Claude refused the sign-in. The replies keep waiting. Run: ./relay claude' : 'Claude could not work. The replies keep waiting, next try in 30 minutes.');
    const why = authFailed ? `Claude refused the sign-in. In Terminal: cd "${TOOL_ROOT}" && ./relay claude` : `Claude could not work (${(result.result ?? '').replace(/\s+/g, ' ').slice(0, 160) || 'no answer'})`;
    waitAndTell(`Replies are waiting: ${why}. They are not lost: Relay tries again every 30 minutes.`, Date.now() + RETRY_MS);
    return result;
  }
  if (ok) fs.rmSync(WAITING, { force: true });
  // An answer can still be on its way through KFUPM Outlook when the run ends. Its outcome counts, not the run's.
  for (const until = Date.now() + longestMs(); Date.now() < until && batch.some((e) => inProgress(e.id)); ) await new Promise((r) => setTimeout(r, 1000));
  // An event the run left open is tried once more; after two failed tries it is set aside for the founder.
  const attempts = readJson<Record<string, number>>(ATTEMPTS, {});
  const stillOpen = new Set(pendingForWake().map((e) => e.id));
  for (const e of batch) {
    if (!stillOpen.has(e.id)) {
      delete attempts[e.id];
      continue;
    }
    attempts[e.id] = (attempts[e.id] ?? 0) + 1;
    if (attempts[e.id] >= 2) {
      setEventState(e.id, 'skipped', 'two wakes did not finish this one: needs the founder or a session');
      noteForFounder(`A reply from ${e.from} was not handled: two Claude runs failed on it. Answer it yourself or ask a session to. (${(result.result ?? '').slice(0, 120)})`, e.id);
      delete attempts[e.id];
    }
  }
  fs.writeFileSync(ATTEMPTS, JSON.stringify(attempts));
  return result;
}

let timer: NodeJS.Timeout | null = null;

/** Asks for a wake after the usual short wait. Several calls within the wait become one run. */
export function scheduleWake(log: (line: string) => void = () => undefined, delaySeconds = config().wake.debounceSeconds): void {
  if (timer) return;
  timer = setTimeout(() => {
    timer = null;
    runWake(log)
      .then((r) => {
        if (!r.ran) log(`no wake: ${r.skipped}`);
        // More may have arrived while the run was going.
        else if (pendingForWake().length > 0) scheduleWake(log);
      })
      .catch((e) => log(`wake error: ${describe(e).message}`));
  }, delaySeconds * 1000);
}
