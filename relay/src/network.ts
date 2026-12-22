// Tells "this Mac is offline" from "the service does not answer". Only a name lookup is made: no connection, no cost.
import { lookup } from 'node:dns/promises';

export const seams = { lookup: (host: string): Promise<unknown> => lookup(host) };

/** Tests shorten these. */
export const limits = { answerMs: 5_000, giveUpMs: 60_000, waitMs: 5 * 60_000 };

const pending = new Map<string, { at: number; found: Promise<boolean> }>();

/** True when the host's name can be found within 5 seconds. */
export async function online(host: string): Promise<boolean> {
  // A lookup on a dead network can hang for half a minute: a second one is not started beside it. One that has
  // not ended after a minute is given up, so that a lookup that never answers cannot hide a working network.
  let look = pending.get(host);
  if (!look || Date.now() - look.at > limits.giveUpMs) {
    const mine = {
      at: Date.now(),
      found: seams
        .lookup(host)
        .then(() => true, () => false)
        .finally(() => {
          if (pending.get(host) === mine) pending.delete(host);
        }),
    };
    look = mine;
    pending.set(host, mine);
  }
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), limits.answerMs);
  });
  try {
    return await Promise.race([look.found, late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Waits while the host cannot be found and returns as soon as it can. After five minutes it returns all the same,
 * so that the real connection is tried now and then whatever the lookups say. True when there was an outage.
 */
export async function untilOnline(host: string, opts: { everyMs?: number; log?: (line: string) => void; beat?: () => void } = {}): Promise<boolean> {
  if (await online(host)) return false;
  const until = Date.now() + limits.waitMs;
  opts.log?.('this Mac is offline: waiting for the internet');
  do {
    opts.beat?.();
    await new Promise((r) => setTimeout(r, opts.everyMs ?? 10_000));
    if (await online(host)) {
      opts.log?.('back online');
      return true;
    }
  } while (Date.now() < until);
  return true;
}

/**
 * The pause before the next try after a fault. A service that cannot be reached is tried every minute; after any
 * other fault the pause doubles up to the given longest one.
 */
export function pauses(unreachable: string, longestMs: number): { now(code: string, wait: number): number; next(code: string, wait: number): number } {
  const now = (code: string, wait: number) => (code === unreachable ? Math.min(wait, 60_000) : wait);
  return { now, next: (code, wait) => Math.min(wait * 2, code === unreachable ? 60_000 : longestMs) };
}
