// A test run must not be able to reach anything real, even when a test forgets its fakes. Each case is its own
// process, so that nothing env.ts set up for this one helps it along.
import { CONFIG_FILE, ROOT } from './env.ts';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { TOOL_ROOT } from '../src/config.ts';

const src = (file: string) => JSON.stringify(pathToFileURL(path.join(TOOL_ROOT, 'src', file)).href);
const REAL = path.join(os.userInfo().homedir, '.relay');
const SCRATCH = { RELAY_HOME: path.join(ROOT, 'guard-home'), RELAY_CONFIG: CONFIG_FILE };
/** The environment of a test run, with no fake of any kind in it. */
function env(extra: Record<string, string | undefined>): NodeJS.ProcessEnv {
  const all: NodeJS.ProcessEnv = { ...process.env, NODE_TEST_CONTEXT: 'child-v8', ...SCRATCH, ...extra };
  for (const key of Object.keys(all)) if (/^RELAY_(FAKE_|CLAUDE$|STAGE02$|PROMPT$)/.test(key) || all[key] === undefined) delete all[key];
  return all;
}
const node = (args: string[], extra: Record<string, string | undefined> = {}) => spawnSync(process.execPath, args, { env: env(extra), encoding: 'utf8', timeout: 30_000 });
const load = (extra: Record<string, string | undefined>) => node(['--input-type=module', '-e', `await import(${src('config.ts')}); console.log('loaded')`], extra);
const SENTENCE = /This is a test, so Relay does not start until RELAY_HOME and RELAY_CONFIG are set and point outside ~\/\.relay/;

test('in a test run the settings module does not load without a scratch folder and scratch settings', () => {
  const link = path.join(ROOT, 'link-to-real');
  fs.symlinkSync(REAL, link);
  for (const extra of [
    { RELAY_HOME: undefined },
    { RELAY_CONFIG: undefined },
    { RELAY_HOME: undefined, RELAY_CONFIG: undefined },
    { RELAY_HOME: REAL },
    { RELAY_HOME: path.join(REAL, 'inside') },
    { RELAY_HOME: REAL.toUpperCase() },
    { RELAY_HOME: link },
    { RELAY_CONFIG: path.join(REAL, 'relay.config.json') },
    // Another $HOME does not move the account's real folder.
    { HOME: ROOT, RELAY_HOME: REAL },
  ]) {
    const r = load(extra);
    assert.notEqual(r.status, 0, JSON.stringify(extra));
    assert.match(r.stderr, SENTENCE, JSON.stringify(extra));
  }
  assert.match(load({}).stdout, /loaded/);
  assert.match(load({ NODE_TEST_CONTEXT: undefined }).stdout, /loaded/, 'outside a test nothing is asked');
});

test('a program whose name ends in .test.ts counts as a test run', () => {
  const probe = path.join(ROOT, 'probe.test.ts');
  fs.writeFileSync(probe, `await import(${src('config.ts')});\nconsole.log('loaded');\n`);
  const r = node([probe], { NODE_TEST_CONTEXT: undefined, RELAY_HOME: undefined });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, SENTENCE);
  assert.match(node([probe], { NODE_TEST_CONTEXT: undefined }).stdout, /loaded/);
});

test('without a fake, a test run is refused the Keychain, launchd, mail, the calendar, the browser and Claude', () => {
  const r = node([
    '--input-type=module',
    '-e',
    `const secrets = await import(${src('secrets.ts')});
     const imap = await import(${src('gmail/imap.ts')});
     const send = await import(${src('gmail/send.ts')});
     const caldav = await import(${src('calendar/caldav.ts')});
     const browser = await import(${src('browser.ts')});
     const launchd = await import(${src('launchd.ts')});
     const claude = await import(${src('claude.ts')});
     const tries = {
       readKeychain: () => secrets.getSecret('gmail-app-password'),
       lookInKeychain: () => secrets.hasSecret('gmail-app-password'),
       storeInKeychain: () => secrets.promptAndStore('gmail-app-password'),
       deleteFromKeychain: () => secrets.deleteSecret('gmail-app-password'),
       readMail: () => imap.newClient(),
       sendMail: () => send.openTransport(),
       calendar: () => caldav.seams.send({ method: 'GET', url: 'https://www.google.com/calendar/dav/' }),
       readerBrowser: () => browser.readerContext(),
       signInWindow: () => browser.openSignInWindow('https://outlook.cloud.microsoft/mail/'),
       launchctl: () => launchd.launchctl(['print', 'gui/0']),
       plist: () => launchd.plistFile(),
       claude: () => claude.claudeBinary(),
     };
     for (const [name, attempt] of Object.entries(tries)) {
       try { await attempt(); console.log(name, 'WENT THROUGH'); } catch (e) { console.log(name, e.code); }
     }`,
  ]);
  assert.equal(r.status, 0, r.stderr);
  const lines = r.stdout.trim().split('\n');
  assert.equal(lines.length, 12, r.stdout);
  for (const line of lines) assert.match(line, / test_refused$/);
});

test('a test run refuses settings whose outreach folder is neither temporary nor inside RELAY_HOME', () => {
  const named = (name: string, stage02: string) => {
    const file = path.join(ROOT, name);
    fs.writeFileSync(file, JSON.stringify({ ...(JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')) as object), stage02 }));
    return file;
  };
  const read = (extra: Record<string, string>) =>
    node(['--input-type=module', '-e', `const { config } = await import(${src('config.ts')}); config(); console.log('read')`], extra);
  const outside = path.join(os.userInfo().homedir, 'Desktop', 'Outreach');
  // RELAY_STAGE02 is left out of the environment `env` builds, so it is put back by hand.
  for (const extra of [{ RELAY_CONFIG: named('outside.json', outside) }, { RELAY_CONFIG: CONFIG_FILE, RELAY_STAGE02: outside }]) {
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', `const { config } = await import(${src('config.ts')}); config(); console.log('read')`], { env: { ...env({}), ...extra }, encoding: 'utf8' });
    assert.notEqual(r.status, 0, JSON.stringify(extra));
    assert.match(r.stderr, /an outreach folder outside the temporary folder and outside RELAY_HOME/);
  }
  assert.match(read({ RELAY_CONFIG: named('inside.json', path.join(SCRATCH.RELAY_HOME, 'outreach')) }).stdout, /read/);
  assert.match(read({}).stdout, /read/);
});
