// Claude sign-in: Relay holds no token, asks `claude auth status`, and takes every surprise for "not signed in".
// The program here is a stand-in in the scratch folder. The real Claude Code is never started.
import { FAKE_CLAUDE, ROOT, RUNNING, fakeClaude, setControl } from './env.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import * as act from '../src/actions.ts';
import { claudeEnv, loginCommand, signInCheck, signInHelp, signInState, signInStateLater } from '../src/claude.ts';
import { FILES, HOME_DIR } from '../src/config.ts';
import { addEvent, pendingForWake } from '../src/events.ts';
import { runWake } from '../src/wake.ts';

const SEEN = path.join(ROOT, 'seen.txt');
const KEYS = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN'];
/** As a person's shell might have them. */
const withShellKeys = async (work: () => Promise<void> | void) => {
  for (const k of KEYS) process.env[k] = `made-up-${k}`;
  try {
    await work();
  } finally {
    for (const k of KEYS) delete process.env[k];
  }
};
/** A stand-in that writes down how it was started, then answers as told. */
const standIn = (status: string) => fakeClaude(`printf 'ARGS %s\\n' "$1 $2" >> "${SEEN}"; env >> "${SEEN}"
if [ "$1 $2" = "auth status" ]; then ${status}; else echo '{"is_error":false,"num_turns":1,"result":"done"}'; fi`);
const SIGNED_IN = `echo '{"loggedIn": true, "authMethod": "claude.ai"}'`;
const SIGNED_OUT = `echo '{"loggedIn": false}'; exit 1`;
const seen = () => (fs.existsSync(SEEN) ? fs.readFileSync(SEEN, 'utf8') : '');

test.beforeEach(() => {
  fs.rmSync(SEEN, { force: true });
  signInCheck.timeoutMs = 15_000;
});

test('signed in only when the command ends well and says loggedIn true; every surprise is "not signed in"', async () => {
  standIn(SIGNED_IN);
  assert.equal(signInState(), 'signed in');
  assert.equal(await signInStateLater(), 'signed in');
  for (const surprise of [SIGNED_OUT, `${SIGNED_IN}; exit 1`, `echo '{"loggedIn": "true"}'`, `echo '{}'`, 'echo null', `echo 'You are logged in'`, 'true', 'exit 7', 'kill -9 $$']) {
    standIn(surprise);
    assert.equal(signInState(), 'not signed in', surprise);
    assert.equal(await signInStateLater(), 'not signed in', surprise);
  }
});

test('a status command that hangs is given up on, and counts as signed out', async () => {
  signInCheck.timeoutMs = 300;
  fakeClaude(`exec sleep 20`);
  const from = Date.now();
  assert.equal(signInState(), 'not signed in');
  assert.equal(await signInStateLater(), 'not signed in');
  assert.ok(Date.now() - from < 8000, `${Date.now() - from} ms`);
});

test('a missing program is said to be missing', async () => {
  process.env.RELAY_CLAUDE = path.join(ROOT, 'no-such-claude');
  try {
    assert.equal(signInState(), 'not installed');
    assert.equal(await signInStateLater(), 'not installed');
  } finally {
    process.env.RELAY_CLAUDE = FAKE_CLAUDE;
  }
});

test('no key or token from the shell reaches Claude, and it gets Relay’s own settings folder', async () => {
  await withShellKeys(async () => {
    standIn(SIGNED_IN);
    signInState();
    await signInStateLater();
    for (const k of KEYS) assert.ok(!seen().includes(`${k}=`), k);
    assert.ok(seen().includes(`CLAUDE_CONFIG_DIR=${FILES.claudeConfig}\n`));
    for (const k of KEYS) assert.equal(claudeEnv({ [k]: 'x' })[k], undefined, k);
  });
  assert.equal(FILES.claudeConfig, path.join(HOME_DIR, 'claude-config'));
  assert.equal(fs.statSync(FILES.claudeConfig).mode & 0o777, 0o700);
});

test('a wake starts only when signed in, and its environment carries no key or token', async () => {
  setControl(RUNNING);
  addEvent({ id: 'e-000000c1', at: new Date().toISOString(), channel: 'gmail', kind: 'reply', from: 'omar@firm.example.com', name: 'Omar Haddad', subject: 'Re: KFUPM student research', threadId: '18c1', uid: 1, messageId: '<c1@example.com>', receivedAt: new Date().toISOString(), reason: 'test', inThread: true, state: 'new' });
  await withShellKeys(async () => {
    standIn(SIGNED_OUT);
    const no = await runWake();
    assert.equal(no.ran, false);
    assert.match(no.skipped ?? '', /not signed in.*\.\/relay claude/);
    assert.equal(seen().match(/^ARGS .*/gm)?.join(), 'ARGS auth status', 'only the status was asked');
    assert.equal(pendingForWake().length, 1, 'the reply keeps waiting');
    fs.rmSync(SEEN);
    standIn(SIGNED_IN);
    const yes = await runWake();
    assert.equal(yes.ran, true);
    assert.equal(yes.ok, true);
    assert.deepEqual(seen().match(/^ARGS .*/gm)?.map((l) => l.slice(5, 7)), ['au', '-p']);
    for (const k of KEYS) assert.ok(!seen().includes(`${k}=`), k);
  });
});

test('`relay claude` shows the one command and the state, and `relay status` says the state in plain words', () => {
  assert.equal(loginCommand(), `CLAUDE_CONFIG_DIR="${FILES.claudeConfig}" claude auth login`);
  assert.ok(signInHelp('not signed in').includes(`\n  ${loginCommand()}\n`));
  assert.match(signInHelp('signed in'), /Right now: signed in\./);
  standIn(SIGNED_IN);
  assert.equal(act.status().claude, 'signed in');
  standIn(SIGNED_OUT);
  assert.equal(act.status().claude, 'not signed in, so replies are recorded but Claude is not started (./relay claude)');
});
