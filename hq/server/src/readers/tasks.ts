/**
 * Scheduled tasks. The Claude app owns the timetable (scheduled-tasks.json in
 * its own data folder); each task's instructions are a SKILL.md file under
 * ~/.claude/scheduled-tasks/. HQ reads both.
 */
import path from 'node:path';
import type { ScheduledTask, TaskInstructions } from '../../../shared/types.ts';
import { PATHS, tilde } from '../config.ts';
import { Cache, exists, listDir, mtime, readJson, readText, signature, SourceError } from '../lib/files.ts';
import { describeCron, nextRun, parseCron } from '../lib/cron.ts';
import { firstSentence } from '../lib/text.ts';
import { isoOrNull } from '../lib/time.ts';

export interface TaskRecord {
  id: string;
  name: string;
  cron: string | null;
  enabled: boolean;
  model: string;
  cwd: string;
  mode: string;
  lastRunAt: Date | null;
  /** When the Claude app made the task, when it says. */
  createdAt?: Date | null;
  /**
   * The Claude app starts each task a fixed few minutes after its timetable time (to spread the
   * load). This is that wait, measured from the last run. 0 when it is not known.
   */
  startDelayMs: number;
  /** The instructions file. Always inside ~/.claude/scheduled-tasks/. */
  file: string;
}

/** The longest wait HQ believes: the app's own limit is about 15 minutes. */
const MAX_START_DELAY_MS = 20 * 60_000;

function startDelay(lastRunAt: Date | null, lastDueAt: Date | null): number {
  if (!lastRunAt || !lastDueAt) return 0;
  const waited = lastRunAt.getTime() - lastDueAt.getTime();
  return waited > 0 && waited <= MAX_START_DELAY_MS ? waited : 0;
}

/**
 * The wait the Claude app usually puts between a timetable time and the start of that run, taken
 * from the starts of the task's recent runs. It is the middle value, so one odd run (a catch-up
 * after sleep, a run held back by the one before) does not move it. `fallback` when fewer than
 * three recent runs can be matched to a timetable time.
 */
export function usualStartDelay(cron: NonNullable<ReturnType<typeof parseCron>>, starts: number[], fallback: number): number {
  const waits: number[] = [];
  const recent = [...starts].filter((start) => Number.isFinite(start) && start > 0).sort((a, b) => b - a).slice(0, 9);
  for (const start of recent) {
    // The timetable time this run belongs to: the last one in the 20 minutes before it started.
    let due: Date | null = null;
    let cursor = new Date(start - MAX_START_DELAY_MS);
    for (let i = 0; i < 40; i += 1) {
      const next = nextRun(cron, cursor);
      if (!next || next.getTime() > start) break;
      due = next;
      cursor = next;
    }
    if (due) waits.push(start - due.getTime());
  }
  if (waits.length < 3) return fallback;
  waits.sort((a, b) => a - b);
  const middle = Math.floor(waits.length / 2);
  return waits.length % 2 === 1 ? (waits[middle] as number) : Math.round(((waits[middle - 1] as number) + (waits[middle] as number)) / 2);
}

/** When a task next starts: its next timetable time plus the app's wait. */
export function nextStart(cron: NonNullable<ReturnType<typeof parseCron>>, now: Date, startDelayMs: number): Date | null {
  const due = nextRun(cron, new Date(now.getTime() - startDelayMs));
  return due ? new Date(due.getTime() + startDelayMs) : null;
}

const SAFE_ID = /^(?!\.+$)[A-Za-z0-9._-]{1,80}$/;

function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function asDate(value: unknown): Date | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function notRead(error: unknown): unknown {
  return error instanceof SourceError ? new SourceError(`The Claude app's data folder was not read: ${error.plain}`) : error;
}

/**
 * The app keeps one timetable file per account folder. The one with tasks in it is the live one.
 * Empty when there is none yet, as on a new Mac. A folder that is there and cannot be read is an
 * error, unless another folder has a timetable.
 */
export function findTimetableFiles(): string[] {
  const out: string[] = [];
  let failure: unknown;
  const list = (dir: string): ReturnType<typeof listDir> => {
    try {
      return listDir(dir);
    } catch (error) {
      if (!(error instanceof SourceError && error.missing)) failure ??= error;
      return [];
    }
  };
  for (const org of list(PATHS.appSessionsDir)) {
    if (!org.isDir) continue;
    for (const account of list(org.path)) {
      if (!account.isDir) continue;
      const file = path.join(account.path, 'scheduled-tasks.json');
      if (exists(file)) out.push(file);
      // Lists the folder only to tell "no file" from "not allowed to look".
      else list(account.path);
    }
  }
  if (out.length === 0 && failure) throw notRead(failure);
  return out;
}

export function parseTimetable(json: unknown): TaskRecord[] {
  const list = (json as { scheduledTasks?: unknown } | null)?.scheduledTasks;
  if (!Array.isArray(list)) {
    throw new SourceError('The Claude app changed how it stores scheduled tasks. HQ needs an update to read them.');
  }
  const out: TaskRecord[] = [];
  for (const entry of list as Array<Record<string, unknown>>) {
    const id = asString(entry?.id);
    if (!SAFE_ID.test(id)) continue;
    const cron = asString(entry.cronExpression).trim();
    out.push({
      id,
      name: asString(entry.displayName) || id,
      cron: cron === '' ? null : cron,
      enabled: entry.enabled === true,
      model: asString(entry.model),
      cwd: asString(entry.cwd),
      mode: asString(entry.permissionMode),
      lastRunAt: asDate(entry.lastRunAt),
      createdAt: asDate(entry.createdAt),
      startDelayMs: startDelay(asDate(entry.lastRunAt), asDate(entry.lastScheduledFor)),
      // Never the path stored in the app's file: only the fixed folder plus the checked id.
      file: path.join(PATHS.tasksDir, id, 'SKILL.md'),
    });
  }
  return out;
}

const cache = new Cache<TaskRecord[]>();

export function readTaskRecords(): TaskRecord[] {
  const files = findTimetableFiles();
  if (files.length === 0) return [];
  return cache.get(signature(files), () => {
    let best: TaskRecord[] = [];
    let failure: SourceError | null = null;
    for (const file of files) {
      try {
        const records = parseTimetable(readJson(file));
        if (records.length > best.length) best = records;
      } catch (error) {
        if (error instanceof SourceError) failure = error;
      }
    }
    if (best.length === 0 && failure) throw failure;
    return best;
  });
}

export function modelLabel(model: string): string {
  const lower = model.toLowerCase();
  if (lower.includes('fable')) return 'Fable';
  if (lower.includes('opus')) return 'Opus';
  if (lower.includes('sonnet')) return 'Sonnet';
  if (lower.includes('haiku')) return 'Haiku';
  return model;
}

const summaries = new Map<string, Cache<string>>();

/** The "description:" line at the top of a task's instructions, as one sentence. */
function summaryOf(record: TaskRecord): string {
  let cache = summaries.get(record.id);
  if (!cache) {
    cache = new Cache<string>();
    summaries.set(record.id, cache);
  }
  try {
    return cache.get(signature([record.file]), () => {
      const head = readText(record.file).slice(0, 4000);
      const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(head);
      const description = front ? /^description:\s*(.+)$/m.exec(front[1] as string)?.[1] : undefined;
      return description ? firstSentence(description.replace(/^["']|["']$/g, ''), 150) : '';
    });
  } catch {
    return '';
  }
}

export function toScheduledTask(record: TaskRecord, now: Date): ScheduledTask {
  const cron = record.cron ? parseCron(record.cron) : null;
  return {
    id: record.id,
    name: record.name,
    summary: summaryOf(record),
    enabled: record.enabled,
    cron: record.cron,
    timetable: describeCron(record.cron),
    lastRunAt: isoOrNull(record.lastRunAt),
    nextRunAt: record.enabled && cron ? isoOrNull(nextStart(cron, now, record.startDelayMs)) : null,
    model: modelLabel(record.model),
    folder: record.cwd ? tilde(record.cwd) : '',
    mode: record.mode,
    pausable: false,
    paused: null,
  };
}

export function readInstructions(record: TaskRecord): TaskInstructions {
  return {
    id: record.id,
    name: record.name,
    text: readText(record.file, 2 * 1024 * 1024),
    savedAt: isoOrNull(mtime(record.file)),
    path: tilde(record.file),
  };
}
