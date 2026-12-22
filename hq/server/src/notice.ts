/**
 * What a founder has to know about the autopilot's pause, beside its state: an alert when a pause from
 * HQ may not hold, or one quiet line that says what paused it when the founder did not. The same
 * sentences go to Home, Outreach, Health, the first steps and the menu bar.
 */
import type { AutopilotNotice, PauseCause } from '../../shared/types.ts';

export interface PauseTrouble {
  id: string;
  title: string;
  detail: string;
}

/** The task's text names another control file, or none: HQ's pause changes nothing for it. */
export const NOT_READ: PauseTrouble = {
  id: 'pause-not-read',
  title: 'HQ cannot pause the autopilot',
  detail: 'Its task does not read the file in which HQ pauses it. Update its instructions, or switch the task off in the Claude app.',
};

export const NOT_KNOWN: PauseTrouble = {
  id: 'pause-not-known',
  title: 'HQ cannot tell if a pause works',
  detail: 'HQ cannot read the instructions of the autopilot. To stop it, switch the task off in the Claude app.',
};

export const NOT_WRITTEN: PauseTrouble = {
  id: 'pause-not-written',
  title: 'HQ cannot write its pause file',
  detail: 'Switch the task off in the Claude app.',
};

export const NOT_SEEN: PauseTrouble = {
  id: 'pause-not-seen',
  title: 'HQ cannot read your outreach folder',
  detail:
    'So it cannot tell whether the autopilot is paused. Allow HQ in System Settings, Privacy & Security, Files & Folders. To stop the autopilot now, switch its task off in the Claude app.',
};

export interface NoticeInput {
  /** The task is switched on in the Claude app, or HQ cannot tell. */
  mayRun: boolean;
  /** The task's text names HQ's own control file. */
  installed: boolean;
  stepMissing: boolean;
  pauseFailed: boolean;
  /** macOS does not let HQ look at its control file. */
  blocked: boolean;
}

/** Why a pause from HQ may not stop the autopilot, or null. */
export function pauseTrouble(input: NoticeInput): PauseTrouble | null {
  if (!input.mayRun) return null;
  if (!input.installed) return input.stepMissing ? NOT_READ : NOT_KNOWN;
  if (input.blocked) return NOT_SEEN;
  return input.pauseFailed ? NOT_WRITTEN : null;
}

/** `startFirst`: only "Start sending" starts it again. */
export function causeLine(cause: PauseCause, startFirst: boolean): string {
  const go = `Press ${startFirst ? '“Start sending”' : 'Resume'} to go on.`;
  switch (cause) {
    case 'outside':
      return `The autopilot was paused outside HQ. ${go} If the pause comes back by itself, HQ may be open on a second Mac: use only one.`;
    case 'settings':
      return `HQ could not use your settings, so it paused the autopilot. ${go}`;
    case 'database':
      return `HQ’s database was damaged, so HQ started with a new one and paused the autopilot. ${go}`;
  }
}

export const alertOf = ({ title, detail }: PauseTrouble): AutopilotNotice => ({ text: `${title}. ${detail}`, alert: true });
