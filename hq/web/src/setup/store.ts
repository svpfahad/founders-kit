/** The setup data every screen shares, and which setup screen is open on top of the normal ones. */
import { useCallback, useEffect, useSyncExternalStore } from 'react';
import type { SetupData } from '../../../shared/setup.ts';
import { errorMessage, subscribeEvents } from '../api.ts';
import { refresh } from '../lib/store.ts';
import { attempt } from '../lib/toast.ts';
import { setupApi, type SetupApi } from './api.ts';

interface Slot {
  data: SetupData | null;
  error: string | null;
}

let slot: Slot = { data: null, error: null };
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};
function set(next: Slot): void {
  slot = next;
  listeners.forEach((fn) => fn());
}

let running: Promise<void> | null = null;
let again = false;

export function loadSetup(): Promise<void> {
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    do {
      again = false;
      try {
        const data = await (await setupApi()).get();
        // The same answer again draws nothing: the poll must not disturb what is on screen.
        if (slot.error !== null || JSON.stringify(data) !== JSON.stringify(slot.data)) set({ data, error: null });
      } catch (e) {
        set({ data: slot.data, error: errorMessage(e) });
      }
    } while (again);
    running = null;
  })();
  return running;
}

let wired = false;
export function useSetup(): Slot & { reload: () => void } {
  const now = useSyncExternalStore(subscribe, () => slot);
  useEffect(() => {
    if (!wired) {
      wired = true;
      subscribeEvents((e) => {
        if (e.type === 'changed' || e.type === 'hello') void loadSetup();
      });
    }
    if (!slot.data) void loadSetup();
  }, []);
  const reload = useCallback(() => void loadSetup(), []);
  return { ...now, reload };
}

/**
 * Looks again every few seconds while the checklist is on screen: Claude and Chrome are opened
 * outside HQ, and no event tells of that. Also at once when the person comes back to HQ.
 */
export function useGentlePoll(on: boolean, everyMs = 5000): void {
  useEffect(() => {
    if (!on) return;
    const look = () => {
      if (!document.hidden) void loadSetup();
    };
    const id = window.setInterval(look, everyMs);
    window.addEventListener('focus', look);
    document.addEventListener('visibilitychange', look);
    return () => {
      window.clearInterval(id);
      window.removeEventListener('focus', look);
      document.removeEventListener('visibilitychange', look);
    };
  }, [on, everyMs]);
}

/** Runs one setup request, says what went wrong if it did, and reads the state again. */
export async function doSetup(what: string, run: (api: SetupApi) => Promise<unknown>): Promise<boolean> {
  const ok = await attempt(what, async () => {
    await run(await setupApi());
    return true;
  });
  await loadSetup();
  if (ok) refresh('home', 'outreach', 'tasks', 'health', 'badge');
  return ok === true;
}

/* ------------------------------------------------------------------ */
/* Which setup screen is open                                          */
/* ------------------------------------------------------------------ */

/** edit: the five screens over the present settings. checklist: the first steps, shown again on Home. */
export type SetupView = 'edit' | 'checklist' | null;
const VIEW_KEY = 'hq-setup-view';
const PLACE = { edit: '#/health', checklist: '#/home' } as const;

function savedView(): SetupView {
  try {
    const v = window.sessionStorage.getItem(VIEW_KEY);
    return v === 'edit' || v === 'checklist' ? v : null;
  } catch {
    return null;
  }
}
let view: SetupView = typeof window === 'undefined' ? null : savedView();

export function openSetup(next: SetupView): void {
  view = next;
  try {
    if (next) window.sessionStorage.setItem(VIEW_KEY, next);
    else window.sessionStorage.removeItem(VIEW_KEY);
  } catch {
    /* it is open in this window all the same */
  }
  if (next && window.location.hash !== PLACE[next]) window.location.hash = PLACE[next];
  listeners.forEach((fn) => fn());
}

/** After saving: the page is loaded again, and then it opens on the normal screens. */
export function forgetView(): void {
  try {
    window.sessionStorage.removeItem(VIEW_KEY);
  } catch {
    /* nothing was kept */
  }
}

if (typeof window !== 'undefined') {
  // Something else was opened, from the menu bar for example. The draft stays for "Edit setup".
  window.addEventListener('hashchange', () => {
    if (view && window.location.hash !== PLACE[view]) openSetup(null);
  });
}

export function useSetupView(): SetupView {
  return useSyncExternalStore(subscribe, () => view);
}
