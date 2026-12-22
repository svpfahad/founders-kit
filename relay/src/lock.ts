// Lock files, so two Relay processes never do the same job at once. A lock holds the owner's process id
// and is created with the "fail if it exists" flag, which makes taking it atomic.
import fs from 'node:fs';
import path from 'node:path';

/**
 * A run touches its lock every minute. One this old is left over from a crash or a power cut, although another program
 * may have its process number by now.
 */
export const STALE_MS = 20 * 60_000;

/** Is a process with this id running? */
export function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** True when the lock exists and its owner is still running (and it is not older than staleMs, when given). */
export function isLocked(file: string, staleMs = 0): boolean {
  let pid = 0;
  let age = 0;
  try {
    age = Date.now() - fs.statSync(file).mtimeMs;
    pid = Number(fs.readFileSync(file, 'utf8').trim());
  } catch {
    return false;
  }
  if (staleMs > 0 && age > staleMs) return false;
  // A lock with no id yet was created a moment ago by a process that is about to write it.
  if (!pid) return age < 30_000;
  return alive(pid);
}

/** Takes the lock, or returns false when another live process holds it. */
export function tryLock(file: string, staleMs = 0): boolean {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = fs.openSync(file, 'wx', 0o600);
      fs.writeSync(fd, String(process.pid));
      fs.closeSync(fd);
      return true;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      if (isLocked(file, staleMs)) return false;
      fs.rmSync(file, { force: true }); // left behind by a process that is gone
    }
  }
  return false;
}

/** Does the lock still name this process? Another run may have taken it over while the Mac slept. */
export function ownsLock(file: string): boolean {
  try {
    return Number(fs.readFileSync(file, 'utf8').trim()) === process.pid;
  } catch {
    return false;
  }
}

/** Says that this process still works under its lock, so that nobody takes it for a stale one. */
export function touchLock(file: string): void {
  try {
    if (Number(fs.readFileSync(file, 'utf8').trim()) === process.pid) fs.utimesSync(file, new Date(), new Date());
  } catch {
    // The lock is gone: nothing to refresh.
  }
}

/** Releases the lock if this process holds it. */
export function unlock(file: string): void {
  try {
    if (Number(fs.readFileSync(file, 'utf8').trim()) === process.pid) fs.unlinkSync(file);
  } catch {
    // Already gone.
  }
}
