/* Opening an app: every way it can fail reads as "did not open". No app is opened here. */
import './helpers/env.ts';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

const { opensWith } = await import('../src/lib/open.ts');

type Run = Parameters<typeof opensWith>[0];
const calls: unknown[][] = [];
const run = (answer: (done: (error: Error | null) => void) => void): Run =>
  ((file: string, args: string[], _options: unknown, done: (error: Error | null) => void) => {
    calls.push([file, args]);
    answer(done);
  }) as unknown as Run;

describe('opening an app', () => {
  it('is true when it opened, and shows only an https page', async () => {
    assert.equal(await opensWith(run((done) => done(null)))('Google Chrome', true, 'https://example.org/'), true);
    assert.deepEqual(calls.at(-1), ['/usr/bin/open', ['-gj', '-a', 'Google Chrome', 'https://example.org/']]);
  });

  it('is false when open reports a failure', async () => {
    assert.equal(await opensWith(run((done) => done(new Error('no'))))('Claude', false), false);
  });

  it('is false when the command cannot even start', async () => {
    const throws = run(() => {
      throw Object.assign(new Error('spawn EPERM'), { code: 'EPERM' });
    });
    assert.equal(await opensWith(throws)('Claude', false), false);
  });
});
