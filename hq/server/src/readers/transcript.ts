/**
 * One chat transcript of the Claude app (projects/<folder>/<id>.jsonl), read as the conversation
 * the app would go on with. One JSON line per entry; each entry names the one before it in
 * `parentUuid`. The messages are the chain that ends at the newest main-line message, so a branch
 * left by a rewind, a helper's own lines and the app's hidden notes are not part of it. Compaction
 * starts a new chain (its `logicalParentUuid` is not followed), apart from the messages it keeps.
 */
import fs from 'node:fs';

export interface Entry {
  type: string;
  uuid: string;
  parentUuid?: string | null;
  subtype?: string;
  timestamp?: string;
  message?: unknown;
  isSidechain?: boolean;
  teamName?: string;
  isMeta?: boolean;
  isCompactSummary?: boolean;
  closesQuietTurn?: boolean;
  origin?: { kind?: string } | null;
  attachment?: { type?: string; prompt?: unknown; source_uuid?: unknown; isMeta?: boolean; origin?: { kind?: string } | null; forwardedIntent?: unknown };
  compactMetadata?: {
    preservedMessages?: { anchorUuid?: string; uuids?: string[] };
    preservedSegment?: { headUuid?: string; anchorUuid?: string; tailUuid?: string };
  };
  sourceToolAssistantUUID?: string;
  agentId?: string;
  rowSource?: string;
  promptSource?: string;
  madeBy?: string;
  wakeupText?: string;
}

export interface TranscriptMessage {
  type: 'user' | 'assistant';
  uuid: string;
  message: unknown;
  parent_tool_use_id: null;
}

const KINDS = new Set(['user', 'assistant', 'system', 'attachment', 'progress']);
/** In a transcript larger than this, what came before a compaction is not kept while reading. */
const LARGE = 5 * 1024 * 1024;
const CHUNK = 1024 * 1024;

const isBoundary = (e: Entry): boolean => e.type === 'system' && e.subtype === 'compact_boundary';
const keepsMessages = (e: Entry): boolean => Boolean(e.compactMetadata?.preservedMessages || e.compactMetadata?.preservedSegment);
const isMessage = (e: Entry): boolean => e.type === 'user' || e.type === 'assistant';
const onMainLine = (e: Entry): boolean => !e.isSidechain && !e.teamName;
const stamp = (e: Entry | undefined): string => (typeof e?.timestamp === 'string' ? e.timestamp : '');

/** The values of `key` in a message's blocks of one type: the ids of its tool steps or their results. */
function blockIds(e: Entry, type: 'tool_use' | 'tool_result', key: 'id' | 'tool_use_id'): string[] {
  const content = (e.message as { content?: unknown } | null | undefined)?.content;
  if (!Array.isArray(content)) return [];
  return content.flatMap((block: unknown) => {
    const fields = block as Record<string, unknown> | null;
    const id = fields && typeof fields === 'object' && fields.type === type ? fields[key] : undefined;
    return typeof id === 'string' ? [id] : [];
  });
}

const isToolResult = (e: Entry): boolean => e.type === 'user' && Boolean(e.parentUuid) && blockIds(e, 'tool_result', 'tool_use_id').length > 0;

/**
 * The entries of an open transcript. A line that is damaged or only half written is left out.
 * Lines end at a line feed only: a text may hold other characters that look like a line's end.
 */
export async function readEntries(handle: fs.promises.FileHandle, size: number): Promise<Entry[]> {
  const entries: Entry[] = [];
  const take = (line: string): void => {
    let entry: Entry;
    try {
      entry = JSON.parse(line) as Entry;
    } catch {
      return;
    }
    if (!entry || typeof entry !== 'object' || !KINDS.has(entry.type) || typeof entry.uuid !== 'string') return;
    if (size > LARGE && isBoundary(entry) && !keepsMessages(entry)) entries.length = 0;
    entries.push(entry);
  };
  const chunk = Buffer.allocUnsafe(CHUNK);
  let carry: Buffer[] = [];
  for (;;) {
    const { bytesRead } = await handle.read(chunk, 0, CHUNK, null);
    if (bytesRead === 0) break;
    const view = chunk.subarray(0, bytesRead);
    let from = 0;
    for (let at = view.indexOf(10); at >= 0; at = view.indexOf(10, from)) {
      take(Buffer.concat([...carry, view.subarray(from, at)]).toString('utf8'));
      carry = [];
      from = at + 1;
    }
    if (from < bytesRead) carry.push(Buffer.from(view.subarray(from)));
  }
  if (carry.length > 0) take(Buffer.concat(carry).toString('utf8'));
  return entries;
}

/** Entries by id, with the messages a compaction kept joined on behind its summary. */
function index(entries: Entry[]): Map<string, Entry> {
  const byId = new Map<string, Entry>();
  for (const e of entries) byId.set(e.uuid, e);

  // A step's result written again by a compaction can point back past it: it follows the line before.
  let boundaryAt = '';
  let before: Entry | undefined;
  for (const e of byId.values()) {
    if (isBoundary(e) && !keepsMessages(e)) boundaryAt = stamp(e);
    else if (before && e.parentUuid && e.sourceToolAssistantUUID === e.parentUuid && stamp(e) && stamp(e) <= boundaryAt) {
      byId.set(e.uuid, { ...e, parentUuid: before.uuid });
    }
    before = e;
  }

  const children = new Map<string, Set<string>>();
  for (const e of byId.values()) {
    const anchor = e.compactMetadata?.preservedMessages?.anchorUuid ?? e.compactMetadata?.preservedSegment?.anchorUuid;
    if (isBoundary(e) && anchor) children.set(anchor, new Set());
  }
  if (children.size === 0) return byId;
  for (const e of byId.values()) if (e.parentUuid) children.get(e.parentUuid)?.add(e.uuid);
  const move = (id: string | undefined, parent: string | undefined): void => {
    const e = id ? byId.get(id) : undefined;
    if (!e) return;
    children.get(e.parentUuid ?? '')?.delete(e.uuid);
    children.get(parent ?? '')?.add(e.uuid);
    byId.set(e.uuid, { ...e, parentUuid: parent ?? null });
  };
  for (const boundary of byId.values()) {
    if (!isBoundary(boundary)) continue;
    const kept = boundary.compactMetadata?.preservedMessages;
    const segment = boundary.compactMetadata?.preservedSegment;
    if (kept) {
      const ids = kept.uuids ?? [];
      if (ids[0] === undefined || ids.some((id) => !byId.has(id))) continue;
      let last = kept.anchorUuid;
      for (const id of ids) {
        move(id, last);
        last = id;
      }
      for (const id of [...(children.get(kept.anchorUuid ?? '') ?? [])]) if (id !== ids[0]) move(id, last);
    } else if (segment) {
      move(segment.headUuid, segment.anchorUuid);
      for (const id of [...(children.get(segment.anchorUuid ?? '') ?? [])]) if (id !== segment.headUuid) move(id, segment.tailUuid);
    }
  }
  return byId;
}

/** Where each entry stands in time: its place in the file, or its parent's when it was written late. */
function places(entries: Entry[], byId: Map<string, Entry>): Map<string, number> {
  const place = new Map<string, number>();
  const late = new Set<string>();
  let newest = '';
  let replyId: string | undefined;
  entries.forEach((e, i) => {
    const parent = e.parentUuid ?? '';
    const result = isToolResult(e);
    const harness =
      e.type === 'attachment' || e.subtype === 'turn_duration' || e.subtype === 'subagent_file_changes' || (e.rowSource === 'harness' && e.promptSource === undefined);
    if ((result && stamp(byId.get(parent)) < newest && byId.get(e.uuid) === e) || (harness && late.has(parent))) {
      late.add(e.uuid);
      place.set(e.uuid, place.get(parent) ?? -1);
      return;
    }
    place.set(e.uuid, i);
    const id = e.type === 'assistant' ? (e.message as { id?: unknown } | null | undefined)?.id : undefined;
    const messageId = typeof id === 'string' ? id : undefined;
    const moves =
      e.type === 'assistant'
        ? e.madeBy === 'model' && messageId !== replyId
        : e.type === 'user' && !result && !harness && (!e.isMeta || e.wakeupText !== undefined);
    if (moves && onMainLine(e) && stamp(e) > newest) {
      newest = stamp(e);
      replyId = messageId;
    }
  });
  return place;
}

/** An entry and everything before it, newest first. Stops at a loop. */
function* back(byId: Map<string, Entry>, from: Entry | undefined): Generator<Entry> {
  const seen = new Set<string>();
  for (let e = from; e && !seen.has(e.uuid); e = e.parentUuid ? byId.get(e.parentUuid) : undefined) {
    seen.add(e.uuid);
    yield e;
  }
}

function firstMessage(byId: Map<string, Entry>, from: Entry): Entry | undefined {
  for (const e of back(byId, from)) if (isMessage(e)) return e;
  return undefined;
}

/** The newest main-line message that nothing on the main line follows. */
function lastMessage(byId: Map<string, Entry>, place: Map<string, number>): Entry | undefined {
  const at = (e: Entry): number => place.get(e.uuid) ?? -1;
  const counts = (e: Entry): boolean => onMainLine(e) && e.type !== 'progress' && !(e.type === 'attachment' && e.attachment?.type === 'fork_briefing');
  const followed = new Set<string>();
  const parents = new Set<string>();
  for (const e of byId.values()) {
    if (!e.parentUuid) continue;
    parents.add(e.parentUuid);
    if (counts(e)) followed.add(e.parentUuid);
  }
  const ends = [...byId.values()].filter((e) => counts(e) && !followed.has(e.uuid)).sort((a, b) => at(b) - at(a));
  for (const end of ends) {
    const message = firstMessage(byId, end);
    if (message) return message;
  }
  // No main line at all: any end of any line will do, a main-line one first.
  const any = [...byId.values()].filter((e) => !parents.has(e.uuid)).flatMap((e) => firstMessage(byId, e) ?? []);
  const main = any.filter((e) => onMainLine(e) && !e.isMeta);
  return (main.length > 0 ? main : any).sort((a, b) => at(b) - at(a))[0];
}

/**
 * Tools that ran at the same time are written as several lines of one reply, each with its own
 * result, and the chain passes through only one of them. The others are put back behind the reply.
 */
function withParallelSteps(byId: Map<string, Entry>, chain: Entry[]): Entry[] {
  // Which side of a compaction an entry is on: ids are only compared on the same side.
  const side = new Map<string, number>();
  let boundaries = 0;
  for (const e of byId.values()) {
    if (isBoundary(e) && !keepsMessages(e)) boundaries += 1;
    side.set(e.uuid, boundaries);
  }
  const scoped = (e: Entry, id: string): string => `${side.get(e.uuid) ?? 0}\n${id}`;
  const replyOf = (e: Entry): string | undefined => {
    const id = e.type === 'assistant' ? (e.message as { id?: unknown } | null | undefined)?.id : undefined;
    return typeof id === 'string' && id !== '' ? scoped(e, id) : undefined;
  };

  const lines = new Map<string, Entry[]>();
  const stepOwner = new Map<string, Entry | null>();
  const results: Entry[] = [];
  for (const e of byId.values()) {
    const reply = replyOf(e);
    if (!reply) {
      if (isToolResult(e)) results.push(e);
      continue;
    }
    lines.set(reply, [...(lines.get(reply) ?? []), e]);
    for (const step of blockIds(e, 'tool_use', 'id')) {
      const owner = stepOwner.get(scoped(e, step));
      stepOwner.set(scoped(e, step), owner === undefined || (owner !== null && replyOf(owner) === reply) ? e : null);
    }
  }
  const resultsOf = new Map<string, Set<Entry>>();
  const link = (id: string, result: Entry): void => {
    const set = resultsOf.get(id) ?? new Set<Entry>();
    resultsOf.set(id, set.add(result));
  };
  const sameLine = (a: Entry, b: Entry): boolean => (a.isSidechain ?? false) === (b.isSidechain ?? false) && a.agentId === b.agentId;
  for (const e of results) {
    link(e.parentUuid as string, e);
    const source = e.sourceToolAssistantUUID && e.sourceToolAssistantUUID !== e.parentUuid ? byId.get(e.sourceToolAssistantUUID) : undefined;
    if (source && sameLine(e, source)) link(source.uuid, e);
    for (const step of blockIds(e, 'tool_result', 'tool_use_id')) {
      const owner = stepOwner.get(scoped(e, step));
      if (owner && sameLine(e, owner)) link(owner.uuid, e);
    }
  }

  const inChain = new Set(chain.map((e) => e.uuid));
  const answered = new Set(chain.flatMap((e) => blockIds(e, 'tool_result', 'tool_use_id')));
  const lastOf = new Map<string, Entry>();
  for (const e of chain) {
    const reply = replyOf(e);
    if (reply) lastOf.set(reply, e);
  }
  const order = new Map([...byId.keys()].map((id, i) => [id, i]));
  const byTime = (a: Entry, b: Entry): number => stamp(a).localeCompare(stamp(b));
  const extra = new Map<string, Entry[]>();
  for (const [reply, last] of lastOf) {
    const own = lines.get(reply) ?? [];
    const ids = new Set(own.map((e) => e.uuid));
    const missing = own.filter((e) => !inChain.has(e.uuid));
    const found = [...new Set(own.flatMap((e) => [...(resultsOf.get(e.uuid) ?? [])]))].filter((e) => !inChain.has(e.uuid));
    const direct = found.filter((e) => ids.has(e.parentUuid as string));
    const covered = new Set([...answered, ...direct.flatMap((e) => blockIds(e, 'tool_result', 'tool_use_id'))]);
    for (const e of found.filter((r) => !ids.has(r.parentUuid as string)).sort((a, b) => (order.get(a.uuid) ?? 0) - (order.get(b.uuid) ?? 0))) {
      const steps = blockIds(e, 'tool_result', 'tool_use_id');
      const needed = steps.some((step) => {
        const owner = stepOwner.get(scoped(e, step));
        return !covered.has(step) && Boolean(owner) && ids.has((owner as Entry).uuid);
      });
      if (!needed) continue;
      for (const step of steps) covered.add(step);
      direct.push(e);
    }
    const added = [...missing.sort(byTime), ...direct.sort(byTime)];
    if (added.length === 0) continue;
    for (const e of added) inChain.add(e.uuid);
    extra.set(last.uuid, added);
  }
  return chain.flatMap((e) => [e, ...(extra.get(e.uuid) ?? [])]);
}

const isQueued = (e: Entry): boolean => e.type === 'attachment' && e.attachment?.type === 'queued_command';

/** Messages typed while Claude worked that hang behind the last message and have no reply yet. */
function waitingBehind(entries: Entry[], byId: Map<string, Entry>, chain: Entry[], leaf: Entry): Entry[] {
  const behind = new Map<string, Entry[]>();
  for (const e of entries) {
    if (isMessage(e)) continue;
    for (const parent of new Set([e.parentUuid, byId.get(e.uuid)?.parentUuid])) {
      if (parent) behind.set(parent, [...(behind.get(parent) ?? []), e]);
    }
  }
  const taken = new Set(chain.map((e) => e.uuid));
  const original = new Map(entries.map((e) => [e.uuid, e]));
  // Entries that lead to a branch the conversation left.
  const abandoned = new Set<string>();
  for (const e of entries) {
    if (!isMessage(e) || !onMainLine(e) || taken.has(e.uuid)) continue;
    for (let p = e.parentUuid ? original.get(e.parentUuid) : undefined; p && !taken.has(p.uuid) && !abandoned.has(p.uuid); ) {
      abandoned.add(p.uuid);
      p = p.parentUuid ? original.get(p.parentUuid) : undefined;
    }
  }
  const out: Entry[] = [];
  const next: Entry[] = [leaf];
  for (let e = next.pop(); e; e = next.pop()) {
    if (e !== leaf) {
      if (taken.has(e.uuid)) continue;
      taken.add(e.uuid);
      if (isQueued(e) && !abandoned.has(e.uuid)) out.push(e);
    }
    const following = [...(behind.get(e.uuid) ?? [])].sort((a, b) => stamp(a).localeCompare(stamp(b)));
    for (const child of following.reverse()) if (!taken.has(child.uuid)) next.push(child);
  }
  return out;
}

/** The app marks its own notes as hidden; a message from another chat or a channel is shown. */
function hidden(e: Entry): boolean {
  if (!e.isMeta) return false;
  return !['channel', 'observer', 'observer-activity', 'slack-ping', 'voice-call', 'peer'].includes(e.origin?.kind ?? '');
}

/** Lines the app writes when a turn is cut off: they count as part of a reply. */
const CUT_OFF = /^\[(Request interrupted|This turn ended|Agent call interrupted|Tool call |Tool result missing)/;

/** A message typed while Claude worked is kept as an attachment: once Claude took it, it is a message. */
function withQueuedMessages(list: Entry[], trailing: Set<string>): Entry[] {
  const ids = new Set(list.map((e) => e.uuid));
  const taken: boolean[] = [];
  let replyFollows = false;
  for (let i = list.length - 1; i >= 0; i--) {
    const e = list[i] as Entry;
    taken[i] = replyFollows;
    const content = (e.message as { content?: unknown } | null | undefined)?.content;
    if (e.type === 'assistant' || isToolResult(e) || (e.type === 'user' && typeof content === 'string' && CUT_OFF.test(content))) replyFollows = true;
    else if (e.type === 'user' && !e.isMeta && !e.isCompactSummary) replyFollows = false;
  }
  return list.map((e, i) => {
    const queued = e.attachment;
    if (!queued || !isQueued(e) || !(taken[i] || trailing.has(e.uuid)) || queued.forwardedIntent !== undefined) return e;
    const prompt = queued.prompt;
    const note = { ...e, isMeta: queued.isMeta, origin: queued.origin };
    if ((typeof prompt !== 'string' && !Array.isArray(prompt)) || hidden(note)) return e;
    const uuid = typeof queued.source_uuid === 'string' && queued.source_uuid ? queued.source_uuid : e.uuid;
    if (uuid !== e.uuid && ids.has(uuid)) return e;
    ids.add(uuid);
    return { ...note, type: 'user', uuid, message: { role: 'user', content: prompt } };
  });
}

/** An empty line the app adds to close a turn in which Claude had nothing to say. */
function quiet(e: Entry): boolean {
  const content = (e.message as { content?: unknown } | null | undefined)?.content;
  if (e.type !== 'assistant' || e.closesQuietTurn !== true || !Array.isArray(content) || content.length !== 1) return false;
  const [block] = content as Array<{ type?: string; text?: string } | null>;
  return block?.type === 'text' && (block.text === '' || block.text === 'No response requested.');
}

/** The conversation of a transcript's entries, oldest first. */
export function conversation(entries: Entry[]): TranscriptMessage[] {
  const byId = index(entries);
  const leaf = lastMessage(byId, places(entries, byId));
  if (!leaf) return [];
  const start = byId.get(leaf.uuid) as Entry;
  const chain = [...back(byId, start)].reverse();
  const steps = withParallelSteps(byId, chain);
  const behind = waitingBehind(entries, byId, steps, start);
  const list = [...steps, ...behind];
  return withQueuedMessages(list, new Set(behind.map((e) => e.uuid)))
    .filter((e) => isMessage(e) && onMainLine(e) && !hidden(e) && !quiet(e))
    .map((e) => ({ type: e.type as 'user' | 'assistant', uuid: e.uuid, message: e.message, parent_tool_use_id: null }));
}
