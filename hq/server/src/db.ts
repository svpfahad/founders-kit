/**
 * HQ's own small database (SQLite, one file in HQ's data folder):
 * preferences, the needs the founder has ticked off, and a log of every control action.
 */
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import type { AppearanceChoice, Settings, ShortcutChoice } from '../../shared/types.ts';
import { DATA_DIR, PATHS } from './config.ts';
import { riyadhStampOf, toIso } from './lib/time.ts';

let handle: DatabaseSync | null = null;

/** The open database, for HQ's own chats, which keep their tables in it. */
export function database(): DatabaseSync {
  return db();
}

/** True for SQLite's two words for a damaged file: "malformed" and "not a database". */
export function isDamaged(error: unknown): boolean {
  const code = (error as { errcode?: unknown } | null)?.errcode;
  return typeof code === 'number' && ((code & 0xff) === 11 || (code & 0xff) === 26);
}

/** Set when HQ had to start with a new database, until control.ts or the setup has recorded it as paused. */
export const NEW_DATABASE_KEY = 'database.new';

function db(): DatabaseSync {
  if (handle) return handle;
  fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  try {
    handle = open();
  } catch (error) {
    if (!isDamaged(error)) throw error;
    // Without its database HQ shows no screen and takes no Pause. A new one knows nothing, and that means paused.
    setAside();
    handle = open();
    setValue(NEW_DATABASE_KEY, true);
    console.error('[hq] The database was damaged. HQ kept it under another name and started with a new one.');
  }
  return handle;
}

/** Keeps the damaged database, with the two files SQLite has beside it, as "hq.sqlite.damaged-<date>-<time>". */
function setAside(): void {
  if (!fs.existsSync(PATHS.database)) return;
  const stamp = riyadhStampOf(new Date()).replace(/[-:]/g, '').replace(' ', '-');
  let kept = `${PATHS.database}.damaged-${stamp}`;
  for (let i = 2; fs.existsSync(kept); i += 1) kept = `${PATHS.database}.damaged-${stamp}-${i}`;
  fs.renameSync(PATHS.database, kept);
  for (const end of ['-wal', '-shm']) {
    if (fs.existsSync(PATHS.database + end)) fs.renameSync(PATHS.database + end, kept + end);
  }
}

function open(): DatabaseSync {
  const opened = new DatabaseSync(PATHS.database);
  try {
    prepare(opened);
  } catch (error) {
    // Before it is closed: SQLite removes the two files beside it when it closes them.
    if (isDamaged(error)) setAside();
    opened.close();
    throw error;
  }
  return opened;
}

function prepare(opened: DatabaseSync): void {
  const check = opened.prepare('PRAGMA quick_check(1)').get() as { quick_check?: unknown } | undefined;
  if (check?.quick_check !== 'ok') throw Object.assign(new Error('the database is damaged'), { errcode: 11 });
  opened.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS dismissed (id TEXT PRIMARY KEY, at TEXT NOT NULL, title TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS audit (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      at TEXT NOT NULL,
      action TEXT NOT NULL,
      detail TEXT NOT NULL
    );
  `);
  // Older databases lack this column: which wording of a need the founder answered or ticked off.
  const columns = opened.prepare('PRAGMA table_info(dismissed)').all() as Array<{ name: string }>;
  if (!columns.some((column) => column.name === 'version')) {
    opened.exec("ALTER TABLE dismissed ADD COLUMN version TEXT NOT NULL DEFAULT ''");
  }
  try {
    fs.chmodSync(PATHS.database, 0o600);
  } catch {
    // The file stays inside a private folder either way.
  }
}

export function closeDb(): void {
  const open = handle;
  handle = null;
  open?.close();
}

export function getValue<T>(key: string, fallback: T): T {
  const row = db().prepare('SELECT value FROM kv WHERE key = ?').get(key) as { value: string } | undefined;
  if (!row) return fallback;
  try {
    return JSON.parse(row.value) as T;
  } catch {
    return fallback;
  }
}

export function setValue(key: string, value: unknown): void {
  db()
    .prepare('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(key, JSON.stringify(value));
}

/** Several values in one step: all of them are saved, or none. */
export function setValues(values: Record<string, unknown>): void {
  const rows = Object.entries(values);
  db()
    .prepare(`INSERT INTO kv (key, value) VALUES ${rows.map(() => '(?, ?)').join(', ')} ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
    .run(...rows.flatMap(([key, value]) => [key, JSON.stringify(value)]));
}

/** Writes one line to the log of control actions. Never holds message text or secrets. */
export function audit(action: string, detail = ''): void {
  db().prepare('INSERT INTO audit (at, action, detail) VALUES (?, ?, ?)').run(toIso(new Date()), action, detail.slice(0, 500));
}

export function recentAudit(limit = 50): Array<{ at: string; action: string; detail: string }> {
  return db().prepare('SELECT at, action, detail FROM audit ORDER BY id DESC LIMIT ?').all(limit) as Array<{
    at: string;
    action: string;
    detail: string;
  }>;
}

export function dismissedIds(): Set<string> {
  const rows = db().prepare('SELECT id FROM dismissed').all() as Array<{ id: string }>;
  return new Set(rows.map((row) => row.id));
}

export interface Dismissal {
  at: Date;
  /** The need's `version` when the founder answered or ticked it off, or "" when it had none. */
  version: string;
}

/** When each item was ticked off or answered, and which wording of it. */
export function dismissedAt(): Map<string, Dismissal> {
  const rows = db().prepare('SELECT id, at, version FROM dismissed').all() as Array<{ id: string; at: string; version: string }>;
  return new Map(rows.map((row) => [row.id, { at: new Date(row.at), version: row.version }]));
}

export function dismiss(id: string, title: string, version = ''): void {
  db()
    .prepare('INSERT OR REPLACE INTO dismissed (id, at, title, version) VALUES (?, ?, ?, ?)')
    .run(id, toIso(new Date()), title.slice(0, 200), version.slice(0, 64));
}

/** Lets a need show again after its answer was taken back: only the entry made for exactly those words. */
export function undismiss(id: string, version: string): void {
  db().prepare('DELETE FROM dismissed WHERE id = ? AND version = ?').run(id, version.slice(0, 64));
}

const SHORTCUTS: readonly ShortcutChoice[] = ['ctrl+alt+space', 'ctrl+alt+h', 'cmd+shift+h', 'none'];

export const DEFAULT_SETTINGS: Settings = {
  bannerNeedsYou: true,
  bannerBeforeCall: true,
  openAtLogin: true,
  shortcut: 'ctrl+alt+space',
  appearance: 'auto',
};

const APPEARANCES: readonly AppearanceChoice[] = ['auto', 'light', 'dark'];

export function getSettings(): Settings {
  return { ...DEFAULT_SETTINGS, ...cleanSettings(getValue<unknown>('settings', {})) };
}

/** Keeps only known settings with values of the right kind. */
export function cleanSettings(input: unknown): Partial<Settings> {
  const out: Partial<Settings> = {};
  if (typeof input !== 'object' || input === null) return out;
  const raw = input as Record<string, unknown>;
  if (typeof raw.bannerNeedsYou === 'boolean') out.bannerNeedsYou = raw.bannerNeedsYou;
  if (typeof raw.bannerBeforeCall === 'boolean') out.bannerBeforeCall = raw.bannerBeforeCall;
  if (typeof raw.openAtLogin === 'boolean') out.openAtLogin = raw.openAtLogin;
  if (typeof raw.shortcut === 'string' && (SHORTCUTS as readonly string[]).includes(raw.shortcut)) {
    out.shortcut = raw.shortcut as ShortcutChoice;
  }
  if (typeof raw.appearance === 'string' && (APPEARANCES as readonly string[]).includes(raw.appearance)) {
    out.appearance = raw.appearance as AppearanceChoice;
  }
  return out;
}

/** When the founder last marked the updates as read, or null when the founder never has. */
export function updatesSeenAt(): Date | null {
  const value = getValue<unknown>('updatesSeenAt', null);
  if (typeof value !== 'string') return null;
  const at = new Date(value);
  return Number.isNaN(at.getTime()) ? null : at;
}

export function markUpdatesSeen(now: Date): void {
  setValue('updatesSeenAt', toIso(now));
}

export function saveSettings(change: Partial<Settings>): Settings {
  const next = { ...getSettings(), ...change };
  setValue('settings', next);
  return next;
}
