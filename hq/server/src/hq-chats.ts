/**
 * The place where chats that HQ runs itself would plug in. This copy of HQ has nothing that plugs in:
 * chats are read here and run in the Claude app. The rest of the server knows only this file.
 */
import type { ChatDetail, ChatsData, ChatSummary, FolderChoice, Iso } from '../../shared/types.ts';
import type { AppRecord, LiveSession } from './readers/sessions.ts';

/** A chat that waits for the founder: for Allow or Deny, or for an answer. */
export interface HqWait {
  id: string;
  chatId: string;
  /** The chat's title. */
  chat: string;
  /** "Claude wants to run a command" */
  title: string;
  detail: string;
  at: Iso;
}

export interface HqChats {
  /** Whether chats can be started. Never waits: a check that is due runs behind it. */
  can(): ChatsData['can'];
  /** The same, after a check that is running has ended. */
  ready(): Promise<ChatsData['can']>;
  list(): ChatSummary[];
  /** The engine's ids of these chats: the names of their transcripts. */
  transcripts(): Set<string>;
  waits(): HqWait[];
  has(id: string): boolean;
  /** What the founder picked last in a folder. null: nothing yet. false: chats cannot start there. */
  folder(folder: string): Pick<FolderChoice, 'mode' | 'model' | 'effort'> | null | false;
  /** Where HQ's chats work, with the time of the last change. */
  folders(): Array<{ path: string; at: number }>;
  detail(id: string): Promise<ChatDetail>;
  /** Each takes a request's body as it came, checks it, and throws a ChatProblem when it is wrong. */
  create(body: unknown): Promise<ChatDetail>;
  message(id: string, body: unknown): Promise<ChatDetail>;
  stop(id: string): Promise<ChatDetail>;
  resume(id: string): Promise<ChatDetail>;
  /** A copy of a chat of the Claude app that goes on here. */
  copy(record: AppRecord, live: LiveSession | null): Promise<ChatDetail>;
  approval(id: string, body: unknown): Promise<ChatDetail>;
  answer(id: string, body: unknown): Promise<ChatDetail>;
  settings(id: string, body: unknown): Promise<ChatDetail>;
  /** Denies everything that waits at once, then closes every engine. */
  shutdown(): Promise<void>;
  /** The last resort: ends every engine now. */
  kill(): void;
}

/** A refusal with a sentence the screen can show and an HTTP status that fits. */
export class ChatProblem extends Error {
  code: string;
  plain: string;
  status: 400 | 404 | 409 | 429 | 500 | 503;
  constructor(code: string, plain: string, status: ChatProblem['status']) {
    super(plain);
    this.code = code;
    this.plain = plain;
    this.status = status;
  }
}

let current: HqChats | null = null;

export function plugIn(chats: HqChats | null): void {
  current = chats;
}

/** null: this copy of HQ cannot run chats. */
export function hqChats(): HqChats | null {
  return current;
}
