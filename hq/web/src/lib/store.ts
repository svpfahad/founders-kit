/**
 * A small cache per screen. Each screen hook loads on mount, loads again when a
 * `changed` event names its screen, takes the fresh data that change requests
 * return, and keeps the last good data while it reloads or after a failed load.
 */
import { useCallback, useEffect, useSyncExternalStore } from 'react';
import type { Badge, ChatsData, HealthData, HomeData, OutreachData, ScreenId, TasksData } from '../../../shared/types.ts';
import { errorMessage, getBadge, getChats, getHealth, getHome, getOutreach, getTasks, subscribeEvents } from '../api.ts';

export interface DataMap {
  home: HomeData;
  outreach: OutreachData;
  chats: ChatsData;
  tasks: TasksData;
  health: HealthData;
  badge: Badge;
}
export type DataKey = keyof DataMap;

export interface Slot<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
}

const loaders: { [K in DataKey]: () => Promise<DataMap[K]> } = {
  home: getHome,
  outreach: getOutreach,
  chats: getChats,
  tasks: getTasks,
  health: getHealth,
  badge: getBadge,
};

type Slots = { [K in DataKey]: Slot<DataMap[K]> };
const slots: Slots = {
  home: { data: null, error: null, loading: false },
  outreach: { data: null, error: null, loading: false },
  chats: { data: null, error: null, loading: false },
  tasks: { data: null, error: null, loading: false },
  health: { data: null, error: null, loading: false },
  badge: { data: null, error: null, loading: false },
};
const listeners: { [K in DataKey]: Set<() => void> } = {
  home: new Set(),
  outreach: new Set(),
  chats: new Set(),
  tasks: new Set(),
  health: new Set(),
  badge: new Set(),
};
const inFlight: Partial<Record<DataKey, Promise<void>>> = {};
let again: Partial<Record<DataKey, boolean>> = {};

function notify(key: DataKey): void {
  listeners[key].forEach((fn) => fn());
}

function update<K extends DataKey>(key: K, patch: Partial<Slot<DataMap[K]>>): void {
  slots[key] = { ...slots[key], ...patch } as Slots[K];
  notify(key);
}

export function load(key: DataKey): Promise<void> {
  const running = inFlight[key];
  if (running) {
    again[key] = true;
    return running;
  }
  update(key, { loading: true });
  const p = (loaders[key]() as Promise<DataMap[typeof key]>)
    .then((data) => update(key, { data, error: null, loading: false }))
    .catch((e: unknown) => update(key, { error: errorMessage(e), loading: false }))
    .finally(() => {
      delete inFlight[key];
      if (again[key]) {
        again = { ...again, [key]: false };
        void load(key);
      }
    });
  inFlight[key] = p;
  return p;
}

/** Puts fresh data that a change request returned. */
export function put<K extends DataKey>(key: K, data: DataMap[K]): void {
  update(key, { data, error: null } as Partial<Slot<DataMap[K]>>);
}

/** Loads these again if anything on screen shows them. */
export function refresh(...keys: DataKey[]): void {
  keys.forEach((k) => {
    if (listeners[k].size > 0 || slots[k].data) void load(k);
  });
}

export function peek<K extends DataKey>(key: K): DataMap[K] | null {
  return slots[key].data as DataMap[K] | null;
}

let eventsWired = false;
function wireEvents(): void {
  if (eventsWired) return;
  eventsWired = true;
  subscribeEvents((e) => {
    if (e.type === 'changed') {
      const keys = e.screens.filter((s): s is ScreenId => s in loaders);
      refresh(...keys, 'badge');
    } else if (e.type === 'hello') {
      refresh('home', 'outreach', 'chats', 'tasks', 'health', 'badge');
    }
  });
}

export function useData<K extends DataKey>(key: K): Slot<DataMap[K]> & { reload: () => void } {
  const subscribe = useCallback(
    (fn: () => void) => {
      listeners[key].add(fn);
      return () => {
        listeners[key].delete(fn);
      };
    },
    [key],
  );
  const slot = useSyncExternalStore(subscribe, () => slots[key] as Slot<DataMap[K]>);
  useEffect(() => {
    wireEvents();
    void load(key);
  }, [key]);
  const reload = useCallback(() => void load(key), [key]);
  return { ...slot, reload };
}

/** The data in the cache, kept current, without loading it. */
export function useStored<K extends DataKey>(key: K): DataMap[K] | null {
  const subscribe = useCallback(
    (fn: () => void) => {
      listeners[key].add(fn);
      return () => {
        listeners[key].delete(fn);
      };
    },
    [key],
  );
  return useSyncExternalStore(subscribe, () => slots[key].data as DataMap[K] | null);
}

/* One small hook per screen. */
export const useHome = () => useData('home');
export const useOutreach = () => useData('outreach');
export const useChats = () => useData('chats');
export const useTasks = () => useData('tasks');
export const useHealth = () => useData('health');
export const useBadge = () => useData('badge');
