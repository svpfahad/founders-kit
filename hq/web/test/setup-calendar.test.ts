import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createServer, type ViteDevServer } from 'vite';
import * as say from '../../server/src/setup/messages.ts';
import type { SetupData } from '../../shared/setup.ts';
import type { SetupApi } from '../src/setup/api.ts';
import { CALENDAR_SKIPPED, checklistData, rowsWith } from '../src/setup/demo/data.ts';

// The row is drawn as HQ draws it: Vite only reads the files here, and listens on no port.
let vite: ViteDevServer;
let draw: (data: SetupData) => string;
before(async () => {
  const root = fileURLToPath(new URL('..', import.meta.url));
  vite = await createServer({ root, appType: 'custom', logLevel: 'error', optimizeDeps: { noDiscovery: true, include: [] }, server: { middlewareMode: true, ws: false, watch: null } });
  const { Checklist } = (await vite.ssrLoadModule('/src/setup/Checklist.tsx')) as typeof import('../src/setup/Checklist.tsx');
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  // As in a browser, outside the Mac app: there is no "Allow calendar", and going on must work all the same.
  Object.assign(globalThis, { window: {} });
  draw = (data) => renderToStaticMarkup(createElement(Checklist, { data }));
});
after(() => vite.close());

const calendar = (html: string): string => html.split('<li ').find((li) => li.includes('HQ may read your calendar')) ?? '';

test('"Go on without it" is a quiet button on the calendar row, only while the row is open', () => {
  const open = calendar(draw(checklistData(3)));
  assert.match(open, /<button type="button" class="text-btn">Go on without it<\/button>/);
  const skipped = { ...checklistData(4), checklist: rowsWith(4).map((r) => (r.id === 'calendar' ? { ...r, detail: CALENDAR_SKIPPED } : r)) };
  const closed = calendar(draw(skipped));
  assert.match(closed, /is-done/);
  assert.ok(closed.includes(CALENDAR_SKIPPED));
  assert.ok(!closed.includes('<button'));
  assert.equal(draw(checklistData(3)).split('Go on without it').length, 2);
});

test('it asks the server to go on without the calendar, and a refusal is passed on', async () => {
  const { setupApi } = (await vite.ssrLoadModule('/src/setup/api.ts')) as { setupApi: () => Promise<SetupApi> };
  const asked: Array<[string, unknown]> = [];
  let answer = new Response('{}');
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    asked.push([String(url), JSON.parse(String(init?.body))]);
    return answer;
  };
  try {
    const api = await setupApi();
    await api.skipCalendar();
    assert.deepEqual(asked, [['/api/setup/calendar', { skip: true }]]);
    answer = new Response(JSON.stringify({ error: { code: 'busy', message: 'HQ is starting again.' } }), { status: 409 });
    await assert.rejects(api.skipCalendar(), /HQ is starting again\./);
  } finally {
    globalThis.fetch = real;
  }
});

test('in the demo the row closes with the sentence of the server, and "Start sending" opens', async () => {
  assert.equal(CALENDAR_SKIPPED, say.CALENDAR_SKIPPED);
  const { createWorld } = (await vite.ssrLoadModule('/src/setup/demo/world.ts')) as typeof import('../src/setup/demo/world.ts');
  const begin = checklistData(7);
  const world = createWorld({ ...begin, checklist: begin.checklist.map((r) => (r.id === 'calendar' ? { ...r, done: false } : r.id === 'start' ? { ...r, locked: true } : r)) });
  await world.skipCalendar();
  const rows = (await world.get()).checklist;
  assert.deepEqual(rows.filter((r) => r.id === 'calendar').map((r) => [r.done, r.detail]), [[true, say.CALENDAR_SKIPPED]]);
  assert.equal(rows.find((r) => r.id === 'start')?.locked, false);
});
