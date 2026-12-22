/**
 * Chats, read from the Claude app's own records (one small JSON file per chat)
 * and from the list of sessions that are open right now (~/.claude/sessions).
 * Both are read-only for HQ.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { ChatSummary, RunState, RunningItem } from '../../../shared/types.ts';
import { PATHS, tilde } from '../config.ts';
import { listDir, missing, readText, SourceError } from '../lib/files.ts';
import { isoOrNull } from '../lib/time.ts';
import { modelLabel } from './tasks.ts';

export interface AppRecord {
  /** "local_…": the id the Claude app uses. */
  id: string;
  /** The id of the transcript on disk. */
  transcriptId: string;
  title: string;
  cwd: string;
  model: string;
  effort: string;
  mode: string;
  createdAt: number;
  lastActivityAt: number;
  archived: boolean;
  /** Set when a scheduled task started this chat. */
  taskId: string;
}

interface CachedRecord {
  stamp: string;
  record: AppRecord | null;
}

const recordCache = new Map<string, CachedRecord>();
let recordsAt = 0;
let recordsValue: AppRecord[] = [];
let recordsError: SourceError | null = null;

const MAX_RECORD_BYTES = 16 * 1024 * 1024;
/** A live-session file is a few hundred bytes. */
const MAX_LIVE_BYTES = 256 * 1024;
const RECORD_TTL_MS = 5_000;

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function num(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function parseRecord(file: string): AppRecord | null {
  let json: Record<string, unknown>;
  try {
    json = JSON.parse(readText(file, MAX_RECORD_BYTES)) as Record<string, unknown>;
  } catch {
    return null;
  }
  const id = str(json.sessionId);
  if (!/^local_[A-Za-z0-9-]{8,80}$/.test(id)) return null;
  return {
    id,
    transcriptId: str(json.cliSessionId),
    title: str(json.title).replace(/\s+/g, ' ').trim(),
    cwd: str(json.cwd),
    model: str(json.model),
    effort: str(json.effort),
    mode: str(json.permissionMode),
    createdAt: num(json.createdAt),
    lastActivityAt: num(json.lastActivityAt) || num(json.createdAt),
    archived: json.isArchived === true,
    taskId: str(json.scheduledTaskId),
  };
}

/** Every chat record of the Claude app. Files are parsed once and again only when they change. */
export function readAppRecords(): AppRecord[] {
  const nowMs = Date.now();
  if (nowMs - recordsAt < RECORD_TTL_MS) {
    if (recordsError) throw recordsError;
    return recordsValue;
  }
  recordsAt = nowMs;
  recordsError = null;
  try {
    const seen = new Set<string>();
    const out: AppRecord[] = [];
    // No such folder yet: the Claude app has had no chat on this Mac.
    for (const org of missing(PATHS.appSessionsDir) ? [] : listDir(PATHS.appSessionsDir)) {
      if (!org.isDir) continue;
      let accounts: ReturnType<typeof listDir>;
      try {
        accounts = listDir(org.path);
      } catch {
        continue;
      }
      for (const account of accounts) {
        if (!account.isDir) continue;
        let names: string[];
        try {
          names = fs.readdirSync(account.path);
        } catch {
          continue;
        }
        for (const name of names) {
          if (!name.startsWith('local_') || !name.endsWith('.json')) continue;
          const file = path.join(account.path, name);
          seen.add(file);
          let stat: fs.Stats;
          try {
            stat = fs.statSync(file);
          } catch {
            continue;
          }
          if (!stat.isFile() || stat.size > MAX_RECORD_BYTES) continue;
          const stamp = `${stat.size}:${stat.mtimeMs}`;
          let cached = recordCache.get(file);
          if (!cached || cached.stamp !== stamp) {
            cached = { stamp, record: parseRecord(file) };
            recordCache.set(file, cached);
          }
          if (cached.record) out.push(cached.record);
        }
      }
    }
    for (const file of recordCache.keys()) if (!seen.has(file)) recordCache.delete(file);
    recordsValue = out;
    return out;
  } catch (error) {
    recordsValue = [];
    recordsError =
      error instanceof SourceError
        ? new SourceError(`The Claude app's chat records were not read: ${error.plain}`)
        : new SourceError("The Claude app's chat records could not be read.");
    throw recordsError;
  }
}

export interface LiveSession {
  pid: number;
  /** "local_…" of the chat, when the app started it. */
  hostId: string;
  transcriptId: string;
  name: string;
  cwd: string;
  state: RunState;
  since: number;
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: the process exists but belongs to someone else.
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

function runState(status: string): RunState {
  const lower = status.toLowerCase();
  if (lower === 'busy' || lower === 'working' || lower === 'running') return 'working';
  if (/wait|permission|input|blocked|approval/.test(lower)) return 'waiting';
  return 'idle';
}

/** Sessions that are open right now, from ~/.claude/sessions/<pid>.json. */
export function readLiveSessions(): LiveSession[] {
  const out: LiveSession[] = [];
  let entries: ReturnType<typeof listDir>;
  try {
    entries = listDir(PATHS.liveSessionsDir);
  } catch (error) {
    if (error instanceof SourceError && /was not found/.test(error.plain)) return [];
    throw error;
  }
  for (const entry of entries) {
    if (entry.isDir || !entry.name.endsWith('.json')) continue;
    let json: Record<string, unknown>;
    try {
      json = JSON.parse(readText(entry.path, MAX_LIVE_BYTES)) as Record<string, unknown>;
    } catch {
      continue;
    }
    const pid = num(json.pid);
    if (!Number.isInteger(pid) || pid <= 1 || !alive(pid)) continue;
    out.push({
      pid,
      hostId: str(json.hostSessionId),
      transcriptId: str(json.sessionId),
      name: str(json.name),
      cwd: str(json.cwd),
      state: runState(str(json.status)),
      since: num(json.statusUpdatedAt) || num(json.updatedAt) || num(json.startedAt),
    });
  }
  return out;
}

export function projectName(cwd: string): string {
  return cwd ? path.basename(cwd.replace(/\/+$/, '')) || cwd : '';
}

const STATE_RANK: Record<RunState, number> = { waiting: 0, working: 1, idle: 2 };
const STATE_WORD: Record<RunState, string> = { waiting: 'Waiting for you', working: 'Working', idle: 'Open, idle' };

export function toChatSummary(record: AppRecord, live: Map<string, LiveSession>): ChatSummary {
  const session = live.get(record.id);
  return {
    id: record.id,
    title: record.title || 'Untitled chat',
    folder: record.cwd ? tilde(record.cwd) : '',
    project: projectName(record.cwd),
    state: session?.state ?? 'idle',
    lastActivityAt: record.lastActivityAt ? isoOrNull(new Date(record.lastActivityAt)) : null,
    origin: 'app',
    model: modelLabel(record.model),
    effort: record.effort,
    mode: record.mode,
    archived: record.archived,
  };
}

/** Chats a person started (not scheduled-task runs, not archived): active ones first, then newest first. */
export function chatList(records: AppRecord[], live: LiveSession[]): ChatSummary[] {
  const byHost = new Map(live.filter((s) => s.hostId).map((s) => [s.hostId, s]));
  return records
    .filter((record) => !record.archived && record.taskId === '')
    .map((record) => toChatSummary(record, byHost))
    .sort(
      (a, b) =>
        STATE_RANK[a.state === 'idle' ? 'idle' : a.state] - STATE_RANK[b.state === 'idle' ? 'idle' : b.state] ||
        (b.lastActivityAt ?? '').localeCompare(a.lastActivityAt ?? ''),
    );
}

/** Waiting first, then working, then the rest, newest first. */
export function byState<T extends ChatSummary | RunningItem>(items: T[]): T[] {
  const at = (item: T): string => ('since' in item ? item.since : item.lastActivityAt) ?? '';
  return items.sort((a, b) => STATE_RANK[a.state] - STATE_RANK[b.state] || at(b).localeCompare(at(a)));
}

/** A chat of HQ in the list of what is running. */
export function hqRunning(chat: ChatSummary): RunningItem {
  return {
    id: chat.id,
    title: chat.title,
    state: chat.state,
    detail: [STATE_WORD[chat.state], chat.project].filter(Boolean).join(' · '),
    since: chat.lastActivityAt,
    chatId: chat.id,
  };
}

/** What is open right now: waiting first, then working, then idle, newest change first. */
export function runningNow(records: AppRecord[], live: LiveSession[]): RunningItem[] {
  const byId = new Map(records.map((record) => [record.id, record]));
  return live
    .map((session) => {
      const record = byId.get(session.hostId);
      const title = record?.title || session.name || 'Untitled chat';
      const project = projectName(record?.cwd || session.cwd);
      const item: RunningItem = {
        id: String(session.pid),
        title,
        state: session.state,
        detail: [STATE_WORD[session.state], project].filter(Boolean).join(' · '),
        since: session.since ? isoOrNull(new Date(session.since)) : null,
        chatId: record ? record.id : null,
      };
      return item;
    })
    .sort((a, b) => STATE_RANK[a.state] - STATE_RANK[b.state] || (b.since ?? '').localeCompare(a.since ?? ''));
}
