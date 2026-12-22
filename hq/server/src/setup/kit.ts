/**
 * The kit's folder: where it is, its checks (scripts/kit-config.mjs, loaded from there) and its
 * renderer (scripts/render.mjs, run as a program of its own). HQ carries no copy of either.
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { KitConfig, KitRules } from '../../../../scripts/kit-config.mjs';
import type { SetupProblem } from '../../../shared/setup.ts';
import { KIT_DAMAGED, KIT_NOT_FOUND } from './messages.ts';

/** What HQ uses of kit-config.mjs, with the contract's signatures. */
export interface KitModule {
  RULES: KitRules;
  completeConfig(config: unknown, example: unknown): { config: KitConfig; filled: string[] };
  validateConfig(
    config: unknown,
    options: { kitRoot: string; home: string; today: string; example?: unknown },
  ): { problems: SetupProblem[]; warnings: SetupProblem[] };
  loadExample(kitRoot: string): KitConfig | Promise<KitConfig>;
  expandFolder(value: unknown, home: string): string | null;
}

export interface LoadedKit {
  root: string;
  module: KitModule;
  example: KitConfig;
}

export interface KitLookup {
  kit: LoadedKit | null;
  /** "" or one sentence that says what to do. */
  missing: string;
}

const NEEDED = ['scripts/render.mjs', 'scripts/kit-config.mjs', 'kit.config.example.json'] as const;

/**
 * Where the installer said the kit is: HQ_KIT_ROOT (tests), else "kitRoot" in config.json of HQ's
 * data folder. null when nothing says so.
 */
export function kitRootFrom(env: NodeJS.ProcessEnv, dataDir: string): string | null {
  if (env.HQ_KIT_ROOT) return path.resolve(env.HQ_KIT_ROOT);
  try {
    const root = (JSON.parse(fs.readFileSync(path.join(dataDir, 'config.json'), 'utf8')) as { kitRoot?: unknown }).kitRoot;
    return typeof root === 'string' && path.isAbsolute(root) ? path.resolve(root) : null;
  } catch {
    return null;
  }
}

/** Sizes and times of the kit's three files, or null when one is not there. */
export function kitSignature(root: string | null): string | null {
  if (root === null) return null;
  try {
    return [root, ...NEEDED.map((name) => {
      const stat = fs.statSync(path.join(root, name));
      if (!stat.isFile()) throw new Error('not a file');
      return `${stat.size}:${stat.mtimeMs}`;
    })].join('|');
  } catch {
    return null;
  }
}

export async function loadKit(root: string | null): Promise<KitLookup> {
  const signature = kitSignature(root);
  if (root === null || signature === null) return { kit: null, missing: KIT_NOT_FOUND };
  try {
    const file = path.join(root, 'scripts', 'kit-config.mjs');
    // The time in the address makes Node read the file again after an update of the kit.
    const address = `${pathToFileURL(file).href}?at=${fs.statSync(file).mtimeMs}`;
    const module = (await import(address)) as KitModule;
    for (const name of ['completeConfig', 'validateConfig', 'loadExample', 'expandFolder'] as const) {
      if (typeof module[name] !== 'function') throw new Error(`${name} is missing`);
    }
    if (typeof module.RULES !== 'object' || module.RULES === null) throw new Error('RULES is missing');
    const example = await module.loadExample(root);
    if (typeof example !== 'object' || example === null) throw new Error('the example is not settings');
    return { kit: { root, module, example }, missing: '' };
  } catch (error) {
    // The kit's own files, so nothing a person typed is in this.
    console.error('[hq] the kit could not be loaded:', error instanceof Error ? error.message : 'unknown error');
    return { kit: null, missing: KIT_DAMAGED };
  }
}

/* ------------------------------------------------------------------ */
/* Running render.mjs                                                  */
/* ------------------------------------------------------------------ */

export type RenderResult =
  | { kind: 'ok' }
  /** The settings need an answer: nothing was written. */
  | { kind: 'refused'; problems: SetupProblem[] }
  /** It did not finish in time. */
  | { kind: 'slow' }
  /** Anything else. `why` is for the log: never anything from the settings. */
  | { kind: 'failed'; why: string };

export interface RenderOptions {
  home: string;
  timeoutMs: number;
  check: boolean;
}

const KEY = /^[A-Za-z0-9_.]{0,80}$/;
const MESSAGE_MAX = 300;
const PROBLEMS_MAX = 100;

function messages(value: unknown): SetupProblem[] | null {
  if (!Array.isArray(value)) return null;
  const out: SetupProblem[] = [];
  for (const item of value) {
    const { key, message } = (item ?? {}) as { key?: unknown; message?: unknown };
    if (typeof key !== 'string' || typeof message !== 'string' || !KEY.test(key)) return null;
    if (out.length < PROBLEMS_MAX) out.push({ key, message: message.slice(0, MESSAGE_MAX) });
  }
  return out;
}

/** Exactly one JSON object with the agreed fields, and an exit code that says the same. */
export function parseRender(stdout: string, code: number): RenderResult {
  const failed = (why: string): RenderResult => ({ kind: 'failed', why });
  let out: unknown;
  try {
    out = JSON.parse(stdout.trim());
  } catch {
    return failed(`exit ${code}, no readable answer`);
  }
  if (typeof out !== 'object' || out === null || Array.isArray(out)) return failed(`exit ${code}, not an answer`);
  const { ok, problems, warnings, written, kept, error } = out as Record<string, unknown>;
  const found = messages(problems);
  if (
    typeof ok !== 'boolean' || found === null || messages(warnings) === null ||
    !Array.isArray(written) || !Array.isArray(kept) || !(error === null || typeof error === 'string')
  ) {
    return failed(`exit ${code}, the answer has another shape`);
  }
  if (ok && code === 0 && found.length === 0) return { kind: 'ok' };
  if (!ok && code === 2 && found.length > 0) return { kind: 'refused', problems: found };
  return failed(`exit ${code}`);
}

/** `node <kit>/scripts/render.mjs --json [--check] --config <file>`: no shell, a time limit, almost no environment. */
export function runRender(root: string, configFile: string, options: RenderOptions): Promise<RenderResult> {
  const args = [path.join(root, 'scripts', 'render.mjs'), '--json', ...(options.check ? ['--check'] : []), '--config', configFile];
  const env: NodeJS.ProcessEnv = { HOME: options.home, PATH: '/usr/bin:/bin', LANG: 'en_US.UTF-8' };
  if (process.env.TZ !== undefined) env.TZ = process.env.TZ;
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      args,
      { cwd: root, env, timeout: options.timeoutMs, killSignal: 'SIGKILL', maxBuffer: 1024 * 1024, encoding: 'utf8' },
      (error, stdout) => {
        if (error?.killed) return resolve({ kind: 'slow' });
        const code = error === null ? 0 : typeof error.code === 'number' ? error.code : -1;
        resolve(parseRender(stdout, code));
      },
    );
  });
}
