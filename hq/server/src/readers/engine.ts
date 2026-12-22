/**
 * Is the engine running? The engine is the Claude app (it runs the timetable)
 * plus Chrome (the autopilot works in it). Checked with fixed commands only.
 */
import { execFileSync } from 'node:child_process';
import { CHROME_BINARY_SUFFIX, CLAUDE_APP_BINARY, PATHS } from '../config.ts';
import { readJson } from '../lib/files.ts';
import { isoOrNull } from '../lib/time.ts';

export interface EngineFacts {
  claudeApp: boolean;
  chrome: boolean;
  /** The Claude extension's helper is running, so Chrome is linked to the Claude app. */
  chromeLinked: boolean;
  onPower: boolean | null;
  battery: number | null;
}

let factsAt = 0;
let facts: EngineFacts | null = null;
const TTL_MS = 5_000;

function run(file: string, args: string[]): string {
  return execFileSync(file, args, { encoding: 'utf8', timeout: 4_000, maxBuffer: 8 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });
}

export function readEngineFacts(): EngineFacts {
  // Tests and the made-up demo data set this instead of looking at real processes.
  const fake = process.env.HQ_FAKE_ENGINE;
  if (fake) {
    const on = fake !== 'stopped';
    return { claudeApp: on, chrome: on, chromeLinked: on, onPower: true, battery: 100 };
  }
  const nowMs = Date.now();
  if (facts && nowMs - factsAt < TTL_MS) return facts;

  let claudeApp = false;
  let chrome = false;
  let chromeLinked = false;
  try {
    for (const line of run('/bin/ps', ['-axo', 'comm=']).split('\n')) {
      const command = line.trim();
      if (command === CLAUDE_APP_BINARY) claudeApp = true;
      else if (command.endsWith(CHROME_BINARY_SUFFIX)) chrome = true;
      else if (command.endsWith('/chrome-native-host') || command === 'chrome-native-host') chromeLinked = true;
    }
  } catch {
    // Left as "not running": Health then says so and offers Start engine.
  }

  let onPower: boolean | null = null;
  let battery: number | null = null;
  try {
    const text = run('/usr/bin/pmset', ['-g', 'batt']);
    if (/AC Power/.test(text)) onPower = true;
    else if (/Battery Power/.test(text)) onPower = false;
    const percent = /(\d{1,3})%/.exec(text);
    if (percent) battery = Math.min(100, Number(percent[1]));
  } catch {
    // Unknown power state is shown as unknown.
  }

  facts = { claudeApp, chrome, chromeLinked, onPower, battery };
  factsAt = nowMs;
  return facts;
}

/** Forget the last check, so the next read looks again (used right after Start engine). */
export function forgetEngineFacts(): void {
  facts = null;
}

export interface Usage {
  fiveHour: number | null;
  sevenDay: number | null;
  at: string | null;
}

function percent(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.min(100, Math.round(value))) : null;
}

/** The newest sample in the Claude app's plan-usage history. */
export function readUsage(): Usage {
  const json = readJson(PATHS.usageFile) as { samples?: Array<{ t?: unknown; u?: { fh?: unknown; sd?: unknown } }> };
  const samples = Array.isArray(json?.samples) ? json.samples : [];
  const last = samples[samples.length - 1];
  if (!last) return { fiveHour: null, sevenDay: null, at: null };
  const at = typeof last.t === 'number' ? isoOrNull(new Date(last.t)) : null;
  return { fiveHour: percent(last.u?.fh), sevenDay: percent(last.u?.sd), at };
}
