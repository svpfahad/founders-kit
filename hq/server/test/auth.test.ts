import { HOME_COPY } from './helpers/env-copy.ts';
import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { writeFeed } from './helpers/feed.ts';
import { APP_ACCOUNT_REL, STAGE02_REL } from './helpers/paths.ts';

// A small web folder to serve, and a file next to it that must never be served.
const webRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-test-web-'));
const webDist = path.join(webRoot, 'dist');
fs.mkdirSync(path.join(webDist, 'assets'), { recursive: true });
fs.writeFileSync(path.join(webDist, 'index.html'), '<!doctype html><title>HQ test page</title>');
fs.writeFileSync(path.join(webDist, 'assets', 'app.js'), 'console.log("app");');
fs.writeFileSync(path.join(webDist, 'notes.exe'), 'not served');
fs.writeFileSync(path.join(webRoot, 'outside-secret.txt'), 'OUTSIDE-SECRET');
process.env.HQ_WEB_DIST = webDist;
process.on('exit', () => fs.rmSync(webRoot, { recursive: true, force: true }));

// A brief that is not a PDF, and a chat with no transcript.
fs.writeFileSync(path.join(HOME_COPY, STAGE02_REL, 'interviews', 'briefs', '2031-04-01-fake-brief.pdf'), 'this is not a pdf, just text');
fs.writeFileSync(
  path.join(HOME_COPY, APP_ACCOUNT_REL, 'local_77777777-aaaa-4bbb-8ccc-000000000007.json'),
  JSON.stringify({ sessionId: 'local_77777777-aaaa-4bbb-8ccc-000000000007', cliSessionId: '', title: 'No transcript', cwd: '/usr', createdAt: 1, lastActivityAt: 2 }),
);

// The notes of the autopilot age by the clock: a feed keeps these tests the same on any day.
writeFeed(HOME_COPY);

const { createApp } = await import('../src/app.ts');
const { Hub } = await import('../src/events.ts');
const { must } = await import('./helpers/util.ts');

const TOKEN = 'a'.repeat(64);
const HOST = '127.0.0.1:47821';
const app = createApp({ token: TOKEN, hub: new Hub(), chatsCan: () => ({ run: false, reason: 'x' }) });

interface Options {
  method?: string;
  headers?: Record<string, string | undefined>;
  body?: string;
  /** Leave out the token. */
  anonymous?: boolean;
  /** Leave out the Host header. */
  noHost?: boolean;
  /** Leave out X-HQ and the JSON content type on a change request. */
  bare?: boolean;
}

async function call(pathname: string, options: Options = {}): Promise<Response> {
  const method = options.method ?? 'GET';
  const headers: Record<string, string> = {};
  if (!options.noHost) headers.host = HOST;
  if (!options.anonymous) headers.authorization = `Bearer ${TOKEN}`;
  if (method !== 'GET' && !options.bare) {
    headers['x-hq'] = '1';
    headers['content-type'] = 'application/json';
  }
  for (const [name, value] of Object.entries(options.headers ?? {})) {
    if (value === undefined) delete headers[name.toLowerCase()];
    else headers[name.toLowerCase()] = value;
  }
  return await app.request(pathname, { method, headers, body: options.body });
}

async function json<T = Record<string, unknown>>(res: Response): Promise<T> {
  return (await res.json()) as T;
}

interface ApiError {
  error: { code: string; message: string };
}

describe('the token', () => {
  it('refuses a request with no token', async () => {
    const res = await call('/api/health', { anonymous: true });
    assert.equal(res.status, 401);
    assert.equal((await json<ApiError>(res)).error.code, 'not_signed_in');
  });

  it('refuses a wrong token, a token of the wrong length, and an empty one', async () => {
    for (const bad of ['b'.repeat(64), 'a'.repeat(63), 'a'.repeat(65), '', 'null']) {
      const res = await call('/api/health', { anonymous: true, headers: { authorization: `Bearer ${bad}` } });
      assert.equal(res.status, 401, `Bearer "${bad}"`);
    }
  });

  it('refuses other kinds of authorization and the token in the address', async () => {
    assert.equal((await call('/api/health', { anonymous: true, headers: { authorization: `Basic ${TOKEN}` } })).status, 401);
    assert.equal((await call('/api/health', { anonymous: true, headers: { authorization: TOKEN } })).status, 401);
    assert.equal((await call(`/api/health?token=${TOKEN}`, { anonymous: true })).status, 401);
  });

  it('accepts the token as a Bearer header', async () => {
    const res = await call('/api/health');
    assert.equal(res.status, 200);
    assert.equal((await json<{ version: string }>(res)).version, '0.2.0');
  });

  it('accepts the token in the session cookie', async () => {
    const res = await call('/api/health', { anonymous: true, headers: { cookie: `hq_session=${TOKEN}` } });
    assert.equal(res.status, 200);
  });

  it('refuses a wrong cookie, and a cookie with another name', async () => {
    assert.equal((await call('/api/health', { anonymous: true, headers: { cookie: `hq_session=${'b'.repeat(64)}` } })).status, 401);
    assert.equal((await call('/api/health', { anonymous: true, headers: { cookie: `session=${TOKEN}` } })).status, 401);
  });

  it('asks for the token on every kind of path, the screens as well', async () => {
    for (const p of ['/', '/index.html', '/assets/app.js', '/api/home', '/api/briefs/2031-03-04-whitfield-brief', '/api/events', '/nothing']) {
      assert.equal((await call(p, { anonymous: true })).status, 401, p);
    }
  });
});

describe('the Host header', () => {
  it('refuses another host name, another port, no port, and no Host header', async () => {
    for (const host of ['evil.example:47821', '127.0.0.1:1234', '127.0.0.1', 'localhost', 'evil.example', '127.0.0.1:47821.evil.example', '[::1]:47821', '']) {
      const res = await call('/api/health', { headers: { host } });
      assert.equal(res.status, 403, `Host "${host}"`);
      assert.equal((await json<ApiError>(res)).error.code, 'wrong_host');
    }
    assert.equal((await call('/api/health', { noHost: true })).status, 403);
  });

  it('accepts 127.0.0.1 and localhost with the port', async () => {
    assert.equal((await call('/api/health', { headers: { host: '127.0.0.1:47821' } })).status, 200);
    assert.equal((await call('/api/health', { headers: { host: 'localhost:47821' } })).status, 200);
  });

  it('checks the Host before the token', async () => {
    const res = await call('/api/health', { anonymous: true, headers: { host: 'evil.example:47821' } });
    assert.equal(res.status, 403);
  });
});

describe('the Origin and Sec-Fetch-Site headers', () => {
  it('refuses another origin', async () => {
    for (const origin of ['https://evil.example', 'http://evil.example', 'null', 'https://127.0.0.1:47821', 'http://127.0.0.1:1234', 'http://127.0.0.1:47821.evil.example']) {
      const res = await call('/api/health', { headers: { origin } });
      assert.equal(res.status, 403, `Origin ${origin}`);
      assert.equal((await json<ApiError>(res)).error.code, 'wrong_origin');
    }
  });

  it('accepts the origin of HQ itself', async () => {
    assert.equal((await call('/api/health', { headers: { origin: 'http://127.0.0.1:47821' } })).status, 200);
    assert.equal((await call('/api/health', { headers: { origin: 'http://localhost:47821' } })).status, 200);
  });

  it('refuses a request the browser says is from another site', async () => {
    for (const site of ['cross-site', 'same-site', 'nonsense', '']) {
      const res = await call('/api/health', { headers: { 'sec-fetch-site': site } });
      assert.equal(res.status, 403, `Sec-Fetch-Site "${site}"`);
      assert.equal((await json<ApiError>(res)).error.code, 'wrong_site');
    }
  });

  it('accepts same-origin and none', async () => {
    assert.equal((await call('/api/health', { headers: { 'sec-fetch-site': 'same-origin' } })).status, 200);
    assert.equal((await call('/api/health', { headers: { 'sec-fetch-site': 'none' } })).status, 200);
  });

  it('refuses a pre-flight request from another site and gives it no CORS headers', async () => {
    const res = await call('/api/settings', {
      method: 'OPTIONS',
      bare: true,
      headers: { origin: 'https://evil.example', 'access-control-request-method': 'PUT' },
    });
    assert.equal(res.status, 403);
    assert.equal(res.headers.get('access-control-allow-origin'), null);
  });
});

describe('requests that change something', () => {
  it('need the header X-HQ: 1', async () => {
    for (const x of [undefined, '0', 'true', '']) {
      const res = await call('/api/health/recheck', { method: 'POST', body: '{}', headers: { 'x-hq': x } });
      assert.equal(res.status, 403, `X-HQ ${x}`);
      assert.equal((await json<ApiError>(res)).error.code, 'missing_header');
    }
  });

  it('need a JSON content type', async () => {
    for (const type of ['text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data; boundary=x', undefined]) {
      const res = await call('/api/health/recheck', { method: 'POST', body: '{}', headers: { 'content-type': type } });
      assert.equal(res.status, 415, `Content-Type ${type}`);
      assert.equal((await json<ApiError>(res)).error.code, 'wrong_type');
    }
  });

  it('accept JSON with a charset', async () => {
    const res = await call('/api/health/recheck', { method: 'POST', body: '{}', headers: { 'content-type': 'application/json; charset=utf-8' } });
    assert.equal(res.status, 200);
  });

  it('are checked for PUT and DELETE as well', async () => {
    assert.equal((await call('/api/settings', { method: 'PUT', body: '{"shortcut":"none"}', headers: { 'x-hq': undefined } })).status, 403);
    assert.equal((await call('/api/settings', { method: 'DELETE', body: '{}', headers: { 'x-hq': undefined } })).status, 403);
    assert.equal((await call('/api/settings', { method: 'PUT', body: '{"shortcut":"none"}', headers: { 'content-type': 'text/plain' } })).status, 415);
  });

  it('are refused for a person who is not signed in before the header is looked at', async () => {
    const res = await call('/api/health/recheck', { method: 'POST', anonymous: true, bare: true, body: '{}' });
    assert.equal(res.status, 401);
  });

  it('are never started by the engine route when the guard says no', async () => {
    // POST /api/engine/start would open the real Claude app: only the refusals are tried here.
    assert.equal((await call('/api/engine/start', { method: 'POST', anonymous: true })).status, 401);
    assert.equal((await call('/api/engine/start', { method: 'POST', headers: { 'x-hq': undefined } })).status, 403);
    assert.equal((await call('/api/engine/start', { method: 'POST', headers: { host: 'evil.example:47821' } })).status, 403);
    // POST /api/engine/show would bring the real Claude app to the front: refusals only.
    assert.equal((await call('/api/engine/show', { method: 'POST', anonymous: true })).status, 401);
    assert.equal((await call('/api/engine/show', { method: 'POST', headers: { 'x-hq': undefined } })).status, 403);
    assert.equal((await call('/api/engine/show', { method: 'POST', headers: { host: 'evil.example:47821' } })).status, 403);
    assert.equal((await call('/api/engine/show', { method: 'POST', headers: { origin: 'https://evil.example' } })).status, 403);
    assert.equal((await call('/api/engine/show', { method: 'POST', headers: { 'sec-fetch-site': 'cross-site' } })).status, 403);
    assert.equal((await call('/api/engine/show', { method: 'POST', headers: { 'content-type': 'text/plain' } })).status, 415);
    assert.equal((await call('/api/engine/show', { method: 'GET' })).status, 404);
  });

  it('answer a correct POST to /api/health/recheck with the health data', async () => {
    const res = await call('/api/health/recheck', { method: 'POST', body: '{}' });
    assert.equal(res.status, 200);
    const body = await json<{ sources: unknown[]; engine: { state: string }; settings: unknown }>(res);
    assert.ok(body.sources.length >= 10);
    // The app uses the real clock: the fixture's last run is old by now, so the autopilot may be late.
    assert.ok(['running', 'late'].includes(body.engine.state), body.engine.state);
  });

  it('refuse a body over 3 MB', async () => {
    const res = await call('/api/settings', { method: 'PUT', body: JSON.stringify({ shortcut: 'none', pad: 'x'.repeat(3.2 * 1024 * 1024) }) });
    assert.equal(res.status, 413);
    assert.equal((await json<ApiError>(res)).error.code, 'too_large');
  });
});

describe('briefs', () => {
  it('serves the web page of a brief in a locked frame: no origin, no HQ, no network', async () => {
    const res = await call('/api/briefs/2031-03-04-whitfield-brief');
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'text/html; charset=utf-8');
    const text = await res.text();
    assert.match(text, /Good morning, Professor/);
    const policy = (res.headers.get('content-security-policy') ?? '').split('; ');
    // Its words come from the open web. With allow-same-origin a script in it could act as HQ.
    assert.deepEqual(policy.filter((line) => line.startsWith('sandbox')), ['sandbox allow-scripts']);
    assert.ok(policy.includes("default-src 'none'"));
    // One script only, the builder's, which is the one in the page. Another could send the brief out over WebRTC.
    const script = createHash('sha256').update(must(/<script>([^]*)<\/script>/.exec(text)?.[1])).digest('base64');
    assert.deepEqual(policy.filter((line) => line.startsWith('script-src')), [`script-src 'sha256-${script}'`]);
    assert.ok(policy.includes("form-action 'none'"));
    assert.ok(policy.includes("base-uri 'none'"));
    assert.ok(policy.includes("frame-ancestors 'self'"));
    assert.ok(!policy.some((line) => line.startsWith('connect-src') || line.startsWith('img-src')));
    assert.equal(res.headers.get('x-frame-options'), 'SAMEORIGIN');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('cache-control'), 'no-store');
  });

  it('lets a web page run nothing when the script of the builder is not there', async () => {
    const script = path.join(HOME_COPY, STAGE02_REL, 'interviews', 'prep-kit', 'page.js');
    fs.renameSync(script, `${script}.away`);
    try {
      const res = await call('/api/briefs/2031-03-04-whitfield-brief');
      assert.equal(res.status, 200);
      assert.match(res.headers.get('content-security-policy') ?? '', /; script-src 'none'; /);
    } finally {
      fs.renameSync(`${script}.away`, script);
    }
  });

  it('shows no empty page, and follows a link only to another brief in the folder', async () => {
    const folder = path.join(HOME_COPY, STAGE02_REL, 'interviews', 'briefs');
    const add = (name: string, to: string) => fs.symlinkSync(to, path.join(folder, name));
    fs.writeFileSync(path.join(folder, '2031-04-02-empty-brief.html'), '');
    add('2031-04-03-inside-brief.html', '2031-03-04-whitfield-brief.html');
    add('2031-04-04-outside-brief.html', path.join(HOME_COPY, STAGE02_REL, 'autopilot-state.md'));
    add('2031-04-05-outside-brief.pdf', path.join(HOME_COPY, STAGE02_REL, 'autopilot-state.md'));
    try {
      const status = async (id: string) => (await call(`/api/briefs/${id}`)).status;
      assert.equal(await status('2031-04-02-empty-brief'), 404);
      assert.equal(await status('2031-04-03-inside-brief'), 200);
      assert.equal(await status('2031-04-04-outside-brief'), 404);
      assert.equal(await status('2031-04-05-outside-brief'), 404);
    } finally {
      for (const name of fs.readdirSync(folder)) if (/^2031-04-0[2-5]-/.test(name)) fs.unlinkSync(path.join(folder, name));
    }
  });

  it('takes no request from a page without an origin', async () => {
    for (const p of ['/api/home', '/api/briefs/2031-03-04-whitfield-brief']) {
      assert.notEqual((await call(p, { headers: { origin: 'null' } })).status, 200, p);
    }
  });

  it('serves a PDF by its id when there is no web page, with its own strict policy', async () => {
    const res = await call('/api/briefs/2031-03-05-okafor-brief');
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'application/pdf');
    assert.match(res.headers.get('content-disposition') ?? '', /^inline; filename="2031-03-05-okafor-brief\.pdf"$/);
    assert.equal(res.headers.get('content-security-policy'), "default-src 'none'; frame-ancestors 'self'");
    // HQ's own page shows it in a frame. Everything else HQ answers with stays out of every frame.
    assert.equal(res.headers.get('x-frame-options'), 'SAMEORIGIN');
    const bytes = Buffer.from(await res.arrayBuffer());
    assert.equal(bytes.subarray(0, 5).toString('latin1'), '%PDF-');
  });

  it('answers 404 for an id that is not in the briefs folder', async () => {
    for (const id of ['nothing', 'all-calls', '2031-03-04-whitfield-brief.pdf', '2031-03-04-whitfield-brief.html', '2031-03-10%20horak%20brief', '']) {
      const res = await call(`/api/briefs/${id}`);
      assert.equal(res.status, 404, id);
    }
  });

  it('never gives a file for an id that names a path', async () => {
    const attempts = [
      '..%2F..%2F..%2F..%2Fetc%2Fpasswd',
      '..%2fautopilot-state.md',
      '%2e%2e%2f%2e%2e%2fautopilot-state.md',
      '..%5C..%5Cautopilot-state.md',
      '%2Fetc%2Fpasswd',
      '2031-03-04-whitfield-brief%2F..%2F..%2Fautopilot-state.md',
      '2031-03-04-whitfield-brief%00.html',
      '....//....//etc/passwd',
    ];
    for (const id of attempts) {
      const res = await call(`/api/briefs/${id}`);
      const text = await res.text();
      assert.notEqual(res.status, 200, id);
      assert.ok(!/root:|Autopilot state|%PDF|Good morning/.test(text), id);
    }
  });

  it('never gives a file for a raw path with ".." in it', async () => {
    for (const p of ['/api/briefs/../../autopilot-state.md', '/api/briefs/%2e%2e/%2e%2e/x']) {
      const res = await call(p);
      assert.notEqual(res.headers.get('content-type'), 'application/pdf', p);
      assert.ok(!(await res.text()).includes('Autopilot state'), p);
    }
  });

  it('says 415 and does not show the content of a file that is not a PDF', async () => {
    const res = await call('/api/briefs/2031-04-01-fake-brief');
    assert.equal(res.status, 415);
    const text = await res.text();
    assert.equal(JSON.parse(text).error.code, 'not_pdf');
    assert.ok(!text.includes('just text'));
  });
});

describe('task instructions', () => {
  it('answers 404 for a task that is not in the timetable', async () => {
    const res = await call('/api/tasks/nothing/instructions');
    assert.equal(res.status, 404);
    assert.equal((await json<ApiError>(res)).error.code, 'no_task');
  });

  it('never reads a file for an id that names a path', async () => {
    for (const id of ['..%2F..%2Fevil', '..%2F..%2F..%2F..%2Fetc%2Fpasswd', '%2e%2e%2f%2e%2e%2fevil', '..', '.', 'stage02-autopilot%2F..%2Fmorning-list']) {
      const res = await call(`/api/tasks/${id}/instructions`);
      assert.equal(res.status, 404, id);
    }
  });

  it('gives the instructions of a task that is in the timetable', async () => {
    const res = await call('/api/tasks/stage02-autopilot/instructions');
    assert.equal(res.status, 200);
    const body = await json<{ id: string; text: string; path: string }>(res);
    assert.equal(body.id, 'stage02-autopilot');
    assert.match(body.text, /Outreach autopilot/);
    assert.equal(body.path, '~/.claude/scheduled-tasks/stage02-autopilot/SKILL.md');
  });

  it('says in plain words when the instructions file is missing', async () => {
    const res = await call('/api/tasks/manual-only/instructions');
    assert.equal(res.status, 500);
    const body = await json<ApiError>(res);
    assert.equal(body.error.code, 'source');
    assert.equal(body.error.message, 'SKILL.md was not found.');
  });
});

describe('the screens own files', () => {
  it('serves the page and a script', async () => {
    const page = await call('/');
    assert.equal(page.status, 200);
    assert.equal(page.headers.get('content-type'), 'text/html; charset=utf-8');
    assert.equal(page.headers.get('cache-control'), 'no-cache');
    assert.match(await page.text(), /HQ test page/);
    const js = await call('/assets/app.js');
    assert.equal(js.status, 200);
    assert.equal(js.headers.get('content-type'), 'text/javascript; charset=utf-8');
    assert.equal(js.headers.get('cache-control'), 'private, max-age=31536000, immutable');
  });

  it('answers 404 for a file that is not there or a type HQ does not serve', async () => {
    assert.equal((await call('/missing.js')).status, 404);
    assert.equal((await call('/notes.exe')).status, 404);
    assert.equal((await call('/assets')).status, 404);
  });

  it('never gives a file from outside the screens folder', async () => {
    const attempts = [
      '/../outside-secret.txt',
      '/..%2foutside-secret.txt',
      '/%2e%2e/outside-secret.txt',
      '/%2e%2e%2foutside-secret.txt',
      '/assets/../../outside-secret.txt',
      '/assets/..%2f..%2foutside-secret.txt',
      '/assets/%2e%2e/%2e%2e/outside-secret.txt',
      '/..%5coutside-secret.txt',
      '/%252e%252e/outside-secret.txt',
      '/....//outside-secret.txt',
      `/${encodeURIComponent(path.join(webRoot, 'outside-secret.txt'))}`,
      '/..%2f..%2f..%2f..%2f..%2fetc%2fpasswd',
      '/%00',
      '/index.html%00.txt',
      '/%E0%A4%A',
    ];
    for (const p of attempts) {
      const res = await call(p);
      const text = await res.text();
      assert.notEqual(res.status, 200, p);
      assert.ok(!text.includes('OUTSIDE-SECRET') && !text.includes('root:'), p);
    }
  });

  it('refuses a path with an encoded slash and ".." with 403', async () => {
    assert.equal((await call('/..%2foutside-secret.txt')).status, 403);
    assert.equal((await call('/assets/..%2f..%2foutside-secret.txt')).status, 403);
  });
});

describe('headers on every response', () => {
  const cases: Array<[string, () => Promise<Response>]> = [
    ['200 data', () => call('/api/health')],
    ['200 page', () => call('/')],
    ['200 script', () => call('/assets/app.js')],
    ['401', () => call('/api/health', { anonymous: true })],
    ['403 host', () => call('/api/health', { headers: { host: 'evil.example:47821' } })],
    ['403 origin', () => call('/api/health', { headers: { origin: 'https://evil.example' } })],
    ['404 api', () => call('/api/nothing')],
    ['404 file', () => call('/missing.js')],
    ['415', () => call('/api/health/recheck', { method: 'POST', headers: { 'content-type': 'text/plain' } })],
    ['409', () => call('/api/chats', { method: 'POST', body: '{}' })],
    ['500', () => call('/api/tasks/manual-only/instructions')],
  ];

  for (const [name, make] of cases) {
    it(`carries the security headers on a ${name} response`, async () => {
      const res = await make();
      const csp = res.headers.get('content-security-policy') ?? '';
      assert.ok(csp.includes("default-src"), 'Content-Security-Policy');
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(res.headers.get('x-frame-options'), 'DENY');
      assert.equal(res.headers.get('referrer-policy'), 'no-referrer');
      assert.equal(res.headers.get('access-control-allow-origin'), null);
      assert.equal(res.headers.get('access-control-allow-credentials'), null);
    });
  }

  it('uses a policy that allows only its own scripts and no framing', async () => {
    const csp = must((await call('/api/health')).headers.get('content-security-policy'));
    assert.match(csp, /default-src 'self'/);
    assert.match(csp, /script-src 'self'/);
    assert.match(csp, /frame-ancestors 'none'/);
    assert.match(csp, /object-src 'self'/);
    assert.ok(!/\*|https?:|data:.*object|unsafe/.test(csp.replace("img-src 'self' data:", '')), csp);
    assert.ok(!csp.includes('unsafe-inline') && !csp.includes('unsafe-eval'));
  });

  it('does not cache data', async () => {
    assert.equal((await call('/api/home')).headers.get('cache-control'), 'no-store');
  });
});

describe('the developer sign-in', () => {
  it('does not exist unless HQ_DEV=1: no cookie is given, with or without a code', async () => {
    const code = (app as unknown as { newDevCode: () => string }).newDevCode();
    for (const anonymous of [true, false]) {
      const res = await call(`/dev/login?code=${code}`, { anonymous });
      assert.notEqual(res.status, 200);
      assert.notEqual(res.status, 302);
      assert.equal(res.headers.get('set-cookie'), null);
    }
    assert.equal((await call(`/dev/login?code=${code}`)).status, 404);
    assert.equal((await call(`/dev/login?code=${code}`, { anonymous: true })).status, 401);
  });
});

describe('settings', () => {
  const put = (body: string) => call('/api/settings', { method: 'PUT', body });

  it('saves a shortcut that is on the list and answers with the health data', async () => {
    const res = await put('{"shortcut":"none"}');
    assert.equal(res.status, 200);
    assert.equal((await json<{ settings: { shortcut: string } }>(res)).settings.shortcut, 'none');
    const again = await json<{ settings: { shortcut: string } }>(await call('/api/health'));
    assert.equal(again.settings.shortcut, 'none');
  });

  it('saves the on-off settings', async () => {
    const res = await put('{"bannerNeedsYou":false,"openAtLogin":false}');
    assert.equal(res.status, 200);
    const settings = (await json<{ settings: Record<string, unknown> }>(res)).settings;
    assert.equal(settings.bannerNeedsYou, false);
    assert.equal(settings.openAtLogin, false);
    assert.equal(settings.bannerBeforeCall, true);
  });

  it('saves the appearance, and rejects one that is not on the list', async () => {
    for (const appearance of ['light', 'dark', 'auto']) {
      const res = await put(JSON.stringify({ appearance }));
      assert.equal(res.status, 200);
      assert.equal((await json<{ settings: { appearance: string } }>(res)).settings.appearance, appearance);
    }
    for (const appearance of ['Dark', 'sepia', '', 1, null]) {
      const res = await put(JSON.stringify({ appearance }));
      assert.equal(res.status, 400, JSON.stringify(appearance));
    }
    assert.equal((await json<{ settings: { appearance: string } }>(await call('/api/health'))).settings.appearance, 'auto');
  });

  it('rejects a shortcut that is not on the list', async () => {
    for (const shortcut of ['rm -rf', 'cmd+q', '', 'NONE', 5, null, ['none']]) {
      const res = await put(JSON.stringify({ shortcut }));
      assert.equal(res.status, 400, JSON.stringify(shortcut));
      assert.equal((await json<ApiError>(res)).error.code, 'nothing_to_save');
    }
  });

  it('rejects unknown keys, wrong kinds of value, an empty body and text that is not JSON', async () => {
    for (const body of ['{"evil":true}', '{"bannerNeedsYou":"yes"}', '{"openAtLogin":1}', '{}', 'not json', '[]', 'null', '"none"']) {
      const res = await put(body);
      assert.equal(res.status, 400, body);
    }
  });

  it('keeps the shortcut it had after a rejected change', async () => {
    await put('{"shortcut":"ctrl+alt+h"}');
    await put('{"shortcut":"rm -rf"}');
    const settings = (await json<{ settings: { shortcut: string } }>(await call('/api/health'))).settings;
    assert.equal(settings.shortcut, 'ctrl+alt+h');
  });

  it('saves known keys and drops unknown ones sent with them', async () => {
    const res = await put('{"shortcut":"cmd+shift+h","evil":"x"}');
    assert.equal(res.status, 200);
    const settings = (await json<{ settings: Record<string, unknown> }>(res)).settings;
    assert.equal(settings.shortcut, 'cmd+shift+h');
    assert.ok(!('evil' in settings));
  });
});

describe('ticking off a need', () => {
  const tick = (id: string) => call(`/api/needs/${encodeURIComponent(id)}/tick`, { method: 'POST', body: '{}' });
  const needs = async () => (await json<{ needs: Array<{ id: string; kind: string; canTick: boolean }> }>(await call('/api/home'))).needs;

  it('hides a need the autopilot wrote and answers with the home data', async () => {
    const before = await needs();
    const target = must(before.find((n) => n.kind === 'decide' && n.canTick));
    const res = await tick(target.id);
    assert.equal(res.status, 200);
    const home = await json<{ needs: Array<{ id: string }> }>(res);
    assert.ok(!home.needs.some((n) => n.id === target.id));
    assert.equal(home.needs.length, before.length - 1);
    assert.ok(!(await needs()).some((n) => n.id === target.id));
  });

  it('says 404 for a need that is already gone or never was', async () => {
    const gone = must((await needs()).find((n) => n.canTick));
    assert.equal((await tick(gone.id)).status, 200);
    const second = await tick(gone.id);
    assert.equal(second.status, 404);
    assert.equal((await json<ApiError>(second)).error.code, 'no_need');
    assert.equal((await tick('does-not-exist')).status, 404);
    assert.equal((await tick('../../x')).status, 404);
  });

  it('ticks a portal need off, and keeps it off', async () => {
    assert.ok((await needs()).some((n) => n.id === 'portal-07'));
    const res = await tick('portal-07');
    assert.equal(res.status, 200);
    assert.ok(!(await needs()).some((n) => n.id === 'portal-07'));
  });

  it('answers a yes or no for a need only when the autopilot takes controls, and only for a decide need', async () => {
    const answer = (id: string, body: string) => call(`/api/needs/${id}/answer`, { method: 'POST', body });
    assert.equal((await answer('does-not-exist', '{"answer":"yes"}')).status, 404);
    const res = await answer('engine-stopped', '{"answer":"yes"}');
    assert.equal(res.status, 404, 'the engine runs here, so there is no such need');
    const portal = must((await needs()).find((n) => n.kind === 'portal'));
    assert.equal((await answer(portal.id, '{"answer":"yes"}')).status, 409);
    assert.equal((await json<ApiError>(await answer(portal.id, '{"answer":"yes"}'))).error.code, 'cannot_answer');
  });

  it('says 409 for an engine need', async () => {
    process.env.HQ_FAKE_ENGINE = 'stopped';
    try {
      const res = await tick('engine-stopped');
      assert.equal(res.status, 409);
      assert.equal((await json<ApiError>(res)).error.code, 'cannot_tick');
    } finally {
      process.env.HQ_FAKE_ENGINE = 'running';
    }
  });
});

describe('routes that were removed', () => {
  it('answer 404 for switching and starting a scheduled task, with a valid token', async () => {
    for (const route of ['/api/tasks/morning-list/switch', '/api/tasks/morning-list/run', '/api/tasks/stage02-autopilot/run']) {
      const res = await call(route, { method: 'POST', body: '{"enabled":true}' });
      assert.equal(res.status, 404, route);
      assert.equal((await json<ApiError>(res)).error.code, 'not_found');
    }
  });
});

describe('routes that are not switched on yet', () => {
  const routes: Array<[string, string, string]> = [
    ['POST', '/api/autopilot/pause', '{"mode":"hour"}'],
    ['POST', '/api/autopilot/resume', '{}'],
    ['POST', '/api/autopilot/channel', '{"id":"email","on":false}'],
    ['POST', '/api/autopilot/note', '{"text":"hello there"}'],
    ['POST', '/api/chats', '{"prompt":"hi","folder":"/usr","model":"sonnet","effort":"high","mode":"ask"}'],
    ['POST', '/api/chats/local_x/message', '{"text":"hi"}'],
    ['POST', '/api/chats/local_x/stop', '{}'],
    ['POST', '/api/chats/local_x/continue', '{}'],
    ['POST', '/api/chats/local_x/approval', '{}'],
    ['POST', '/api/chats/local_x/answer', '{}'],
    ['POST', '/api/chats/local_x/settings', '{}'],
  ];

  for (const [method, route, body] of routes) {
    it(`${method} ${route} answers 409 with a message`, async () => {
      const res = await call(route, { method, body });
      assert.equal(res.status, 409);
      const error = (await json<ApiError>(res)).error;
      assert.equal(error.code, 'not_ready');
      assert.ok(error.message.length > 10);
    });
  }

  it('does not write the control file while it is not switched on', async () => {
    const control = path.join(HOME_COPY, STAGE02_REL, 'dashboard-control.md');
    assert.equal(fs.existsSync(control), false);
  });
});

describe('reading routes', () => {
  it('answers /api/meta with the version and demo data', async () => {
    assert.deepEqual(await json(await call('/api/meta')), { version: '0.2.0', demo: true, windows: 0 });
  });

  it('answers each screen with its data', async () => {
    const home = await json<{ needs: unknown[]; calls: unknown[]; engine: { state: string } }>(await call('/api/home'));
    assert.ok(home.needs.length > 0);
    assert.equal(home.calls.length, 6);
    assert.ok(['running', 'late'].includes(home.engine.state), home.engine.state);
    const out = await json<{ channels: unknown[] }>(await call('/api/outreach'));
    assert.equal(out.channels.length, 3);
    assert.equal((await json<{ tasks: unknown[] }>(await call('/api/tasks'))).tasks.length, 5);
    const chats = await json<{ chats: unknown[]; can: unknown }>(await call('/api/chats'));
    assert.equal(chats.chats.length, 4);
    assert.deepEqual(chats.can, { run: false, reason: 'x' });
    const badge = await json<{ needs: number }>(await call('/api/badge'));
    assert.ok(badge.needs >= 1);
  });

  it('answers 404 for a chat that is not on this Mac, and for a path with ".." in it', async () => {
    const res = await call('/api/chats/local_nothing');
    assert.equal(res.status, 404);
    assert.equal((await json<ApiError>(res)).error.code, 'no_chat');
    assert.equal((await call('/api/chats/..%2F..%2Fetc%2Fpasswd')).status, 404);
  });

  it('shows a chat that has no transcript as view-only, in plain words', async () => {
    const res = await call('/api/chats/local_77777777-aaaa-4bbb-8ccc-000000000007');
    assert.equal(res.status, 200);
    const detail = await json<{ chat: { title: string }; messages: unknown[]; canWrite: boolean; readOnlyReason: string }>(res);
    assert.equal(detail.chat.title, 'No transcript');
    assert.deepEqual(detail.messages, []);
    assert.equal(detail.canWrite, false);
    assert.equal(detail.readOnlyReason, 'This chat has no transcript on this Mac yet.');
  });

  it('answers 404 for an unknown request under /api', async () => {
    const res = await call('/api/nothing');
    assert.equal(res.status, 404);
    assert.equal((await json<ApiError>(res)).error.code, 'not_found');
  });
});

describe('GET /api/hello', () => {
  const NONCE = 'ab12'.repeat(8); // 32 lower-case hex characters
  const hello = (query: string, options: Options = {}) => call(`/api/hello${query}`, { anonymous: true, ...options });
  const expected = (nonce: string) => createHmac('sha256', TOKEN).update(`hq-hello-v1:${nonce}`).digest('hex');

  it('answers without any token, with a keyed proof of the nonce', async () => {
    const res = await hello(`?nonce=${NONCE}`);
    assert.equal(res.status, 200);
    const body = await json<{ proof: string }>(res);
    assert.deepEqual(Object.keys(body), ['proof']);
    assert.equal(body.proof, expected(NONCE));
    assert.match(body.proof, /^[a-f0-9]{64}$/);
    assert.ok(!JSON.stringify(body).includes(TOKEN));
  });

  it('gives the same answer with a token as without', async () => {
    const res = await hello(`?nonce=${NONCE}`, { anonymous: false });
    assert.equal((await json<{ proof: string }>(res)).proof, expected(NONCE));
  });

  it('gives a different proof for a different nonce, and the same proof for the same nonce', async () => {
    const other = 'cd34'.repeat(8);
    const a = (await json<{ proof: string }>(await hello(`?nonce=${NONCE}`))).proof;
    const b = (await json<{ proof: string }>(await hello(`?nonce=${other}`))).proof;
    const again = (await json<{ proof: string }>(await hello(`?nonce=${NONCE}`))).proof;
    assert.notEqual(a, b);
    assert.equal(a, again);
  });

  it('accepts nonces of 32 to 128 hex characters', async () => {
    for (const length of [32, 64, 128]) {
      const nonce = 'f'.repeat(length);
      assert.equal((await json<{ proof: string }>(await hello(`?nonce=${nonce}`))).proof, expected(nonce));
    }
  });

  it('answers 400 for a missing or badly formed nonce', async () => {
    const bad = ['', '?nonce=', '?nonce=abc', `?nonce=${'a'.repeat(31)}`, `?nonce=${'a'.repeat(129)}`, `?nonce=${'A'.repeat(32)}`, `?nonce=${'g'.repeat(32)}`, `?nonce=${'a'.repeat(31)}%20`, `?nonce=${'a'.repeat(32)}%0a`, '?other=1'];
    for (const query of bad) {
      const res = await hello(query);
      assert.equal(res.status, 400, query);
      assert.equal((await json<ApiError>(res)).error.code, 'bad_request');
    }
  });

  it('is not a way round the token: every other /api route still answers 401 without it', async () => {
    for (const route of ['/api/meta', '/api/health', '/api/home', '/api/hello/', '/api/hello/x', '/api/helloo', '/api/events', '/api/briefs/x']) {
      assert.equal((await call(route, { anonymous: true })).status, 401, route);
    }
    assert.equal((await call('/api/hello', { method: 'POST', anonymous: true, bare: true })).status, 403);
  });

  it('is still refused for a wrong Host, a foreign Origin and a cross-site request', async () => {
    for (const host of ['evil.example:47821', '127.0.0.1:1234', '']) {
      assert.equal((await hello(`?nonce=${NONCE}`, { headers: { host } })).status, 403, host);
    }
    assert.equal((await hello(`?nonce=${NONCE}`, { noHost: true })).status, 403);
    assert.equal((await hello(`?nonce=${NONCE}`, { headers: { origin: 'https://evil.example' } })).status, 403);
    assert.equal((await hello(`?nonce=${NONCE}`, { headers: { 'sec-fetch-site': 'cross-site' } })).status, 403);
    assert.equal((await hello(`?nonce=${NONCE}`, { headers: { 'sec-fetch-site': 'same-site' } })).status, 403);
    assert.equal((await hello(`?nonce=${NONCE}`, { headers: { 'sec-fetch-site': 'same-origin' } })).status, 200);
    assert.equal((await hello(`?nonce=${NONCE}`, { headers: { origin: 'http://127.0.0.1:47821' } })).status, 200);
  });

  it('carries the security headers and no CORS header', async () => {
    const res = await hello(`?nonce=${NONCE}`);
    assert.ok((res.headers.get('content-security-policy') ?? '').includes('default-src'));
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('access-control-allow-origin'), null);
  });

  it('answers a request that carries a wrong token the same way (the token is not looked at)', async () => {
    const res = await hello(`?nonce=${NONCE}`, { headers: { authorization: `Bearer ${'b'.repeat(64)}` } });
    assert.equal(res.status, 200);
  });

  it('gives a proof that a server with another token cannot give', async () => {
    const other = createApp({ token: 'b'.repeat(64), hub: new Hub(), chatsCan: () => ({ run: false, reason: 'x' }) });
    const res = await other.request(`/api/hello?nonce=${NONCE}`, { headers: { host: HOST } });
    assert.notEqual((await json<{ proof: string }>(res)).proof, expected(NONCE));
  });
});
