/**
 * The data layer. One typed function per entry of the `Api` interface in
 * shared/types.ts. In demo mode (VITE_HQ_DEMO=1) every call is answered from
 * src/demo in memory and nothing touches the network.
 */
import type {
  Api,
  ApiError,
  Badge,
  CallClick,
  CallForm,
  ChannelId,
  ChatDetail,
  ChatMode,
  ChatsData,
  EffortChoice,
  HealthData,
  HomeData,
  Meta,
  ModelChoice,
  NewChatRequest,
  OutreachData,
  PauseMode,
  ServerEvent,
  Settings,
  TaskInstructions,
  TasksData,
} from '../../shared/types.ts';

export type ApiKey = keyof Api;
export type Res<K extends ApiKey> = Api[K]['res'];
export type Req<K extends ApiKey> = Api[K] extends { req: infer R } ? R : undefined;

/** Answers one request. The demo exports one of these. */
export type Transport = <K extends ApiKey>(key: K, id: string | null, body: Req<K>) => Promise<Res<K>>;

/** An error with a message that can be shown as it is. */
export class HqError extends Error {
  readonly code: string;
  constructor(message: string, code = 'error') {
    super(message);
    this.code = code;
  }
}

export const IS_DEMO: boolean = __HQ_DEMO__;

/* ------------------------------------------------------------------ */
/* Live events                                                         */
/* ------------------------------------------------------------------ */

type EventListener = (e: ServerEvent) => void;
const eventListeners = new Set<EventListener>();

/** Used by the demo to send events, and by the EventSource below. */
export function emitEvent(e: ServerEvent): void {
  eventListeners.forEach((fn) => {
    try {
      fn(e);
    } catch {
      /* one bad listener must not stop the others */
    }
  });
}

let source: EventSource | null = null;
let retryMs = 1000;
let retryTimer: number | null = null;

function connectEvents(): void {
  if (IS_DEMO || source || typeof EventSource === 'undefined') return;
  const es = new EventSource('/api/events', { withCredentials: true });
  source = es;
  es.onopen = () => {
    retryMs = 1000;
  };
  es.onmessage = (msg: MessageEvent<string>) => {
    try {
      const data = JSON.parse(msg.data) as ServerEvent;
      if (data && typeof data === 'object' && 'type' in data) emitEvent(data);
    } catch {
      /* ignore a line that is not JSON */
    }
  };
  es.onerror = () => {
    es.close();
    source = null;
    if (retryTimer != null) return;
    const wait = retryMs;
    retryMs = Math.min(retryMs * 2, 30_000);
    retryTimer = window.setTimeout(() => {
      retryTimer = null;
      connectEvents();
      // After a gap, everything may have changed.
      emitEvent({ type: 'changed', screens: ['home', 'outreach', 'chats', 'tasks', 'health'] });
    }, wait);
  };
}

export function subscribeEvents(fn: EventListener): () => void {
  eventListeners.add(fn);
  connectEvents();
  return () => {
    eventListeners.delete(fn);
  };
}

/* ------------------------------------------------------------------ */
/* Requests                                                            */
/* ------------------------------------------------------------------ */

let demoTransport: Promise<Transport> | null = null;
function demo(): Promise<Transport> {
  if (!demoTransport) {
    demoTransport = import('./demo/index.ts').then((m) => m.createDemoTransport(emitEvent));
  }
  return demoTransport;
}

function isApiError(v: unknown): v is ApiError {
  return (
    typeof v === 'object' &&
    v !== null &&
    'error' in v &&
    typeof (v as ApiError).error === 'object' &&
    typeof (v as ApiError).error?.message === 'string'
  );
}

async function call<K extends ApiKey>(key: K, id: string | null, body: Req<K>): Promise<Res<K>> {
  if (__HQ_DEMO__) {
    const t = await demo();
    return t(key, id, body);
  }
  const space = key.indexOf(' ');
  const method = key.slice(0, space);
  const path = key.slice(space + 1).replace(':id', encodeURIComponent(id ?? ''));
  const init: RequestInit = { method, credentials: 'same-origin', headers: { Accept: 'application/json' } };
  if (method !== 'GET') {
    init.headers = { Accept: 'application/json', 'X-HQ': '1', 'Content-Type': 'application/json' };
    init.body = JSON.stringify(body ?? {});
  }
  let res: Response;
  try {
    res = await fetch(path, init);
  } catch {
    throw new HqError('HQ is not answering. Check that the HQ app is running, then press Retry.', 'offline');
  }
  let parsed: unknown = null;
  try {
    parsed = await res.json();
  } catch {
    parsed = null;
  }
  if (!res.ok) {
    if (isApiError(parsed)) throw new HqError(parsed.error.message, parsed.error.code);
    throw new HqError(`HQ answered with error ${res.status}. Press Retry. If it keeps failing, restart the HQ app.`, `http-${res.status}`);
  }
  if (parsed === null) {
    throw new HqError('HQ sent an answer this screen cannot read. Reload the window.', 'bad-json');
  }
  return parsed as Res<K>;
}

const NONE = {} as Record<string, never>;

export const getMeta = (): Promise<Meta> => call('GET /api/meta', null, undefined);
export const getHome = (): Promise<HomeData> => call('GET /api/home', null, undefined);
export const getOutreach = (): Promise<OutreachData> => call('GET /api/outreach', null, undefined);
export const getTasks = (): Promise<TasksData> => call('GET /api/tasks', null, undefined);
export const getTaskInstructions = (id: string): Promise<TaskInstructions> =>
  call('GET /api/tasks/:id/instructions', id, undefined);
export const getHealth = (): Promise<HealthData> => call('GET /api/health', null, undefined);
export const getChats = (): Promise<ChatsData> => call('GET /api/chats', null, undefined);
export const getChat = (id: string): Promise<ChatDetail> => call('GET /api/chats/:id', id, undefined);
export const getBadge = (): Promise<Badge> => call('GET /api/badge', null, undefined);
/** 'GET /api/briefs/:id' answers with a web page or a PDF, so a frame shows it. */
export const briefUrl = (id: string): string => `/api/briefs/${encodeURIComponent(id)}`;
/** Asks whether the brief can be shown, before a frame shows HQ's error answer in its place. */
export async function checkBrief(id: string): Promise<void> {
  if (IS_DEMO) return;
  let res: Response;
  try {
    res = await fetch(briefUrl(id), { method: 'HEAD', credentials: 'same-origin' });
  } catch {
    throw new HqError('HQ is not answering. Check that the HQ app is running, then press Retry.', 'offline');
  }
  if (res.status === 404) throw new HqError('This brief is not on this Mac any more. The autopilot writes a new one before the call.', 'not-found');
  if (!res.ok) throw new HqError(`HQ answered with error ${res.status}. Press Retry. If it keeps failing, restart the HQ app.`, `http-${res.status}`);
}

export const startEngine = (): Promise<HealthData> => call('POST /api/engine/start', null, NONE);
export const showClaude = (): Promise<{ shown: boolean }> => call('POST /api/engine/show', null, NONE);
export const recheckHealth = (): Promise<HealthData> => call('POST /api/health/recheck', null, NONE);
export const putSettings = (s: Partial<Settings>): Promise<HealthData> => call('PUT /api/settings', null, s);

export const tickNeed = (id: string): Promise<HomeData> => call('POST /api/needs/:id/tick', id, NONE);
/** `version`: the wording of the question as it was on screen, so a Yes is never taken for other words. */
export const answerNeed = (id: string, answer: 'yes' | 'no', version: string): Promise<HomeData> =>
  call('POST /api/needs/:id/answer', id, { answer, version });
export const seeUpdates = (): Promise<HomeData> => call('POST /api/updates/seen', null, NONE);
/** `date` and `who`: the row as it was on screen, so a click is never taken for another interview. */
export const callClick = ({ no, date, who }: CallForm, kind: CallClick, send: boolean): Promise<HomeData> =>
  call(kind === 'missed' ? 'POST /api/interviews/:id/missed' : 'POST /api/interviews/:id/form', no, { date, who, send });

export const pauseAutopilot = (mode: PauseMode): Promise<OutreachData> =>
  call('POST /api/autopilot/pause', null, { mode });
export const resumeAutopilot = (): Promise<OutreachData> => call('POST /api/autopilot/resume', null, NONE);
export const setChannel = (id: ChannelId, on: boolean): Promise<OutreachData> =>
  call('POST /api/autopilot/channel', null, { id, on });
export const sendNote = (text: string): Promise<OutreachData> => call('POST /api/autopilot/note', null, { text });

export const putTaskInstructions = (id: string, text: string): Promise<TaskInstructions> =>
  call('PUT /api/tasks/:id/instructions', id, { text });

export const newChat = (req: NewChatRequest): Promise<ChatDetail> => call('POST /api/chats', null, req);
export const sendMessage = (id: string, text: string): Promise<ChatDetail> =>
  call('POST /api/chats/:id/message', id, { text });
export const stopChat = (id: string): Promise<ChatDetail> => call('POST /api/chats/:id/stop', id, NONE);
export const continueChat = (id: string): Promise<ChatDetail> => call('POST /api/chats/:id/continue', id, NONE);
export const answerApproval = (id: string, approvalId: string, decision: 'allow' | 'deny' | 'always'): Promise<ChatDetail> =>
  call('POST /api/chats/:id/approval', id, { approvalId, decision });
export const answerQuestion = (id: string, questionId: string, picked: string[], other: string): Promise<ChatDetail> =>
  call('POST /api/chats/:id/answer', id, { questionId, picked, other });
export const chatSettings = (
  id: string,
  s: { model?: ModelChoice; effort?: EffortChoice; mode?: ChatMode },
): Promise<ChatDetail> => call('POST /api/chats/:id/settings', id, s);

export function errorMessage(e: unknown): string {
  if (e instanceof HqError) return e.message;
  return 'Something in this screen failed. Press Retry. If it keeps failing, reload the window.';
}
