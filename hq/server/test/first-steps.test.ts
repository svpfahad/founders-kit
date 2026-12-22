/** Until "Start sending" was pressed once, nothing but that button lets the autopilot send. */
import { HOME_COPY } from './helpers/env-copy.ts';
import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { writeFeed } from './helpers/feed.ts';
import { controlText, installControls } from './helpers/control.ts';

writeFeed(HOME_COPY);
installControls();

const { createApp } = await import('../src/app.ts');
const { Hub } = await import('../src/events.ts');
const { endPause, pauseAutopilot, resumeAutopilot } = await import('../src/control.ts');
const { getValue, setValue } = await import('../src/db.ts');

const SENTENCE = 'Finish the first steps on Home. "Start sending" is the last one.';
const TOKEN = 'd'.repeat(64);
const app = createApp({ token: TOKEN, hub: new Hub(), chatsCan: () => ({ run: false, reason: 'x' }) });
const LATER = () => new Date(Date.now() + 3 * 86_400_000);

async function call(path: string, body?: unknown): Promise<{ status: number; data: any }> {
  const method = body === undefined ? 'GET' : 'POST';
  const headers: Record<string, string> = { host: '127.0.0.1:47821', authorization: `Bearer ${TOKEN}` };
  if (method === 'POST') Object.assign(headers, { 'x-hq': '1', 'content-type': 'application/json' });
  const response = await app.request(path, { method, headers, ...(method === 'POST' ? { body: JSON.stringify(body) } : {}) });
  return { status: response.status, data: await response.json() };
}

const state = (): string => /^Autopilot: .*$/m.exec(controlText())?.[0] ?? '';
const HELD = 'Autopilot: PAUSED until the founder resumes';

describe('before "Start sending"', () => {
  beforeEach(() => {
    setValue('setup.progress', { accounts: false, started: true, closed: false, welcome: false, taskSeenAt: null });
    pauseAutopilot('open');
    setValue('setup.progress', { accounts: false, started: false, closed: false, welcome: false, taskSeenAt: null });
  });

  it('refuses to resume, with a plain sentence, and leaves the file paused', async () => {
    const answer = await call('/api/autopilot/resume', {});
    assert.equal(answer.status, 409);
    assert.equal(answer.data.error.message, SENTENCE);
    assert.equal(state(), HELD);
    assert.throws(() => resumeAutopilot(), /Finish the first steps on Home/);
    assert.equal(state(), HELD);
  });

  it('never gives a pause an end', async () => {
    assert.equal((await call('/api/autopilot/pause', { mode: 'hour' })).status, 200);
    assert.equal(state(), HELD);
    assert.equal(endPause(LATER()), false);
    assert.equal(state(), HELD);
  });

  it('lets no older timed pause start anything', async () => {
    const stored = getValue<any>('control', null);
    stored.paused = { until: '2026-01-01T10:00:00+03:00', askedAt: '2026-01-01T09:00:00+03:00' };
    setValue('control', stored);
    assert.equal(endPause(LATER()), false);
    const outreach = await call('/api/outreach');
    assert.notEqual(outreach.data.autopilot.paused, null);
    assert.equal(state(), HELD);
  });

  it('still switches a channel on and off, and stays paused', async () => {
    const answer = await call('/api/autopilot/channel', { id: 'linkedin', on: false });
    assert.equal(answer.status, 200, JSON.stringify(answer.data));
    assert.equal(state(), HELD);
  });

  it('tells the screens to show Home instead of the button', async () => {
    assert.equal((await call('/api/outreach')).data.autopilot.startFirst, true);
    const task = (await call('/api/tasks')).data.tasks.find((t: any) => t.id === 'stage02-autopilot');
    assert.equal(task.startFirst, true);
  });
});

describe('after "Start sending"', () => {
  it('resumes and ends timed pauses as usual', async () => {
    setValue('setup.progress', { accounts: true, started: true, closed: true, welcome: false, taskSeenAt: null });
    assert.equal((await call('/api/autopilot/resume', {})).status, 200);
    assert.equal(state(), 'Autopilot: RUNNING');
    assert.equal((await call('/api/autopilot/pause', { mode: 'hour' })).status, 200);
    assert.match(state(), /^Autopilot: PAUSED until \d{4}-/);
    assert.equal(endPause(LATER()), true);
    assert.equal(state(), 'Autopilot: RUNNING');
    assert.equal((await call('/api/outreach')).data.autopilot.startFirst, undefined);
  });
});
