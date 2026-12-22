/** The scheduled task that runs the outreach: does it have the instructions the settings give, and putting them in. */
import fs from 'node:fs';
import path from 'node:path';
import type { KitConfig } from '../../../../scripts/kit-config.mjs';
import type { SetupTask } from '../../../shared/setup.ts';
import { parseCron } from '../lib/cron.ts';
import { readBytes, readText, reallyInside, SourceError } from '../lib/files.ts';
import { isoOrNull } from '../lib/time.ts';
import { nextStart, type TaskRecord } from '../readers/tasks.ts';
import { TASK_TOP_UNREADABLE } from './messages.ts';

const MAX_BYTES = 2 * 1024 * 1024;
const FRONT = /^\uFEFF?---[ \t]*\r?\n(?:[\s\S]*?\r?\n)??---[ \t]*(?:\r?\n|$)/;

export interface Instructions {
  /** The settings block at the top, as it is: "" when there is none. */
  head: string;
  /** The empty lines between it and the text. */
  gap: string;
  body: string;
}

/** Splits a task's instructions. null when the block at the top is opened and never closed. */
export function splitInstructions(text: string): Instructions | null {
  const head = FRONT.exec(text)?.[0] ?? '';
  if (head === '' && /^\uFEFF?---[ \t]*\r?\n/.test(text)) return null;
  const rest = text.slice(head.length);
  const gap = /^(?:[ \t]*\r?\n)*/.exec(rest)?.[0] ?? '';
  return { head, gap, body: rest.slice(gap.length) };
}

/** Line ends, and empty lines at the start and the end, make no difference. */
function comparable(text: string): string {
  return text
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .replace(/^\n+|\n+$/g, '');
}

/** `<outreach folder>/.kit/autopilot-SKILL.md`, or null when render.mjs has not made it. */
export function readRendered(folder: string): string | null {
  const file = path.join(folder, '.kit', 'autopilot-SKILL.md');
  try {
    if (fs.lstatSync(file).isSymbolicLink() || !reallyInside(file, folder)) return null;
    const text = readText(file, MAX_BYTES);
    return text.trim() === '' ? null : text;
  } catch {
    return null;
  }
}

export function sameInstructions(taskFile: string, rendered: string): boolean {
  try {
    const parts = splitInstructions(readText(taskFile, MAX_BYTES));
    return parts !== null && comparable(parts.body) === comparable(rendered);
  } catch {
    return false;
  }
}

/** The task's file with the rendered text below its settings block, which stays byte for byte. */
export function withInstructions(taskFile: string, rendered: string): string {
  let text: string;
  try {
    // "fatal": a file that is not plain UTF-8 would not come back byte for byte.
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(readBytes(taskFile, MAX_BYTES));
  } catch (error) {
    if (error instanceof SourceError) throw error;
    throw new SourceError(TASK_TOP_UNREADABLE);
  }
  const parts = splitInstructions(text);
  if (parts === null) throw new SourceError(TASK_TOP_UNREADABLE);
  const body = `${rendered.replace(/\s+$/, '')}\n`;
  if (parts.head === '') return body;
  const head = parts.head.endsWith('\n') ? parts.head : `${parts.head}\n`;
  return `${head}${parts.gap || '\n'}${body}`;
}

/** Permission modes in which a run does not stop to ask. null: HQ cannot tell. */
export function automaticMode(mode: string): boolean | null {
  if (mode === 'auto' || mode === 'bypassPermissions') return true;
  if (mode === 'default' || mode === 'acceptEdits' || mode === 'plan') return false;
  return null;
}

const CONTROL_NAME = 'dashboard-control.md';

/**
 * The folders whose control file a task's text names, as far as those files are there. A path may
 * hold spaces, so every place in the line where one could begin is tried. null: the text names no
 * control file at all, or cannot be read.
 */
export function namedFolders(record: Pick<TaskRecord, 'file' | 'cwd'>, home: string): string[] | null {
  let text: string;
  try {
    text = readText(record.file, MAX_BYTES);
  } catch {
    return null;
  }
  if (!text.includes(CONTROL_NAME)) return null;
  const isFile = (file: string): boolean => {
    try {
      return !fs.lstatSync(file).isDirectory();
    } catch {
      return false;
    }
  };
  const found = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    for (let end = line.indexOf(CONTROL_NAME); end >= 0; end = line.indexOf(CONTROL_NAME, end + 1)) {
      const before = line.slice(0, end);
      if (!before.endsWith('/')) {
        // The name alone: in the folder the task works in.
        if (record.cwd) found.add(path.resolve(record.cwd.replace(/^~(?=\/|$)/, home)));
        continue;
      }
      for (const { index } of before.matchAll(/~?\//g)) {
        const folder = path.resolve(before.slice(index).replace(/^~(?=\/)/, home));
        if (!isFile(path.join(folder, CONTROL_NAME))) continue;
        found.add(folder);
        break;
      }
    }
  }
  return [...found].filter((folder) => isFile(path.join(folder, CONTROL_NAME)));
}

function sameTimes(a: string | null, b: unknown): boolean {
  const one = a === null ? null : parseCron(a);
  const two = typeof b === 'string' ? parseCron(b) : null;
  if (!one || !two) return false;
  return (['minutes', 'hours', 'days', 'months', 'weekdays'] as const).every((field) => one[field].join() === two[field].join());
}

const model = (name: string): string => name.replace(/\[[^\]]*\]$/, '');

export const NO_TASK_FACTS: SetupTask = { exists: false, upToDate: false, sameTimetable: false, automatic: null, nextRunAt: null };

export function taskFacts(record: TaskRecord | undefined, folder: string, config: KitConfig, now: Date): SetupTask {
  if (!record) return NO_TASK_FACTS;
  const rendered = readRendered(folder);
  const cron = record.cron ? parseCron(record.cron) : null;
  return {
    exists: true,
    upToDate: rendered !== null && sameInstructions(record.file, rendered),
    sameTimetable: sameTimes(record.cron, config.schedule?.cron) && model(record.model) === model(String(config.models?.autopilot ?? '')),
    automatic: automaticMode(record.mode),
    nextRunAt: record.enabled && cron ? isoOrNull(nextStart(cron, now, record.startDelayMs)) : null,
  };
}
