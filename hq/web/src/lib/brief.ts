/**
 * What HQ and a brief's web page say to each other. The page sits in a locked frame (see
 * briefPagePolicy in server/src/app.ts), so messages are all it has, and HQ takes only two kinds:
 * the place in the script, and the two keys that HQ itself listens for.
 */

export interface Place {
  /** The step that is being read, or -1 before the start. */
  at: number;
  /** When Start was pressed, or 0. */
  since: number;
  /** Only the questions with a star. */
  only: boolean;
}

const KEY = 'hq.brief';
/** How long a brief that was left keeps its place. A wrong Esc in a call costs nothing, and the next call starts fresh. */
const KEEP_MS = 5 * 60_000;

const field = (data: unknown, name: string): unknown =>
  typeof data === 'object' && data !== null ? (data as Record<string, unknown>)[name] : undefined;

/** The place in a message from the page, or null. */
export function placeIn(data: unknown): Place | null {
  const place = field(data, 'place');
  const at = field(place, 'at');
  const since = field(place, 'since');
  if (!Number.isSafeInteger(at) || !Number.isSafeInteger(since)) return null;
  return { at: at as number, since: since as number, only: field(place, 'only') === true };
}

/** The key in a message from the page, or null: Esc goes back, Cmd+K opens the command bar. */
export function keyIn(data: unknown): { key: string; metaKey: boolean } | null {
  const key = field(data, 'key');
  return key === 'Escape' || key === 'k' ? { key, metaKey: key === 'k' } : null;
}

/** Kept in the tab, not in memory: HQ loads its window again when its server restarts. */
export function keepPlace(id: string, place: Place, now: number): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ id, place, now }));
  } catch {
    // Without storage the script starts at its top.
  }
}

/** The end of the frame's address. "#hq" tells the page where it is, and carries the place that was left. */
export function briefHash(id: string, now: number): string {
  let left: unknown = null;
  try {
    left = JSON.parse(sessionStorage.getItem(KEY) ?? 'null');
  } catch {
    // The same.
  }
  const place = placeIn(left);
  const age = now - Number(field(left, 'now'));
  if (!place || field(left, 'id') !== id || !(age >= 0 && age < KEEP_MS)) return '#hq';
  return `#hq=${encodeURIComponent(JSON.stringify(place))}`;
}
