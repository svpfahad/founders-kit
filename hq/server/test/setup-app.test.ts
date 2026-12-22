/** The setup inside HQ's own app: the gate, the quiet answers, and the two buttons that open an app. */
// The made-up Mac comes first: it sets the variables HQ reads when it loads.
import { DATA, emptyHome, HOME, madeUp, OUTREACH, snapshot, writeSettings } from './fixtures/setup/world.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { after, beforeEach, describe, it } from 'node:test';

const { createApp } = await import('../src/app.ts');
const { closeDb, database } = await import('../src/db.ts');
const { Hub } = await import('../src/events.ts');
const { openApp, replaceOpener } = await import('../src/lib/open.ts');
const say = await import('../src/setup/messages.ts');
const { hqSetup } = await import('../src/setup/wire.ts');

const TOKEN = 'c'.repeat(64);
fs.mkdirSync(DATA, { recursive: true });

const app = () => {
  const setup = hqSetup({ restart: () => undefined, changed: () => undefined });
  return createApp({ token: TOKEN, hub: new Hub(), chatsCan: () => ({ run: false, reason: '' }), setup });
};

async function call(method: 'GET' | 'POST', url: string, headers: Record<string, string> = {}, body = '{}') {
  const response = await app().request(url, {
    method,
    headers: {
      host: '127.0.0.1:47821',
      authorization: `Bearer ${TOKEN}`,
      ...(method === 'POST' ? { 'x-hq': '1', 'content-type': 'application/json' } : {}),
      ...headers,
    },
    ...(method === 'POST' ? { body } : {}),
  });
  return { status: response.status, body: (await response.json()) as any };
}

const audited = (): string[] => (database().prepare('SELECT action FROM audit').all() as Array<{ action: string }>).map((row) => row.action);

beforeEach(() => {
  closeDb();
  emptyHome();
  replaceOpener(null);
});
after(() => closeDb());

describe('the buttons that open an app', () => {
  it('opens a page in Chrome by its name only, never an address from the request', async () => {
    const pages: Array<string | undefined> = [];
    replaceOpener(async (which, _hidden, page) => {
      assert.equal(which, 'Google Chrome');
      pages.push(page);
      return true;
    });
    for (const page of ['extension', 'gmail', 'linkedin', 'portal', 'https://example.org/', 'constructor', 7, null]) {
      assert.deepEqual(await call('POST', '/api/setup/chrome', {}, JSON.stringify({ page })), { status: 200, body: { shown: true } });
    }
    assert.deepEqual(pages.slice(0, 3), ['https://chromewebstore.google.com/detail/claude/fcoeoabgfenejglbffodgkkbkcdhcgfn', 'https://mail.google.com/', 'https://www.linkedin.com/']);
    assert.match(String(pages[3]), /^https:\/\//);
    assert.deepEqual(pages.slice(4), [undefined, undefined, undefined, undefined]);
  });

  for (const [url, name, before] of [
    ['/api/setup/chrome', 'Google Chrome', () => undefined],
    ['/api/engine/show', 'Claude', () => writeSettings(madeUp())],
  ] as const) {
    it(`${url} says whether ${name} opened, and takes nothing from the request`, async () => {
      before();
      const opened: Array<[string, boolean]> = [];
      let works = true;
      replaceOpener(async (which, hidden) => {
        opened.push([which, hidden]);
        return works;
      });
      let answer = await call('POST', url, {}, '{"app":"Calculator","args":["-n"]}');
      assert.deepEqual(answer, { status: 200, body: { shown: true } });
      works = false;
      answer = await call('POST', url, {}, 'not even JSON');
      assert.deepEqual(answer, { status: 200, body: { shown: false } });
      assert.deepEqual(opened, [[name, false], [name, false]]);
      assert.ok(audited().includes(url === '/api/setup/chrome' ? 'setup.chrome' : 'engine.show'));
    });

    it(`${url} is refused without the token, from another origin, or without X-HQ`, async () => {
      before();
      let calls = 0;
      replaceOpener(async () => {
        calls += 1;
        return true;
      });
      assert.equal((await call('POST', url, { authorization: '' })).status, 401);
      assert.equal((await call('POST', url, { authorization: 'Bearer wrong' })).status, 401);
      assert.equal((await call('POST', url, { origin: 'https://evil.example' })).status, 403);
      assert.equal((await call('POST', url, { host: 'evil.example' })).status, 403);
      assert.equal((await call('POST', url, { 'x-hq': '0' })).status, 403);
      assert.equal(calls, 0);
    });
  }

  it('the real opener refuses in a test', async () => {
    await assert.rejects(openApp('Claude'), /opens no app in a test/);
    await assert.rejects(openApp('Google Chrome', { hidden: true }), /opens no app in a test/);
  });
});

describe('the app while setup is needed', () => {
  it('refuses the other requests and answers Health and the badge without reading a folder', async () => {
    for (const [method, url] of [['GET', '/api/home'], ['GET', '/api/outreach'], ['GET', '/api/tasks'], ['GET', '/api/chats'], ['POST', '/api/engine/start']] as const) {
      const answer = await call(method, url);
      assert.equal(answer.status, 409, url);
      assert.equal(answer.body.error.message, say.SETUP_NEEDED);
    }
    const health = await call('GET', '/api/health');
    assert.deepEqual(health.body.sources.map((s: any) => [s.id, s.message]), [['setup', say.SETUP_NEEDED]]);
    assert.equal((await call('POST', '/api/health/recheck')).body.sources[0].id, 'setup');
    const badge = await call('GET', '/api/badge');
    assert.deepEqual([badge.status, badge.body.needs, badge.body.forms], [200, 0, []]);
    assert.equal((await call('GET', '/api/meta')).status, 200);
    assert.equal((await call('GET', '/api/setup')).body.state, 'needed');
    assert.ok(!fs.existsSync(OUTREACH));
    assert.deepEqual(snapshot(HOME), {});
  });

  it('keeps the ordinary 404 for a request HQ does not have', async () => {
    writeSettings(madeUp());
    assert.equal((await call('POST', '/api/setup/nothing')).status, 404);
  });
});
