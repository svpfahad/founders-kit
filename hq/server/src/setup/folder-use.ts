/** Whether an outreach folder holds anything that must not be left behind: people, calls, or who not to write to. */
import fs from 'node:fs';
import path from 'node:path';
import { parseCsv } from '../lib/csv.ts';
import { readText } from '../lib/files.ts';

/** The lists, each with a column its header must have. */
const LISTS = [
  ['prospects.csv', 'person'],
  ['bookings.csv', 'person'],
  ['outreach-log.csv', 'person'],
  [path.join('queue', 'sent-log.csv'), 'email'],
] as const;

const MAX_BYTES = 8 * 1024 * 1024;

/** The text, null when there is no such file, and undefined when it is there and cannot be read. */
function read(file: string): string | null | undefined {
  try {
    fs.lstatSync(file);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return code === 'ENOENT' || code === 'ENOTDIR' ? null : undefined;
  }
  try {
    return readText(file, MAX_BYTES);
  } catch {
    return undefined;
  }
}

/** What cannot be read or understood counts as in use. */
export function folderInUse(folder: string): boolean {
  for (const [name, column] of LISTS) {
    const text = read(path.join(folder, name));
    if (text === undefined) return true;
    if (text === null || text.trim() === '') continue;
    const { header, rows } = parseCsv(text);
    if (!header.includes(column) || rows.some((row) => Object.values(row).some(Boolean))) return true;
  }
  const state = read(path.join(folder, 'autopilot-state.md'));
  return state === undefined || (state !== null && /DO NOT CONTACT/i.test(state));
}
