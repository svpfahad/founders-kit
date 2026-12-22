// An outage of the Mac's internet: told apart from a fault of Gmail or Outlook, and over the moment names resolve again.
import './env.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import { limits, online, pauses, seams, untilOnline } from '../src/network.ts';

test('with the internet on there is nothing to wait for', async () => {
  seams.lookup = async () => ({ address: '192.0.2.1' });
  assert.equal(await online('imap.example.com'), true);
  const said: string[] = [];
  assert.equal(await untilOnline('imap.example.com', { everyMs: 1, log: (l) => said.push(l) }), false);
  assert.deepEqual(said, []);
});

test('an outage is waited out and ends as soon as the name is found again', async () => {
  let asked = 0;
  let beats = 0;
  seams.lookup = async () => {
    if (++asked < 5) throw new Error('getaddrinfo ENOTFOUND imap.example.com');
    return { address: '192.0.2.1' };
  };
  const said: string[] = [];
  assert.equal(await untilOnline('imap.example.com', { everyMs: 1, log: (l) => said.push(l), beat: () => beats++ }), true);
  assert.equal(asked, 5);
  assert.equal(beats, 4);
  assert.deepEqual(said, ['this Mac is offline: waiting for the internet', 'back online']);
});

test('a lookup that hangs is not started twice', async () => {
  let asked = 0;
  let answer: (v: unknown) => void = () => undefined;
  seams.lookup = () => {
    asked++;
    return new Promise((r) => (answer = r));
  };
  const both = Promise.all([online('slow.example.com'), online('slow.example.com')]);
  answer({ address: '192.0.2.1' });
  assert.deepEqual(await both, [true, true]);
  assert.equal(asked, 1);
});

test('a lookup that never answers counts as offline after a few seconds, and is given up after a minute', async () => {
  const usual = { ...limits };
  Object.assign(limits, { answerMs: 20, giveUpMs: 60 });
  try {
    let asked = 0;
    seams.lookup = () => (++asked === 1 ? new Promise(() => undefined) : Promise.resolve({ address: '192.0.2.1' }));
    assert.equal(await online('dead.example.com'), false);
    assert.equal(await online('dead.example.com'), false); // still the same lookup
    assert.equal(asked, 1);
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(await online('dead.example.com'), true); // a new one, and that one answers
    assert.equal(asked, 2);
  } finally {
    Object.assign(limits, usual);
  }
});

test('whatever the lookups say, the real connection is tried again after a while', async () => {
  const usual = { ...limits };
  limits.waitMs = 30;
  seams.lookup = async () => {
    throw new Error('getaddrinfo ENOTFOUND');
  };
  try {
    const said: string[] = [];
    assert.equal(await untilOnline('never.example.com', { everyMs: 5, log: (l) => said.push(l) }), true);
    assert.deepEqual(said, ['this Mac is offline: waiting for the internet']);
  } finally {
    Object.assign(limits, usual);
  }
});

test('a service that cannot be reached is tried every minute at most; other faults are given more and more time', () => {
  const p = pauses('gmail_unreachable', 5 * 60_000);
  assert.equal(p.now('gmail_unreachable', 5 * 60_000), 60_000);
  assert.equal(p.next('gmail_unreachable', 40_000), 60_000);
  assert.equal(p.now('other', 4 * 60_000), 4 * 60_000);
  assert.equal(p.next('other', 4 * 60_000), 5 * 60_000);
});
