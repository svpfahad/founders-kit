/**
 * Tells open screens when to fetch again. Changes are collected for half a
 * second so that one save by the autopilot becomes one message.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { ScreenId, ServerEvent } from '../../shared/types.ts';
import { DATA_DIR, PATHS } from './config.ts';
import { endPause } from './control.ts';
import { macAnswered, whenMacAnswers } from './lib/access.ts';
import { engineSummary, gather, TRACKER_SETTLE_MS } from './screens.ts';

type Listener = (event: ServerEvent) => void;

export class Hub {
  private readonly listeners = new Set<Listener>();
  private readonly pending = new Set<ScreenId>();
  private timer: NodeJS.Timeout | null = null;

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  send(event: ServerEvent): void {
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch {
        // One broken connection must not stop the others.
      }
    }
  }

  changed(screens: readonly ScreenId[]): void {
    for (const screen of screens) this.pending.add(screen);
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      const list = [...this.pending];
      this.pending.clear();
      if (list.length > 0) this.send({ type: 'changed', screens: list });
    }, 500);
    this.timer.unref();
  }

  get size(): number {
    return this.listeners.size;
  }
}

const QUEUE_CAP = 200;

/**
 * The events that wait for one window. A slow or sleeping window must not fill the memory: of a
 * reply being written only the newest text is kept, and when too much waits all of it becomes one
 * "everything changed".
 */
export class EventQueue {
  private events: ServerEvent[] = [];

  push(event: ServerEvent): void {
    if (event.type === 'chat-text' || event.type === 'chat') {
      this.events = this.events.filter((e) => e.type !== event.type || e.chatId !== event.chatId);
    }
    this.events.push(event);
    if (this.events.length > QUEUE_CAP) {
      this.events = [...this.events.filter((e) => e.type === 'hello'), { type: 'changed', screens: [...ALL_SCREENS] }];
    }
  }

  shift(): ServerEvent | undefined {
    return this.events.shift();
  }

  get length(): number {
    return this.events.length;
  }
}

function watch(dir: string, recursive: boolean, seen: (name: string | null) => void): fs.FSWatcher | null {
  try {
    const watcher = fs.watch(dir, { persistent: false, recursive }, (_type, name) => seen(name));
    watcher.on('error', () => undefined);
    return watcher;
  } catch {
    return null; // The folder is missing or unreadable: Health says so.
  }
}

const ALL_SCREENS: readonly ScreenId[] = ['home', 'outreach', 'chats', 'tasks', 'health'];

/** Every folder HQ watches, with the screens a change there touches. */
interface WatchTarget {
  dir: string;
  screens: readonly ScreenId[];
  recursive: boolean;
  /** Only changes to files whose name passes this count. */
  only?: (name: string | null) => boolean;
}

function watchTargets(): WatchTarget[] {
  const targets: WatchTarget[] = [
    { dir: PATHS.stage02, screens: ['home', 'outreach', 'health'], recursive: false },
    { dir: PATHS.queueDir, screens: ['outreach'], recursive: false },
    { dir: PATHS.briefsDir, screens: ['home', 'outreach'], recursive: false },
    { dir: PATHS.tasksDir, screens: ['tasks'], recursive: true },
    { dir: PATHS.liveSessionsDir, screens: ['home', 'chats'], recursive: false },
    // HQ's own folder holds the database too: only the calendar file the Mac app writes counts.
    // The name test also takes the temporary name a safe write uses on its way to calendar.json.
    { dir: DATA_DIR, screens: ['home', 'outreach', 'health'], recursive: false, only: (name) => name === null || name.includes('calendar') },
  ];
  // The Claude app's own folders: its timetable and chat records live two levels down.
  try {
    for (const org of fs.readdirSync(PATHS.appSessionsDir, { withFileTypes: true })) {
      if (!org.isDirectory()) continue;
      const orgDir = path.join(PATHS.appSessionsDir, org.name);
      for (const account of fs.readdirSync(orgDir, { withFileTypes: true })) {
        if (account.isDirectory()) {
          targets.push({ dir: path.join(orgDir, account.name), screens: ['home', 'chats', 'tasks'], recursive: false });
        }
      }
    }
  } catch {
    // Health names the missing folder.
  }
  return targets;
}

/** Watches the folders HQ reads and checks the engine every 15 seconds. Returns a stop function. */
export function startWatching(hub: Hub, settleMs = TRACKER_SETTLE_MS): () => void {
  const watchers = new Map<string, fs.FSWatcher>();
  let stopped = false;

  // A click on "Send the form" or "Prepare the entry" is taken back when its row in the tracker changes, but only once the
  // tracker has been left alone for a moment (see gather). No window may ask for anything just then,
  // so HQ looks by itself. Open windows follow, because taking it back writes the control file.
  let settle: NodeJS.Timeout | null = null;
  const lookAgain = (): void => {
    if (settle) clearTimeout(settle);
    settle = setTimeout(() => {
      settle = null;
      try {
        gather();
      } catch {
        // The next request looks again.
      }
    }, settleMs + 250);
    settle.unref();
  };

  // A folder that is missing, or that macOS has not allowed yet, is tried again later.
  const attach = (): void => {
    if (stopped || !macAnswered()) return;
    let added = false;
    for (const target of watchTargets()) {
      if (watchers.has(target.dir)) continue;
      const watcher = watch(target.dir, target.recursive, (name) => {
        if (!target.only || target.only(name)) hub.changed(target.screens);
        if (target.dir === PATHS.stage02 && (name === null || name === path.basename(PATHS.tracker))) lookAgain();
      });
      if (!watcher) continue;
      watcher.on('close', () => watchers.delete(target.dir));
      watcher.on('error', () => {
        watcher.close();
        watchers.delete(target.dir);
      });
      watchers.set(target.dir, watcher);
      added = true;
    }
    if (added) hub.changed(ALL_SCREENS);
  };
  // A pause that ran out while HQ was not running, or while the Mac slept, ends now.
  const resumeWhenDue = (): void => {
    if (stopped || !macAnswered()) return;
    try {
      if (endPause()) hub.changed(ALL_SCREENS);
    } catch (error) {
      console.error('[hq] the pause could not be ended:', error instanceof Error ? error.name : 'unknown error');
    }
  };
  void whenMacAnswers().then(() => {
    resumeWhenDue();
    attach();
    hub.changed(ALL_SCREENS);
  });
  const attachTimer = setInterval(attach, 30_000);
  attachTimer.unref();

  let lastEngine = '';
  const engineTimer = setInterval(() => {
    if (hub.size === 0 || !macAnswered()) return;
    try {
      const engine = engineSummary(gather());
      const key = [engine.state, engine.chrome.running, engine.chrome.connected, engine.mac.onPower, engine.autopilot.missedRuns].join('|');
      if (lastEngine !== '' && key !== lastEngine) hub.changed(['home', 'health', 'outreach']);
      lastEngine = key;
    } catch {
      // The next tick tries again.
    }
  }, 15_000);
  engineTimer.unref();

  // Time passes even when no file changes: a call ends, a run becomes due.
  const minuteTimer = setInterval(() => {
    resumeWhenDue();
    if (hub.size > 0) hub.changed(['home', 'outreach', 'tasks']);
  }, 60_000);
  minuteTimer.unref();

  return () => {
    stopped = true;
    clearInterval(attachTimer);
    clearInterval(engineTimer);
    clearInterval(minuteTimer);
    if (settle) clearTimeout(settle);
    for (const watcher of [...watchers.values()]) watcher.close();
  };
}
