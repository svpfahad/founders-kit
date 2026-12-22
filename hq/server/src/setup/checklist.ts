/** The first steps after saving. Each row ticks itself from what is there now. */
import path from 'node:path';
import type { KitConfig } from '../../../../scripts/kit-config.mjs';
import type { SetupRow, SetupRowId, SetupTask } from '../../../shared/setup.ts';
import type { CalendarStatus } from '../../../shared/types.ts';
import { parseAcks } from '../control.ts';
import { parseCsv } from '../lib/csv.ts';
import { readText } from '../lib/files.ts';
import { riyadhLabel } from '../lib/time.ts';
import * as say from './messages.ts';

export interface ChecklistInput {
  folder: string;
  config: KitConfig;
  engine: { claudeApp: boolean; chrome: boolean; chromeLinked: boolean };
  calendar: Pick<CalendarStatus, 'state' | 'message'>;
  /** "Go on without it" was chosen for the calendar. */
  noCalendar: boolean;
  /** false: the task works in another folder than the outreach folder. true also when HQ cannot tell. */
  taskInFolder: boolean;
  task: SetupTask;
  taskEnabled: boolean;
  /** "" or why the Claude app's timetable could not be read. */
  taskProblem: string;
  /** Instructions that render.mjs made are in the folder. */
  rendered: boolean;
  /** When the task was made, or first seen. null while there is none. */
  taskSince: Date | null;
  accounts: boolean;
  /** "Start sending" was pressed, or the autopilot was resumed another way. */
  sending: boolean;
  /** Whether the autopilot is paused in HQ. */
  paused: boolean;
}

const MAX_BYTES = 8 * 1024 * 1024;

/** People named in prospects.csv and queue/send-queue.csv. */
export function countPeople(folder: string): number {
  let count = 0;
  for (const name of ['prospects.csv', path.join('queue', 'send-queue.csv')]) {
    try {
      count += parseCsv(readText(path.join(folder, name), MAX_BYTES)).rows.filter((row) => row.person || row.email).length;
    } catch {
      // Not there yet.
    }
  }
  return count;
}

/** Without permission mode Auto and its own folder, every run stops and waits. */
const worksAlone = (input: ChecklistInput): boolean => input.task.automatic === true && input.taskInFolder;

/** HQ works without the Mac calendar, so a "no" never holds the start back. */
function calendarRow(input: ChecklistInput): { done: boolean; detail: string } {
  const { state, message } = input.calendar;
  if (state === 'ok') return { done: true, detail: say.CALENDAR_OK };
  if (state === 'denied') return { done: true, detail: say.CALENDAR_DENIED };
  if (state === 'off') return { done: true, detail: say.CALENDAR_NONE };
  return input.noCalendar ? { done: true, detail: say.CALENDAR_SKIPPED } : { done: false, detail: message };
}

/** The first line of dashboard-ack.md written after `since` (with a minute of slack). */
export function firstAck(folder: string, since: Date): Date | null {
  try {
    const acks = parseAcks(readText(path.join(folder, 'dashboard-ack.md'), MAX_BYTES));
    return acks.find((ack) => ack.at.getTime() >= since.getTime() - 60_000)?.at ?? null;
  } catch {
    return null;
  }
}

function taskDetail(input: ChecklistInput): string {
  const { task } = input;
  if (input.taskProblem !== '') return input.taskProblem;
  if (!task.exists) return say.TASK_MISSING;
  if (!input.rendered) return say.NO_INSTRUCTIONS;
  if (!input.taskEnabled) return say.TASK_OFF;
  if (!task.upToDate) return say.TASK_OLD;
  const extra = [worksAlone(input) ? '' : say.TASK_ASKS, task.sameTimetable ? '' : say.TASK_TIMING].filter(Boolean);
  return extra.length > 0 ? extra.join(' ') : say.TASK_OK;
}

export function buildChecklist(input: ChecklistInput): SetupRow[] {
  const rows: SetupRow[] = [];
  const add = (id: SetupRowId, done: boolean, detail: string, locked = false): void => {
    rows.push({ id, title: say.TITLES[id], detail, done, locked });
  };
  const { engine, task } = input;

  add('claude', engine.claudeApp, engine.claudeApp ? say.CLAUDE_OPEN : say.CLAUDE_CLOSED);
  add('chrome', engine.chrome, !engine.chrome ? say.CHROME_CLOSED : engine.chromeLinked ? say.CHROME_LINKED : say.CHROME_UNLINKED);
  add('accounts', input.accounts, input.accounts ? say.ACCOUNTS_DONE : say.accountsToDo(input.config.channels?.linkedin === true));
  const dates = calendarRow(input);
  add('calendar', dates.done, dates.detail);

  const taskDone = task.exists && input.taskEnabled && task.upToDate && worksAlone(input);
  add('task', taskDone, taskDetail(input));

  const people = countPeople(input.folder);
  add('people', people > 0, people > 0 ? say.peopleDone(people) : say.PEOPLE_WAIT);

  const seen = input.taskSince ? firstAck(input.folder, input.taskSince) : null;
  add(
    'first-run',
    seen !== null,
    seen !== null ? say.runSeen(riyadhLabel(seen))
      : !taskDone ? say.RUN_AFTER_TASK
      : task.nextRunAt ? say.runNext(riyadhLabel(new Date(task.nextRunAt)))
      : say.RUN_WAITING,
    seen === null && !taskDone,
  );

  const ready = rows.every((row) => row.done);
  add('start', input.sending, input.sending ? (input.paused ? say.START_PAUSED : say.START_DONE) : ready ? say.START_READY : say.START_LOCKED, !input.sending && !ready);
  return rows;
}
