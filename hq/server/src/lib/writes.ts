/**
 * The only way HQ writes outside its own data folder. A write is refused
 * unless the file is on this short list:
 *   1. dashboard-control.md in the outreach folder (HQ's notes to the autopilot)
 *   2. SKILL.md, and HQ's backups of it, inside one scheduled task's folder
 * The only thing HQ ever removes there is one of its own dated backups.
 */
import fs from 'node:fs';
import path from 'node:path';
import { PATHS } from '../config.ts';
import { SourceError, guard, singleName } from './files.ts';

const TASK_FILE = /^(SKILL\.md|SKILL\.md\.before-hq|SKILL\.md\.hq-backup-\d{8}-\d{6})$/;
const TASK_FOLDER = /^(?!\.+$)[A-Za-z0-9._-]{1,80}$/;
const DATED_BACKUP = /^SKILL\.md\.hq-backup-\d{8}-\d{6}$/;

/** True when a task's folder is a real folder directly inside the tasks folder, not a link to somewhere else. */
function realTaskFolder(folder: string): boolean {
  try {
    const real = fs.realpathSync.native(folder);
    const expected = path.join(fs.realpathSync.native(PATHS.tasksDir), path.basename(folder));
    return real.normalize('NFC').toLowerCase() === expected.normalize('NFC').toLowerCase();
  } catch {
    return false;
  }
}

/** HQ_READ_ONLY=1 makes this copy of HQ view-only. Used when trying HQ out against real files. */
const VIEW_ONLY = process.env.HQ_READ_ONLY === '1';

/** For changes that are not to a file. */
export function mustNotBeViewOnly(): void {
  if (VIEW_ONLY) throw new SourceError('This copy of HQ is view-only, so nothing was changed.');
}

export function mayWrite(file: string): boolean {
  if (VIEW_ONLY) return false;
  const resolved = path.resolve(file);
  if (resolved === PATHS.controlFile) return true;
  const folder = path.dirname(resolved);
  if (path.dirname(folder) !== PATHS.tasksDir) return false;
  const folderName = path.basename(folder);
  return TASK_FOLDER.test(folderName) && TASK_FILE.test(path.basename(resolved)) && realTaskFolder(folder);
}

/** Writes the whole file in one step (a temporary file, then a rename), so a reader never sees half of it. */
export function writeAllowed(file: string, text: string): void {
  const resolved = path.resolve(file);
  if (VIEW_ONLY) throw new SourceError('This copy of HQ is view-only, so nothing was changed.');
  if (!mayWrite(resolved)) throw new SourceError('HQ is not allowed to write that file.');
  // A link in place of the file could point somewhere else: refuse it.
  let mode = 0o600;
  try {
    const before = fs.lstatSync(resolved);
    if (before.isSymbolicLink()) throw new SourceError('HQ does not write through links.');
    // The file keeps who may read and change it, and this account always may.
    mode = (before.mode & 0o777) | 0o600;
  } catch (error) {
    if (error instanceof SourceError) throw error;
    // The file does not exist yet: fine.
  }
  const temp = `${resolved}.hq-tmp-${process.pid}`;
  try {
    fs.writeFileSync(temp, text, { encoding: 'utf8', mode, flag: 'wx' });
    fs.chmodSync(temp, mode);
    fs.renameSync(temp, resolved);
  } catch (error) {
    try {
      fs.unlinkSync(temp);
    } catch {
      // Nothing to clean up.
    }
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'EACCES' || code === 'EPERM') {
      throw new SourceError(`macOS did not let HQ write ${path.basename(resolved)}. Allow HQ in System Settings, Privacy & Security, Files & Folders.`);
    }
    if (code === 'ENOENT') throw new SourceError(`The folder for ${path.basename(resolved)} was not found.`);
    throw new SourceError(`${path.basename(resolved)} could not be saved (${code ?? 'unknown error'}).`);
  }
}

/** Copies a file next to itself under a new name on the list. Does nothing when the copy already exists. */
export function copyAllowed(from: string, to: string): boolean {
  if (VIEW_ONLY) throw new SourceError('This copy of HQ is view-only, so nothing was changed.');
  if (!mayWrite(to)) throw new SourceError('HQ is not allowed to write that file.');
  if (fs.existsSync(to)) return false;
  // The source goes through the same guard as every read, and a link is not copied through.
  const source = guard(from);
  const stat = fs.lstatSync(source);
  if (stat.isSymbolicLink()) throw new SourceError('HQ does not copy through links.');
  singleName(stat, source);
  fs.copyFileSync(source, to, fs.constants.COPYFILE_EXCL);
  return true;
}

/** Removes one of HQ's own dated backups of a task's instructions. Nothing else can be removed. */
export function removeBackup(file: string): void {
  const resolved = path.resolve(file);
  if (VIEW_ONLY) throw new SourceError('This copy of HQ is view-only, so nothing was changed.');
  if (!DATED_BACKUP.test(path.basename(resolved)) || !mayWrite(resolved)) {
    throw new SourceError('HQ is not allowed to remove that file.');
  }
  fs.unlinkSync(resolved);
}

const BACKUPS_KEPT = 20;

/** Keeps the newest of HQ's dated backups of a task's instructions. */
export function pruneBackups(file: string): void {
  const folder = path.dirname(file);
  try {
    const backups = fs.readdirSync(folder).filter((name) => DATED_BACKUP.test(name)).sort();
    for (const name of backups.slice(0, Math.max(0, backups.length - BACKUPS_KEPT))) removeBackup(path.join(folder, name));
  } catch {
    // Old backups staying around is harmless.
  }
}
