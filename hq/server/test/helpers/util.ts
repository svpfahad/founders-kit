import assert from 'node:assert/strict';

/** Narrows `T | undefined` after an index or a find, so a test fails with a clear message. */
export function must<T>(value: T | null | undefined, what = 'value'): T {
  assert.ok(value !== undefined && value !== null, `expected ${what} to exist`);
  return value;
}

/** Runs `fn` with the process time zone set to `zone`, then puts the old one back. */
export function withZone<T>(zone: string, fn: () => T): T {
  const before = process.env.TZ;
  process.env.TZ = zone;
  try {
    return fn();
  } finally {
    if (before === undefined) delete process.env.TZ;
    else process.env.TZ = before;
  }
}

/** A Date at a given local time (month is 1 to 12). */
export function local(y: number, m: number, d: number, h = 0, mi = 0): Date {
  return new Date(y, m - 1, d, h, mi, 0, 0);
}
