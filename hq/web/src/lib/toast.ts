/** One status line at the bottom of the window, read out by screen readers. */
import { useSyncExternalStore } from 'react';
import { errorMessage } from '../api.ts';

interface Toast {
  id: number;
  text: string;
  tone: 'plain' | 'error';
}

let current: Toast | null = null;
let seq = 0;
let timer: number | null = null;
const listeners = new Set<() => void>();

function set(t: Toast | null): void {
  current = t;
  listeners.forEach((fn) => fn());
}

export function toast(text: string, tone: Toast['tone'] = 'plain'): void {
  if (timer != null) window.clearTimeout(timer);
  set({ id: ++seq, text, tone });
  timer = window.setTimeout(() => set(null), tone === 'error' ? 9000 : 4000);
}

export function dismissToast(): void {
  if (timer != null) window.clearTimeout(timer);
  set(null);
}

export function useToast(): Toast | null {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    () => current,
  );
}

/** Runs a change request; shows its error message if it fails. Returns null on failure. */
export async function attempt<T>(what: string, p: () => Promise<T>): Promise<T | null> {
  try {
    return await p();
  } catch (e) {
    toast(`${what} did not work. ${errorMessage(e)}`, 'error');
    return null;
  }
}
