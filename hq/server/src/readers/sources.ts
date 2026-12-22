/**
 * Collects what each source said while a screen is being built, so the Health
 * screen can name the one that failed and the others keep working.
 */
import type { SourceStatus } from '../../../shared/types.ts';
import { KIT } from '../config.ts';
import { SourceError } from '../lib/files.ts';
import { riyadhClock, toIso } from '../lib/time.ts';

export interface SourceMeta {
  id: string;
  label: string;
  readFrom: string;
}

export interface SourceResult<T> {
  value: T;
  /** "12 calls" */
  found: string;
  /** A problem that did not stop the read. */
  warn?: string;
  /** There is nothing to read yet. Shown quietly, and no source that needs a look. */
  nothing?: boolean;
  /** This Mac does not have this source at all, so no screen names it. */
  hidden?: boolean;
}

export const NOTHING_YET = 'Nothing yet.';

/** What is read from the outreach folder. */
const IN_OUTREACH_FOLDER = new Set([
  'feed', 'state', 'briefs', 'bookings', 'tracker', 'outreach-log', 'linkedin-daily', 'send-queue', 'sent-log', 'email-daily', 'whatsapp-log', 'prospects', 'ack',
]);

export class Sources {
  readonly now: Date;
  private readonly statuses = new Map<string, SourceStatus>();

  constructor(now: Date) {
    this.now = now;
  }

  /** Runs one reader. A failure is recorded and `fallback` is returned instead. */
  read<T>(meta: SourceMeta, load: () => SourceResult<T>, fallback: T): T {
    const readAt = toIso(this.now);
    // Without the kit's settings there is no outreach folder: one line on Health says so, not one per file.
    if (KIT.problem && IN_OUTREACH_FOLDER.has(meta.id)) return fallback;
    try {
      const result = load();
      if (result.hidden) return result.value;
      this.statuses.set(meta.id, {
        ...meta,
        state: result.nothing ? 'none' : result.warn ? 'warn' : 'ok',
        found: result.nothing ? '–' : result.found,
        message: result.nothing ? NOTHING_YET : (result.warn ?? `Read at ${riyadhClock(this.now)}`),
        readAt,
      });
      return result.value;
    } catch (error) {
      const message =
        error instanceof SourceError
          ? error.plain
          : `HQ could not make sense of this source (${error instanceof Error ? error.message : 'unknown error'}).`;
      this.statuses.set(meta.id, { ...meta, state: 'error', found: 'Nothing', message, readAt });
      return fallback;
    }
  }

  /** True when the source was read without an error. */
  ok(id: string): boolean {
    const status = this.statuses.get(id);
    return status !== undefined && status.state !== 'error';
  }

  /** Problems first, then in the order they were read. */
  list(): SourceStatus[] {
    const rank = { error: 0, warn: 1, ok: 2, none: 2 } as const;
    return [...this.statuses.values()]
      .map((status, index) => ({ status, index }))
      .sort((a, b) => rank[a.status.state] - rank[b.status.state] || a.index - b.index)
      .map(({ status }) => status);
  }
}

/** "3 rows have the wrong number of columns (first at line 12)." or undefined. */
export function badLinesWarning(badLines: number[]): string | undefined {
  if (badLines.length === 0) return undefined;
  const n = badLines.length;
  return `${n} ${n === 1 ? 'row has' : 'rows have'} the wrong number of columns (first at line ${badLines[0]}).`;
}
