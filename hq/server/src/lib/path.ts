/** Small questions about paths and files that the settings and the setup share. Imports nothing of HQ. */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/** The path as the disk knows it (links followed), ignoring capitals as this Mac does. */
export function onDisk(file: string): string {
  let at = path.resolve(file);
  const rest: string[] = [];
  for (;;) {
    try {
      return path.join(fs.realpathSync.native(at), ...rest).normalize('NFC').toLowerCase();
    } catch {
      if (path.dirname(at) === at) return path.resolve(file).normalize('NFC').toLowerCase();
      rest.unshift(path.basename(at));
      at = path.dirname(at);
    }
  }
}

export const sameFolder = (a: string, b: string): boolean => onDisk(a) === onDisk(b);

/** A short name for what a file holds now. "-" when it cannot be read. Never waits on a pipe. */
export function fileDigest(file: string): string {
  let fd: number | null = null;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.size > 4 * 1024 * 1024) return `other:${stat.size}:${stat.mtimeMs}`;
    return createHash('sha256').update(fs.readFileSync(fd)).digest('hex');
  } catch {
    return '-';
  } finally {
    if (fd !== null) fs.closeSync(fd);
  }
}
