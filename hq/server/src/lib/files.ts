/**
 * File reading for the readers. Every read goes through here so that:
 * - nothing under a NEVER_READ folder is opened, whatever asks;
 * - a missing or oversized file becomes a plain message instead of a crash.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { NEVER_READ } from '../config.ts';
import { fold, realLocation, within } from './where.ts';

export class SourceError extends Error {
  /** A sentence the Health screen can show as it is. */
  plain: string;
  /** The file or folder is not there at all, which on a new Mac is no fault. */
  missing = false;
  constructor(plain: string) {
    super(plain);
    this.plain = plain;
  }
}

/** The private folders, as written and as they really are. Worked out at the first read, not at start. */
let banned: string[] | null = null;
function bannedFolders(): string[] {
  banned ??= [
    ...new Set(
      NEVER_READ.flatMap((folder) => {
        const resolved = path.resolve(folder);
        return [fold(resolved), fold(realLocation(resolved))];
      }),
    ),
  ];
  return banned;
}

/**
 * Refuses anything in a private folder: by its name in any letter case, by a "..", or through a
 * link that points there. Returns the absolute path.
 */
export function guard(file: string): string {
  const resolved = path.resolve(file);
  const candidates = [fold(resolved), fold(realLocation(resolved))];
  for (const folder of bannedFolders()) {
    if (candidates.some((candidate) => within(candidate, folder))) {
      throw new SourceError('HQ does not read this folder.');
    }
  }
  return resolved;
}

/** True when a file really sits inside a folder, links followed on both sides. */
export function reallyInside(file: string, folder: string): boolean {
  return within(realLocation(path.resolve(file)), realLocation(path.resolve(folder)));
}

function explain(error: unknown, file: string): SourceError {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  const name = path.basename(file);
  if (code === 'ENOENT' || code === 'ENOTDIR') {
    const notFound = new SourceError(`${name} was not found.`);
    notFound.missing = code === 'ENOENT';
    return notFound;
  }
  if (code === 'EACCES' || code === 'EPERM') {
    return new SourceError(`macOS did not let HQ read ${name}. Allow HQ in System Settings, Privacy & Security, Files & Folders.`);
  }
  if (error instanceof SourceError) return error;
  return new SourceError(`${name} could not be read (${code ?? 'unknown error'}).`);
}

const MAX_TEXT_BYTES = 12 * 1024 * 1024;

/**
 * A second name for the same file (a hard link) cannot be told from the file itself, so a file
 * from a private folder could be given a name in a folder HQ reads. Such files are not read.
 */
export function singleName(stat: fs.Stats, file: string): void {
  if (stat.nlink > 1) {
    throw new SourceError(`${path.basename(file)} also exists under a second name on this Mac, so HQ does not read it.`);
  }
}

/** Every read ends here: the guard, then the checks on the opened file itself, then its bytes. */
function readChecked(file: string, maxBytes: number): Buffer {
  const resolved = guard(file);
  let fd: number | null = null;
  try {
    // Non-blocking: a pipe left in place of a file must not freeze the server.
    fd = fs.openSync(resolved, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
    const stat = fs.fstatSync(fd);
    if (!stat.isFile()) throw new SourceError(`${path.basename(file)} is not a file.`);
    singleName(stat, file);
    if (stat.size > maxBytes) {
      throw new SourceError(`${path.basename(file)} is larger than HQ reads (${Math.round(stat.size / 1e6)} MB).`);
    }
    return fs.readFileSync(fd);
  } catch (error) {
    throw explain(error, file);
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // Already closed.
      }
    }
  }
}

export function readText(file: string, maxBytes = MAX_TEXT_BYTES): string {
  return readChecked(file, maxBytes).toString('utf8');
}

/** A file's bytes, with the same guard and size limit as text. */
export function readBytes(file: string, maxBytes = MAX_TEXT_BYTES): Buffer {
  return readChecked(file, maxBytes);
}

export function readJson(file: string, maxBytes = MAX_TEXT_BYTES): unknown {
  const text = readText(file, maxBytes);
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new SourceError(`${path.basename(file)} is not valid JSON.`);
  }
}

/**
 * True when macOS does not let HQ look at a file: its folder is closed to HQ, or the privacy switch for
 * Desktop or Documents is off, as after an update of HQ until the founder presses Allow. That switch
 * answers EPERM. A file that is gone, or that is itself closed to this account (EACCES), is not blocked.
 */
export function blocked(file: string): boolean {
  const code = (error: unknown): string | undefined => (error as NodeJS.ErrnoException).code;
  try {
    fs.lstatSync(file);
  } catch (error) {
    return code(error) === 'EPERM' || code(error) === 'EACCES';
  }
  try {
    fs.closeSync(fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK));
    return false;
  } catch (error) {
    return code(error) === 'EPERM';
  }
}

export function exists(file: string): boolean {
  try {
    fs.statSync(guard(file));
    return true;
  } catch {
    return false;
  }
}

/**
 * True only when there is nothing under this name. A file or folder that is there and cannot be
 * looked at is not missing: its reader says what is wrong with it.
 */
export function missing(file: string): boolean {
  try {
    fs.statSync(guard(file));
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT';
  }
}

export interface Listed {
  name: string;
  path: string;
  isDir: boolean;
}

export function listDir(dir: string): Listed[] {
  const resolved = guard(dir);
  try {
    return fs
      .readdirSync(resolved, { withFileTypes: true })
      .map((entry) => ({ name: entry.name, path: path.join(resolved, entry.name), isDir: entry.isDirectory() }));
  } catch (error) {
    throw explain(error, dir);
  }
}

/** Size and change time of each file, as one string. It changes when any of them changes. */
export function signature(files: readonly string[]): string {
  const parts: string[] = [];
  for (const file of files) {
    try {
      const stat = fs.statSync(guard(file));
      parts.push(`${stat.size}:${stat.mtimeMs}`);
    } catch {
      parts.push('-');
    }
  }
  return parts.join('|');
}

export function mtime(file: string): Date | null {
  try {
    return fs.statSync(guard(file)).mtime;
  } catch {
    return null;
  }
}

/** A short stable id for a piece of text. */
export function shortId(...parts: string[]): string {
  return createHash('sha1').update(parts.join('\u0000')).digest('hex').slice(0, 12);
}

/** A value kept until the files behind it change. */
export class Cache<T> {
  private key = '';
  private value: T | undefined;
  private failure: SourceError | undefined;

  get(sig: string, load: () => T): T {
    if (sig === this.key) {
      if (this.failure) throw this.failure;
      if (this.value !== undefined) return this.value;
    }
    this.key = sig;
    this.value = undefined;
    this.failure = undefined;
    try {
      this.value = load();
      return this.value;
    } catch (error) {
      this.failure = error instanceof SourceError ? error : new SourceError('This source could not be read.');
      throw this.failure;
    }
  }
}
