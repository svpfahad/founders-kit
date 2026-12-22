/**
 * The setup wired for tests: HQ's real kit loading, rendering, task reading and write paths, with
 * a memory in place of the database and switches for the engine, the calendar and the autopilot.
 */
// world.ts must stay the FIRST import of the whole file: src/config.ts reads the variables it sets, once.
import { DATA, HOME, ROOT, SETTINGS } from './world.ts';
import path from 'node:path';
import { Hono } from 'hono';
import { guard, plainError } from '../../../src/auth.ts';
import { DATA_DIR, HOME as HQ_HOME, KIT_CONFIG, PATHS, readKit, STAGE02, VERSION } from '../../../src/config.ts';
import { renderControl } from '../../../src/control.ts';
import { DEFAULT_SETTINGS } from '../../../src/db.ts';
import { SourceError } from '../../../src/lib/files.ts';
import { mustNotBeViewOnly } from '../../../src/lib/writes.ts';
import { readTaskRecords } from '../../../src/readers/tasks.ts';
import { kitRootFrom } from '../../../src/setup/kit.ts';
import { setupRoutes } from '../../../src/setup/routes.ts';
import { createSetup, type SetupDeps } from '../../../src/setup/setup.ts';
import { saveTaskText } from '../../../src/setup/wire.ts';

// Nothing runs unless every path HQ took for itself is inside this test's scratch folder.
for (const taken of [HQ_HOME, DATA_DIR, KIT_CONFIG, PATHS.tasksDir, PATHS.appSessionsDir, PATHS.stage02, PATHS.controlFile]) {
  if (!taken.startsWith(ROOT + path.sep)) throw new Error('the setup tests took a path outside their scratch folder');
}

export const TOKEN = 'b'.repeat(64);

export function rig(change: Partial<SetupDeps> = {}, memory = new Map<string, string>()) {
  const switches = {
    engine: { claudeApp: true, chrome: true, chromeLinked: true, onPower: true as boolean | null, battery: 100 as number | null },
    calendar: { state: 'ok' as 'ok' | 'denied' | 'waiting' | 'off', message: '' },
    restarts: 0,
    resumes: 0,
    now: null as Date | null,
  };
  const store = {
    get<T>(key: string, fallback: T): T {
      const value = memory.get(key);
      return value === undefined ? fallback : (JSON.parse(value) as T);
    },
    set(key: string, value: unknown): void {
      memory.set(key, JSON.stringify(value));
    },
  };
  const setup = createSetup({
    home: HOME,
    settingsFile: SETTINGS,
    kitRoot: () => kitRootFrom(process.env, DATA),
    basicProblem: (file) => readKit(file).problem,
    now: () => switches.now ?? new Date(),
    store,
    renderControl,
    engine: () => switches.engine,
    calendar: () => switches.calendar,
    tasks: readTaskRecords,
    taskId: STAGE02.autopilotTaskId,
    saveTaskText,
    paused: () => {
      const state = store.get<{ paused: unknown } | null>('control', null);
      return state === null || state.paused !== null;
    },
    resume: () => {
      switches.resumes += 1;
      store.set('control', { ...store.get<Record<string, unknown>>('control', {}), paused: null });
    },
    mayChange: mustNotBeViewOnly,
    openChrome: async () => true,
    settings: () => DEFAULT_SETTINGS,
    version: VERSION,
    audit: () => undefined,
    changed: () => undefined,
    restart: () => {
      switches.restarts += 1;
    },
    restartDelayMs: 0,
    ...change,
  });

  const app = new Hono();
  app.use('*', guard({ token: TOKEN }));
  app.use('/api/*', setup.gate());
  app.onError((error, c) =>
    c.json(plainError(error instanceof SourceError ? 'source' : 'internal', error instanceof SourceError ? error.plain : error.message), 500),
  );
  app.route('/', setupRoutes(setup));
  for (const name of ['home', 'health', 'events', 'meta', 'badge', 'tasks', 'health/recheck']) app.all(`/api/${name}`, (c) => c.json({ reached: name }));

  const call = async (
    method: 'GET' | 'POST',
    url: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ): Promise<{ status: number; body: any }> => {
    const response = await app.request(url, {
      method,
      headers: {
        host: '127.0.0.1:47821',
        authorization: `Bearer ${TOKEN}`,
        ...(method === 'POST' ? { 'x-hq': '1', 'content-type': 'application/json' } : {}),
        ...headers,
      },
      ...(method === 'POST' ? { body: typeof body === 'string' ? body : JSON.stringify(body ?? {}) } : {}),
    });
    return { status: response.status, body: await response.json() };
  };

  return { setup, switches, store, memory, app, call, data: () => setup.data() };
}

/** Lets the restart that follows a save happen. */
export const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 10));

export const backups = async (): Promise<string[]> => {
  const fs = await import('node:fs');
  const folder = path.dirname(SETTINGS);
  return fs.existsSync(folder) ? fs.readdirSync(folder).filter((name) => name.startsWith('config.json.before-')).sort() : [];
};
