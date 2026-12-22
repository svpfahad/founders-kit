// Secrets live in the Mac Keychain under the service name "relay". Relay reads them at the moment of use
// and never writes them to a file, a log or a tool answer. The founder types it in (see `relay setup`).
// The Gmail app password is the only one. Relay never asks for, reads or stores a Claude token: see claude.ts.
import { execFileSync, spawnSync } from 'node:child_process';
import { RelayError } from './errors.ts';
import { refuseInTest } from './testrun.ts';

const SERVICE = 'relay';
const SECURITY = '/usr/bin/security';

export type SecretName = 'gmail-app-password';

const LABEL: Record<SecretName, string> = {
  'gmail-app-password': 'the Gmail app password',
};

/** Tests set RELAY_FAKE_SECRETS to a JSON object instead of touching the Keychain. */
function fake(): Record<string, string> | null {
  const raw = process.env.RELAY_FAKE_SECRETS;
  if (!raw) refuseInTest('Keychain');
  return raw ? (JSON.parse(raw) as Record<string, string>) : null;
}

export function hasSecret(name: SecretName): boolean {
  const f = fake();
  if (f) return typeof f[name] === 'string' && f[name] !== '';
  const r = spawnSync(SECURITY, ['find-generic-password', '-s', SERVICE, '-a', name], { stdio: 'ignore' });
  return r.status === 0;
}

export function getSecret(name: SecretName): string {
  const f = fake();
  if (f) {
    if (!f[name]) throw new RelayError('no_secret', `${LABEL[name]} is not set.`);
    return f[name];
  }
  try {
    const out = execFileSync(SECURITY, ['find-generic-password', '-s', SERVICE, '-a', name, '-w'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    // Google shows app passwords in groups of four with spaces; the spaces are not part of it.
    const value = out.replace(/\s+/g, '');
    if (!value) throw new Error('empty');
    return value;
  } catch {
    throw new RelayError('no_secret', `${LABEL[name]} is not in the Keychain yet. Run: ./relay setup gmail`);
  }
}

/**
 * Asks for the secret in the terminal (the `security` tool prompts, nothing is echoed) and stores it.
 * Must run in a real terminal: the person types or pastes the value themselves.
 */
export function promptAndStore(name: SecretName): boolean {
  refuseInTest('Keychain');
  if (!process.stdin.isTTY) {
    throw new RelayError('needs_terminal', 'This step must run in a Terminal window, because you type the secret yourself.');
  }
  console.error(`\nPaste ${LABEL[name]} and press Return. Nothing shows while you type. You are asked twice.`);
  // -U updates an existing item. With -w last and no value, `security` asks for the value itself.
  const r = spawnSync(SECURITY, ['add-generic-password', '-U', '-s', SERVICE, '-a', name, '-l', `Relay: ${name}`, '-w'], { stdio: 'inherit' });
  return r.status === 0;
}

export function deleteSecret(name: SecretName): boolean {
  refuseInTest('Keychain');
  const r = spawnSync(SECURITY, ['delete-generic-password', '-s', SERVICE, '-a', name], { stdio: 'ignore' });
  return r.status === 0;
}
