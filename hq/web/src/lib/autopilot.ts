/* What the screens say about the autopilot. Plain functions, so that the tests can read them. */
import type { AutopilotSummary, PauseMode } from '../../../shared/types.ts';
import { dayDate, hhmm, num, stamp, startOfDay } from './time.ts';

/**
 * none: there is no task for it yet. unread: HQ cannot tell, the timetable was not read.
 * unsafe: it is switched on, and HQ cannot promise that a pause stops it. Its notice says why.
 */
export type ApState = 'on' | 'paused' | 'off' | 'late' | 'none' | 'unread' | 'unsafe';

export function apState(a: AutopilotSummary): ApState {
  if (a.task) return a.task;
  if (!a.enabled) return 'off';
  if (a.paused) return 'paused';
  if (a.notice?.alert) return 'unsafe';
  if (a.late) return 'late';
  return 'on';
}

/** The dot beside the words. */
export const apDot = (st: ApState): string => `state-dot is-${st === 'none' || st === 'unread' ? 'off' : st === 'unsafe' ? 'red' : st}`;

/** States that want a look: their words are red. */
export const apRed = (st: ApState): boolean => st === 'late' || st === 'unsafe';

const HOUR = 3_600_000;

/** The three pauses. The second ends at the next 07:00 in Riyadh, and names that day. */
export function pauseChoices(now: number): Array<{ mode: PauseMode; label: string }> {
  const today = startOfDay(now) + 7 * HOUR;
  return [
    { mode: 'hour', label: 'For 1 hour' },
    { mode: 'morning', label: `Until 07:00, ${dayDate(today > now ? today : today + 24 * HOUR)}` },
    { mode: 'open', label: 'Until I resume' },
  ];
}

/** "until 07:00", "until Tue 07:00", "until you resume". */
export function pausedUntil(a: AutopilotSummary, now: number): string {
  if (!a.paused) return '';
  if (a.startFirst) return 'until you press “Start sending”';
  if (!a.paused.until) return 'until you resume';
  return `until ${stamp(a.paused.until, now)}`;
}

const CANNOT = 'HQ cannot pause it';

/** One quiet line: "next run 13:30", "paused until 07:00", "2 runs missed", "off". */
export function autopilotNote(a: AutopilotSummary, now: number): string {
  switch (apState(a)) {
    case 'none':
      // Without settings HQ knows of no task, and says what it did about one that was in use.
      return !a.notice ? 'not set up yet' : a.notice.alert ? CANNOT : 'paused';
    case 'unread':
      return 'not known';
    case 'unsafe':
      return a.unread ? 'not known' : CANNOT;
    case 'off':
      return 'off';
    case 'paused':
      return `paused ${pausedUntil(a, now)}`;
    case 'late':
      return a.missedRuns > 0 ? `${num(a.missedRuns)} ${a.missedRuns === 1 ? 'run' : 'runs'} missed` : 'late';
    default:
      return a.nextRunAt ? `next run ${hhmm(a.nextRunAt)}` : 'on';
  }
}

/** The big sentence on Outreach. */
export function stateSentence(a: AutopilotSummary, now: number): string {
  switch (apState(a)) {
    case 'none':
      return 'The autopilot is not set up yet.';
    case 'unread':
      return 'HQ cannot read the autopilot’s timetable.';
    case 'unsafe':
      return a.notice?.text ?? '';
    case 'off':
      return 'The autopilot is off. It is switched off in the Claude app.';
    case 'paused':
      return `The autopilot is paused ${pausedUntil(a, now)}.`;
    case 'late':
      return a.missedRuns > 0
        ? `The autopilot is late: ${num(a.missedRuns)} ${a.missedRuns === 1 ? 'run' : 'runs'} missed.`
        : 'The autopilot is late.';
    default:
      return a.nextRunAt ? `The autopilot is on. Next run at ${hhmm(a.nextRunAt)}.` : 'The autopilot is on.';
  }
}

/**
 * What stands beside that sentence. first-steps: a pointer to Home. why: a pointer to Health.
 * step-missing: the task works without HQ's step, and the "Refresh" message adds it.
 */
export type ApSteer = 'first-steps' | 'why' | 'nothing' | 'step-missing' | 'instructions-unread' | 'resume' | 'pause';

export function apSteer(a: AutopilotSummary): ApSteer {
  const st = apState(a);
  if (st === 'none') return 'first-steps';
  if (st === 'unread') return 'why';
  if (st === 'off') return 'nothing';
  if (!a.controllable) return a.stepMissing ? 'step-missing' : 'instructions-unread';
  // Never started: "Start sending" on Home is the only way, so there is no button here.
  if (a.paused && a.startFirst) return 'first-steps';
  return a.paused ? 'resume' : 'pause';
}

/** "Asked 13:54. It confirms at its next run.": only where there is a run that can confirm. */
export function pauseNote(a: AutopilotSummary): string {
  const st = apState(a);
  if (!a.paused || st === 'none' || st === 'unread') return '';
  if (a.paused.confirmedAt) return `Asked ${hhmm(a.paused.askedAt)}, confirmed ${hhmm(a.paused.confirmedAt)}.`;
  if (st === 'off') return '';
  return `Asked ${hhmm(a.paused.askedAt)}. It confirms at its next run${a.nextRunAt ? `, ${hhmm(a.nextRunAt)}` : ''}.`;
}

export interface ApRow {
  tone: 'ok' | 'warn' | 'error' | 'idle';
  main: string;
  sub: string;
}

/** Health's line about the autopilot. For 'none' the screen puts its link to Home under it. */
export function apRow(a: AutopilotSummary, now: number): ApRow {
  const last = a.lastRunAt ? `Last run ${stamp(a.lastRunAt, now)}.` : 'No run yet.';
  switch (apState(a)) {
    case 'none':
      return { tone: 'idle', main: 'Not set up yet', sub: '' };
    case 'unread':
      return { tone: 'warn', main: 'Not known', sub: 'HQ cannot read the Claude app’s timetable.' };
    case 'unsafe':
      return { tone: 'error', main: a.unread ? 'Not known' : CANNOT, sub: a.notice?.text ?? '' };
    case 'off':
      return { tone: 'idle', main: 'Off', sub: 'Switched off in the Claude app.' };
    case 'paused':
      return { tone: 'warn', main: `Paused ${pausedUntil(a, now)}`, sub: `${last} Asked at ${hhmm(a.paused?.askedAt ?? null)}.` };
    case 'late':
      return { tone: 'error', main: `Late, ${num(a.missedRuns)} ${a.missedRuns === 1 ? 'run' : 'runs'} missed`, sub: last };
    default:
      return { tone: 'ok', main: a.nextRunAt ? `On, next run ${hhmm(a.nextRunAt)}` : 'On', sub: `${last} ${a.timetable}.` };
  }
}
