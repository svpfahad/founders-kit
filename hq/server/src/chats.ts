/**
 * One chat's messages, read from its transcript.
 * Reading only: nothing here starts or changes a chat.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { ChatBlock, ChatDetail, ChatMessage } from '../../shared/types.ts';
import { HOME } from './config.ts';
import { guard, reallyInside, signature } from './lib/files.ts';
import { clip, visible } from './lib/text.ts';
import { conversation, readEntries } from './readers/transcript.ts';
import { toChatSummary, type AppRecord, type LiveSession } from './readers/sessions.ts';

const SHOWN = 80;
const BLOCKS_SHOWN = 2000;

interface Block {
  type?: string;
  text?: string;
  name?: string;
  id?: string;
  input?: Record<string, unknown>;
  tool_use_id?: string;
  is_error?: boolean;
  content?: unknown;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function fileName(value: unknown): string {
  return path.basename(text(value)) || 'a file';
}

/**
 * One line for a tool step, true to how it went: "Writing plan.md" while it runs or waits for the founder,
 * "Wrote plan.md" when it is done, "Could not write plan.md" when it failed or the founder said no.
 */
export function toolSummary(name: string, input: Record<string, unknown> = {}, ok: boolean | null = true): string {
  const say = (doing: string, done: string, failed: string): string => (ok === null ? doing : ok ? done : failed);
  const file = fileName(input.file_path ?? input.notebook_path);
  switch (name) {
    case 'Read':
      return `${say('Reading', 'Read', 'Could not read')} ${file}`;
    case 'Write':
      return `${say('Writing', 'Wrote', 'Could not write')} ${file}`;
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
      return `${say('Editing', 'Edited', 'Could not edit')} ${file}`;
    case 'Bash':
      return `${say('Running', 'Ran', 'Failed')}: ${clip(text(input.description) || text(input.command).replace(/\s+/g, ' '), 90)}`;
    case 'Grep':
    case 'Glob':
      return `${say('Searching files', 'Searched files', 'Could not search files')} for "${clip(text(input.pattern), 60)}"`;
    case 'WebSearch':
      return `${say('Searching the web', 'Searched the web', 'Could not search the web')} for "${clip(text(input.query), 60)}"`;
    case 'WebFetch': {
      let host = '';
      try {
        host = new URL(text(input.url)).hostname;
      } catch {
        host = 'a page';
      }
      return `${say('Reading', 'Read', 'Could not read')} ${host}`;
    }
    case 'Agent':
    case 'Task':
      return `${say('Helper at work', 'Started a helper', 'Helper failed')}: ${clip(text(input.description) || 'task', 70)}`;
    case 'AskUserQuestion':
      return say('Asking a question', 'Asked a question', 'The question was not answered');
    case 'TodoWrite':
      return say('Updating its task list', 'Updated its task list', 'Could not update its task list');
    default: {
      const mcp = /^mcp__(.+?)__(.+)$/.exec(name);
      const tool = mcp ? `${(mcp[2] as string).replace(/_/g, ' ')} (${(mcp[1] as string).replace(/[-_]/g, ' ')})` : name;
      return `${say('Using', 'Used', 'Could not use')} ${tool}`;
    }
  }
}

/** Quotation marks of every kind and what looks like one, also several in a row: two single ones pass for a double one. */
const QUOTES = /[\p{Quotation_Mark}`\u00b4\u02b9-\u02bc\u02dd\u02ee\u02f5\u02f6\u05f3\u05f4\u2032-\u2037\u2057\u275b-\u2760\u3003\u{1f676}-\u{1f678}]+/gu;
const asLine = (words: string, max: number): string => clip(visible(words).replace(QUOTES, "'").replace(/\s+/g, ' ').trim(), max);

/**
 * What the founder answered to a question of Claude's, as one line. The answer comes first, and the only double
 * quotation marks are HQ's own, so nothing Claude puts in a question reads as the founder's answer.
 */
export function answerLine(question: string, answer: string): string {
  return `You answered "${asLine(answer, 300)}" to: "${asLine(question, 200)}"`;
}

/** Claude asks four at most. */
const QUESTIONS_READ = 10;

/** The answers as a transcript keeps them, in one text: `… "question"="answer", "question"="answer". …` None when it can be read in two ways. */
function answersIn(kept: string, input: Record<string, unknown>): string[] {
  const questions = Array.isArray(input.questions) ? (input.questions.slice(0, QUESTIONS_READ) as Array<{ question?: unknown } | null>) : [];
  const starts = [...new Set(questions.map((q) => text(q?.question)))].filter(Boolean).map((question) => ({ question, start: `"${question}"="` }));
  if (starts.some(({ start }) => kept.indexOf(start) !== kept.lastIndexOf(start))) return [];
  const marks = starts
    .map(({ question, start }) => ({ question, at: kept.indexOf(start) }))
    .filter((mark) => mark.at >= 0)
    .sort((a, b) => a.at - b.at);
  return marks.map(({ question, at }, i) => {
    const from = at + question.length + 4;
    const next = marks[i + 1];
    const end = kept.lastIndexOf('"', next ? next.at - 1 : kept.length);
    return answerLine(question, kept.slice(from, Math.max(from, end)));
  });
}

const HARNESS_TAGS =
  'system-reminder|task-notification|command-name|command-message|command-args|local-command-stdout|local-command-stderr|' +
  'local-command-caveat|side-sessions-event|ci-monitor-event|user-prompt-submit-hook|bash-input|bash-stdout|bash-stderr';
const HARNESS_BLOCK = new RegExp(`<(${HARNESS_TAGS})>[\\s\\S]*?</\\1>`, 'g');
const SUMMARY_START = /^(<[a-z-]+\/>\s*)?(The summarized conversation included|This session is being continued from a previous conversation)/;

/**
 * Text the app adds for Claude is not part of what the person wrote: reminders,
 * background-task notices, command wrappers. They are left out of the chat view.
 */
export function visibleUserText(raw: string): string {
  if (/^\[SYSTEM NOTIFICATION - NOT USER INPUT\]/.test(raw.trim())) return '';
  return raw.replace(HARNESS_BLOCK, '').replace(/<[a-z-]+\/>/g, '').trim();
}

interface RawMessage {
  type: string;
  uuid: string;
  message: unknown;
  parent_tool_use_id: string | null;
}

export function toChatMessages(raw: RawMessage[]): ChatMessage[] {
  const out: ChatMessage[] = [];
  const steps = new Map<string, (ok: boolean, result: unknown) => void>();
  for (const entry of raw) {
    if (entry.parent_tool_use_id) continue; // a helper's own conversation
    if (entry.type !== 'user' && entry.type !== 'assistant') continue;
    const content = (entry.message as { content?: unknown } | null)?.content;
    const blocks: ChatBlock[] = [];
    const whole = typeof content === 'string' ? content : firstText(content);
    if (entry.type === 'user' && SUMMARY_START.test(whole.trim())) {
      out.push({
        id: entry.uuid,
        role: 'assistant',
        at: null,
        blocks: [{ type: 'notice', text: 'Earlier messages in this chat were summarised to save space.', tone: 'plain' }],
      });
      continue;
    }
    if (typeof content === 'string') {
      const shown = entry.type === 'user' ? visibleUserText(content) : content.trim();
      if (shown) blocks.push({ type: 'text', text: shown });
    } else if (Array.isArray(content)) {
      for (const block of (content as Array<Block | null>).filter((b) => b !== null)) {
        if (block.type === 'text' && typeof block.text === 'string') {
          const shown = entry.type === 'user' ? visibleUserText(block.text) : block.text.trim();
          if (shown) blocks.push({ type: 'text', text: shown });
        } else if (block.type === 'tool_use' && typeof block.name === 'string') {
          const { name, input } = block as Block & { name: string };
          const tool: Extract<ChatBlock, { type: 'tool' }> = { type: 'tool', summary: toolSummary(name, input, null), ok: null };
          if (block.id) {
            steps.set(block.id, (ok, result) => {
              tool.ok = ok;
              tool.summary = toolSummary(name, input, ok);
              if (!ok || name !== 'AskUserQuestion') return;
              const lines = answersIn(typeof result === 'string' ? result : firstText(result), input ?? {});
              const at = out.findLast((m) => m.blocks.includes(tool))?.blocks;
              at?.splice(at.indexOf(tool) + 1, 0, ...lines.map((line) => ({ type: 'notice' as const, text: line, tone: 'good' as const })));
            });
          }
          blocks.push(tool);
        } else if (block.type === 'tool_result' && block.tool_use_id) {
          steps.get(block.tool_use_id)?.(block.is_error !== true, block.content);
        }
      }
    }
    if (blocks.length === 0) continue;
    const previous = out[out.length - 1];
    // Claude's turn arrives as several entries: show them as one message.
    if (previous && previous.role === 'assistant' && entry.type === 'assistant') previous.blocks.push(...blocks);
    else out.push({ id: entry.uuid, role: entry.type, at: null, blocks });
  }
  return out;
}

function firstText(content: unknown): string {
  if (!Array.isArray(content)) return '';
  const block = (content as Array<Block | null>).find((b) => b?.type === 'text' && typeof b.text === 'string');
  return block?.text ?? '';
}

interface Cached {
  key: string;
  messages: ChatMessage[];
}

const cache = new Map<string, Cached>();

function transcriptFile(record: AppRecord): string {
  return path.join(HOME, '.claude', 'projects', record.cwd.replace(/[^A-Za-z0-9]/g, '-'), `${record.transcriptId}.jsonl`);
}

/** A transcript is named after its session, and a session's id is a UUID. */
const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The file that holds a transcript, in whichever project folder it is. Every place it could be is
 * checked first, the way HQ checks any file it reads: a real file with one name, inside the
 * projects folder however it is reached, and outside the private folders. Throws when one of them
 * is not; null when there is none.
 */
function transcriptPath(transcriptId: string): string | null {
  const projects = path.join(HOME, '.claude', 'projects');
  let names: string[];
  try {
    names = fs.readdirSync(projects);
  } catch {
    return null; // No transcripts at all.
  }
  let found: string | null = null;
  for (const name of names) {
    const file = path.join(projects, name, `${transcriptId}.jsonl`);
    let stat: fs.Stats;
    try {
      stat = fs.lstatSync(file);
    } catch {
      continue;
    }
    if (stat.isSymbolicLink() || !stat.isFile() || stat.nlink > 1 || !reallyInside(file, projects)) {
      throw new Error('not a plain transcript file');
    }
    guard(file);
    if (stat.size > 0) found ??= file;
  }
  return found;
}

/** The messages of a transcript, after the same checks. Throws when it cannot be read. */
export async function readTranscript(transcriptId: string): Promise<ChatMessage[]> {
  if (!/^[A-Za-z0-9-]{8,80}$/.test(transcriptId)) throw new Error('not a plain transcript file');
  const file = SESSION_ID.test(transcriptId) ? transcriptPath(transcriptId) : null;
  if (file === null) return [];
  // The checks again on the file as opened: no link is followed, and a pipe cannot freeze the server.
  const handle = await fs.promises.open(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.nlink > 1) throw new Error('not a plain transcript file');
    return toChatMessages(conversation(await readEntries(handle, stat.size)));
  } finally {
    await handle.close();
  }
}

/** The newest messages, as many as a screen gets. A long reply counts for each of its steps. */
export function newest(messages: ChatMessage[], shown = SHOWN): { messages: ChatMessage[]; hasOlder: boolean } {
  let first = messages.length;
  for (let blocks = 0; first > 0 && messages.length - first < shown && blocks < BLOCKS_SHOWN; ) {
    first -= 1;
    blocks += messages[first]?.blocks.length ?? 0;
  }
  return { messages: messages.slice(first), hasOlder: first > 0 };
}

export async function readChat(
  record: AppRecord,
  live: Map<string, LiveSession>,
  canRun: boolean,
): Promise<ChatDetail> {
  const chat = toChatSummary(record, live);
  let messages: ChatMessage[] = [];
  let problem = '';
  if (/^[A-Za-z0-9-]{8,80}$/.test(record.transcriptId)) {
    const key = signature([transcriptFile(record)]);
    const hit = cache.get(record.id);
    if (hit && hit.key === key && key !== '-') {
      messages = hit.messages;
    } else {
      try {
        messages = await readTranscript(record.transcriptId);
        cache.set(record.id, { key, messages });
        if (cache.size > 30) cache.delete(cache.keys().next().value as string);
      } catch {
        problem = 'The messages of this chat could not be read from its transcript.';
      }
    }
  } else {
    problem = 'This chat has no transcript on this Mac yet.';
  }
  return {
    chat,
    ...newest(messages),
    approval: null,
    question: null,
    queued: [],
    canWrite: false,
    readOnlyReason:
      problem ||
      (canRun
        ? 'This chat was started in the Claude app. Continue it here to write in it.'
        : 'View only. Chats run in the Claude app.'),
  };
}
