/** The setup with HQ's real paths, database, readers and write paths. */
import { DATA_DIR, HOME, KIT_CONFIG, KIT_DIGEST, readKit, STAGE02, VERSION } from '../config.ts';
import { neverStarted, renderControl, resumeAutopilot } from '../control.ts';
import { audit, getSettings, getValue, setValue } from '../db.ts';
import { openApp } from '../lib/open.ts';
import { riyadhFileStamp } from '../lib/time.ts';
import { copyAllowed, mustNotBeViewOnly, pruneBackups, writeAllowed } from '../lib/writes.ts';
import { calendarStatus, readCalendar } from '../readers/calendar.ts';
import { readEngineFacts } from '../readers/engine.ts';
import { readTaskRecords } from '../readers/tasks.ts';
import { kitRootFrom } from './kit.ts';
import { TASK_NO_BACKUP } from './messages.ts';
import { createSetup, SetupRefusal, type Setup } from './setup.ts';

/** The pages the first steps open in Chrome, where the autopilot needs the sign-ins. A request can name one, not give an address. */
export function chromePage(name: string | undefined): string | undefined {
  switch (name) {
    case 'extension':
      return 'https://chromewebstore.google.com/detail/claude/fcoeoabgfenejglbffodgkkbkcdhcgfn';
    case 'gmail':
      return 'https://mail.google.com/';
    case 'linkedin':
      return 'https://www.linkedin.com/';
    case 'portal':
      return STAGE02.portalUrl;
    default:
      return undefined;
  }
}

/** A dated backup, the new text, and only the newest backups kept: as the Tasks screen saves. */
export function saveTaskText(file: string, text: string, now = new Date()): void {
  const stamp = riyadhFileStamp(now);
  try {
    copyAllowed(file, `${file}.hq-backup-${stamp}`);
  } catch {
    throw new SetupRefusal('no_backup', TASK_NO_BACKUP, 500);
  }
  writeAllowed(file, text);
  pruneBackups(file);
}

export function hqSetup(hooks: { restart: () => void; changed: () => void }): Setup {
  return createSetup({
    home: HOME,
    settingsFile: KIT_CONFIG,
    startedWith: KIT_DIGEST,
    kitRoot: () => kitRootFrom(process.env, DATA_DIR),
    basicProblem: (file) => readKit(file).problem,
    now: () => new Date(),
    store: { get: getValue, set: setValue },
    renderControl,
    engine: readEngineFacts,
    calendar: () => calendarStatus(readCalendar(), new Date()),
    tasks: readTaskRecords,
    taskId: STAGE02.autopilotTaskId,
    saveTaskText,
    paused: () => {
      const state = getValue<{ paused?: { until: string | null } | null } | null>('control', null);
      // No state yet: the first start records it as paused.
      if (state === null) return true;
      const paused = state.paused;
      return !!paused && (paused.until === null || neverStarted() || new Date(paused.until).getTime() > Date.now());
    },
    resume: () => resumeAutopilot(),
    mayChange: mustNotBeViewOnly,
    openChrome: (page) => openApp('Google Chrome', { page: chromePage(page) }),
    settings: getSettings,
    version: VERSION,
    audit,
    changed: hooks.changed,
    restart: hooks.restart,
  });
}
