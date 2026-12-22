/**
 * The /api/setup routes. Mount them in an app that already checks token, origin and host
 * (auth.ts), and before its catch-all for unknown /api paths.
 */
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { plainError } from '../auth.ts';
import { TOO_LARGE } from './messages.ts';
import { SetupRefusal, type Setup } from './setup.ts';

const BODY_MAX = 200 * 1024;

export function setupRoutes(setup: Setup): Hono {
  const app = new Hono();
  app.use('/api/setup/*', bodyLimit({ maxSize: BODY_MAX, onError: (c) => c.json(plainError('too_large', TOO_LARGE), 413) }));

  /** Keys that could change what an object is are dropped as the body is read. */
  const body = async (c: Context): Promise<Record<string, unknown>> => {
    try {
      const parsed = JSON.parse(await c.req.text(), (key, value: unknown) =>
        key === '__proto__' || key === 'constructor' || key === 'prototype' ? undefined : value,
      ) as unknown;
      return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  };
  const answer = async (c: Context, work: () => Promise<unknown>): Promise<Response> => {
    try {
      return c.json(await work());
    } catch (error) {
      if (error instanceof SetupRefusal) return c.json(plainError(error.code, error.message), error.status);
      throw error;
    }
  };

  app.get('/api/setup', (c) => answer(c, () => setup.data()));
  app.post('/api/setup/check', async (c) => {
    const { values } = await body(c);
    return answer(c, () => setup.checkValues(values));
  });
  app.post('/api/setup/save', async (c) => {
    const { values } = await body(c);
    const saved = await setup.save(values);
    return c.json(saved.body, saved.status);
  });
  app.post('/api/setup/accounts', async (c) => {
    const { done } = await body(c);
    return answer(c, () => setup.accounts(done));
  });
  app.post('/api/setup/calendar', async (c) => {
    const { skip } = await body(c);
    return answer(c, () => setup.calendar(skip));
  });
  app.post('/api/setup/task', (c) => answer(c, () => setup.updateTask()));
  app.post('/api/setup/start', (c) => answer(c, () => setup.start()));
  app.post('/api/setup/chrome', async (c) => {
    const { page } = await body(c);
    return answer(c, () => setup.openChrome(page));
  });
  app.post('/api/setup/close', async (c) => {
    const { what } = await body(c);
    return answer(c, () => setup.close(what));
  });
  return app;
}
