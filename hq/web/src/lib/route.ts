import { useSyncExternalStore } from 'react';
import type { ScreenId } from '../../../shared/types.ts';

export type RouteName = ScreenId | 'brief' | 'menubar';
export interface Route {
  name: RouteName;
  chatId: string | null;
  briefId: string | null;
}

export const TITLES: Record<RouteName, string> = {
  home: 'Home',
  outreach: 'Outreach',
  chats: 'Chats',
  tasks: 'Tasks',
  health: 'Health',
  brief: 'Brief',
  menubar: 'Menu bar',
};
const NAMES = Object.keys(TITLES) as RouteName[];

export function parseHash(hash: string): Route {
  const parts = hash.replace(/^#\/?/, '').split('/');
  const first = (parts[0] ?? '') as RouteName;
  const name: RouteName = NAMES.includes(first) ? first : 'home';
  let id: string | null = null;
  if ((name === 'chats' || name === 'brief') && parts[1]) {
    try {
      id = decodeURIComponent(parts.slice(1).join('/'));
    } catch {
      id = null;
    }
  }
  // Without its name there is no brief to show.
  if (name === 'brief' && id === null) return { name: 'home', chatId: null, briefId: null };
  return { name, chatId: name === 'chats' ? id : null, briefId: name === 'brief' ? id : null };
}

/** The screen a brief was opened from, and how far down it was: Back goes there. */
let origin = { hash: '#/home', top: 0 };

/** Notes the screen that is left when a brief opens. From one brief to the next the first one stays. */
export function leaving(oldHash: string, newHash: string, top: number): void {
  const from = parseHash(oldHash).name;
  if (parseHash(newHash).name === 'brief' && from !== 'brief' && from !== 'menubar') origin = { hash: oldHash || '#/home', top };
}

if (typeof window !== 'undefined') {
  // Before the page draws the new screen, so the old one's place can still be read.
  window.addEventListener('hashchange', (e) => {
    leaving(new URL(e.oldURL).hash, new URL(e.newURL).hash, document.querySelector('.main')?.scrollTop ?? 0);
  });
}

/** The screen behind the open brief. */
export function behindBrief(): RouteName {
  return parseHash(origin.hash).name;
}

let restore: { hash: string; top: number } | null = null;

export function closeBrief(): void {
  restore = origin;
  window.location.hash = origin.hash;
}

/** How far down to put the screen that Back returns to. Read once. */
export function placeToRestore(): number {
  const place = restore && restore.hash === window.location.hash ? restore.top : 0;
  restore = null;
  return place;
}

let cached: { hash: string; route: Route } | null = null;
function snapshot(): Route {
  const h = window.location.hash;
  if (!cached || cached.hash !== h) cached = { hash: h, route: parseHash(h) };
  return cached.route;
}

export function useRoute(): Route {
  return useSyncExternalStore(
    (fn) => {
      window.addEventListener('hashchange', fn);
      return () => window.removeEventListener('hashchange', fn);
    },
    snapshot,
  );
}

export function href(name: RouteName, id?: string): string {
  return id ? `#/${name}/${encodeURIComponent(id)}` : `#/${name}`;
}

export function go(name: RouteName, id?: string): void {
  window.location.hash = href(name, id);
}
