/**
 * The setup requests. They have their own small client, because a refused save carries the list of
 * problems, which HQ's usual errors have no room for.
 */
import type { KitConfig } from '../../../../scripts/kit-config.mjs';
import type { SetupCheck, SetupData, SetupProblem } from '../../../shared/setup.ts';
import { HqError, showClaude } from '../api.ts';

export interface SetupApi {
  get: () => Promise<SetupData>;
  check: (values: KitConfig) => Promise<SetupCheck>;
  /** The problems when the server refuses the settings, null when they are saved. */
  save: (values: KitConfig) => Promise<SetupProblem[] | null>;
  accounts: (done: boolean) => Promise<void>;
  /** "Go on without it": the row closes although macOS has no answer. */
  skipCalendar: () => Promise<void>;
  updateTask: () => Promise<void>;
  start: () => Promise<void>;
  close: (what: 'checklist' | 'welcome') => Promise<void>;
  openClaude: () => Promise<boolean>;
  openChrome: (page?: ChromePage) => Promise<boolean>;
}

/** The server knows the addresses. */
export type ChromePage = 'extension' | 'gmail' | 'portal' | 'linkedin';

const OFFLINE = 'HQ is not answering. Your answers are still here. Wait a few seconds, then try again.';

async function ask(method: 'GET' | 'POST', path: string, body?: unknown): Promise<{ status: number; data: unknown }> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (method === 'POST') Object.assign(headers, { 'X-HQ': '1', 'Content-Type': 'application/json' });
  let res: Response;
  try {
    res = await fetch(path, { method, credentials: 'same-origin', headers, body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined });
  } catch {
    throw new HqError(OFFLINE, 'offline');
  }
  const data: unknown = await res.json().catch(() => null);
  if (res.ok && data !== null) return { status: res.status, data };
  if (res.status === 422 && Array.isArray((data as { problems?: unknown } | null)?.problems)) return { status: 422, data };
  const error = (data as { error?: { message?: unknown; code?: unknown } } | null)?.error;
  if (typeof error?.message === 'string') throw new HqError(error.message, String(error.code ?? 'error'));
  throw new HqError(`HQ answered with error ${res.status}. Try again. If it keeps failing, quit HQ and open it again.`, `http-${res.status}`);
}

const post = async (path: string, body?: unknown): Promise<void> => {
  await ask('POST', path, body);
};

const server: SetupApi = {
  get: async () => (await ask('GET', '/api/setup')).data as SetupData,
  check: async (values) => (await ask('POST', '/api/setup/check', { values })).data as SetupCheck,
  save: async (values) => {
    const { status, data } = await ask('POST', '/api/setup/save', { values });
    return status === 422 ? (data as { problems: SetupProblem[] }).problems : null;
  },
  accounts: (done) => post('/api/setup/accounts', { done }),
  skipCalendar: () => post('/api/setup/calendar', { skip: true }),
  updateTask: () => post('/api/setup/task'),
  start: () => post('/api/setup/start'),
  close: (what) => post('/api/setup/close', { what }),
  openClaude: async () => (await showClaude()).shown,
  openChrome: async (page) => {
    try {
      return ((await ask('POST', '/api/setup/chrome', { page })).data as { shown?: unknown }).shown === true;
    } catch {
      return false; // The row says how to open it by hand.
    }
  },
};

let used: SetupApi | null = null;

/** The stand-alone demo page answers from memory. */
export function answerSetupWith(api: SetupApi): void {
  used = api;
}

export async function setupApi(): Promise<SetupApi> {
  if (used) return used;
  if (__HQ_DEMO__) used = (await import('./demo/world.ts')).worldFromAddress();
  return (used ??= server);
}
