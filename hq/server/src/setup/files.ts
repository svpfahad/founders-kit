/**
 * The only files the setup writes itself: the settings file, its temporary and dated copies, and
 * HQ's control file in the outreach folder the settings name. (Everything else is made by
 * render.mjs.) Each write is a temporary file and a rename, and never goes through a link.
 */
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { riyadhFileStamp } from '../lib/time.ts';

/** A settings file is a few kilobytes. Anything much larger is not one. */
export const SETTINGS_MAX_BYTES = 256 * 1024;
const BACKUPS_KEPT = 10;

export type Settings =
  | { kind: 'missing' }
  /** There is a file, and it is not a JSON object HQ can read. */
  | { kind: 'broken' }
  | { kind: 'read'; data: Record<string, unknown>; modified: Date };

export function readSettings(file: string): Settings {
  let fd: number | null = null;
  try {
    // Non-blocking: a pipe left in place of the file must not freeze the server.
    fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.size > SETTINGS_MAX_BYTES) return { kind: 'broken' };
    const data = JSON.parse(fs.readFileSync(fd, 'utf8')) as unknown;
    if (typeof data !== 'object' || data === null || Array.isArray(data)) return { kind: 'broken' };
    return { kind: 'read', data: data as Record<string, unknown>, modified: stat.mtime };
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? { kind: 'missing' } : { kind: 'broken' };
  } finally {
    if (fd !== null) fs.closeSync(fd);
  }
}

/** Changes whenever the settings file does. */
export function fileSignature(file: string): string {
  try {
    const stat = fs.statSync(file);
    return `${stat.size}:${stat.mtimeMs}:${stat.ino}`;
  } catch {
    return '-';
  }
}

export function lstatOrNull(file: string): fs.Stats | null {
  try {
    return fs.lstatSync(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

export class LinkInTheWay extends Error {
  readonly what: 'folder' | 'file';
  constructor(what: 'folder' | 'file') {
    super(`a link in place of the settings ${what}`);
    this.what = what;
  }
}

/** Makes the settings folder, private to this user. Throws LinkInTheWay when it or the file is a link. */
export function prepareSettingsFolder(file: string): void {
  const folder = path.dirname(file);
  if (lstatOrNull(folder) === null) fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  const stat = fs.lstatSync(folder);
  if (!stat.isDirectory()) throw new LinkInTheWay('folder');
  fs.chmodSync(folder, 0o700);
  const there = lstatOrNull(file);
  if (there !== null && !there.isFile()) throw new LinkInTheWay('file');
}

/** A new file beside the settings, readable by this user only. Returns its path. */
export function writeTemporary(file: string, content: string | Buffer): string {
  const temp = `${file}.tmp-${process.pid}-${randomBytes(6).toString('hex')}`;
  fs.writeFileSync(temp, content, { flag: 'wx', mode: 0o600 });
  fs.chmodSync(temp, 0o600);
  return temp;
}

export function removeQuietly(file: string): void {
  try {
    fs.unlinkSync(file);
  } catch {
    // Already gone.
  }
}

/** Writes a whole file in one step. A link in its place is refused. */
export function writeWhole(file: string, content: string | Buffer, mode: number): void {
  const there = lstatOrNull(file);
  if (there !== null && !there.isFile()) throw new LinkInTheWay('file');
  const temp = `${file}.tmp-${process.pid}-${randomBytes(6).toString('hex')}`;
  try {
    fs.writeFileSync(temp, content, { flag: 'wx', mode });
    fs.chmodSync(temp, mode);
    fs.renameSync(temp, file);
  } finally {
    removeQuietly(temp);
  }
}

/** Keeps the bytes that were there as "<name>.before-<date>-<time>-<ms>". Returns the new file's path. */
export function keepBefore(file: string, content: Buffer, now: Date): string {
  const stamp = `${riyadhFileStamp(now)}-${String(now.getMilliseconds()).padStart(3, '0')}`;
  for (let i = 0; ; i += 1) {
    const copy = `${file}.before-${stamp}${i === 0 ? '' : `-${i}`}`;
    try {
      fs.writeFileSync(copy, content, { flag: 'wx', mode: 0o600 });
      fs.chmodSync(copy, 0o600);
      return copy;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST' || i > 20) throw error;
    }
  }
}

/** Removes all but the newest ten dated copies. */
export function pruneBefore(file: string): void {
  const folder = path.dirname(file);
  const prefix = `${path.basename(file)}.before-`;
  try {
    const copies = fs
      .readdirSync(folder)
      .filter((name) => name.startsWith(prefix) && /^\d{8}-\d{6}-\d{3}(-\d+)?$/.test(name.slice(prefix.length)))
      .sort();
    for (const name of copies.slice(0, Math.max(0, copies.length - BACKUPS_KEPT))) removeQuietly(path.join(folder, name));
  } catch {
    // Old copies staying around is harmless.
  }
}

/**
 * Asks macOS for a folder off the main thread, before anything reads or writes it: while its
 * "may HQ use your Desktop folder" question is on screen, a read on the main thread would freeze
 * the server. Looks at the deepest part of the path that exists.
 */
export async function reachFolder(folder: string, timeoutMs: number): Promise<'ok' | 'waiting' | 'denied'> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<'waiting'>((resolve) => {
    timer = setTimeout(() => resolve('waiting'), timeoutMs);
  });
  const look = async (): Promise<'ok' | 'denied'> => {
    for (let at = folder; ; at = path.dirname(at)) {
      try {
        await fs.promises.readdir(at);
        return 'ok';
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code === 'EACCES' || code === 'EPERM') return 'denied';
        if (path.dirname(at) === at) return 'ok';
      }
    }
  };
  try {
    return await Promise.race([look(), late]);
  } finally {
    clearTimeout(timer);
  }
}
