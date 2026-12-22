/** HQ starts without its database, over a control file that is there: a channel that is OFF in the file stays off. */
import { DATA_DIR } from './helpers/env-copy.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, it } from 'node:test';
import type { ControlSeed } from '../src/setup/control-first.ts';

const { renderControl } = await import('../src/control.ts');
const { planAtStart } = await import('../src/setup/control-first.ts');

const NOW = new Date('2026-12-22T09:00:00Z');
const folder = path.join(fs.realpathSync(DATA_DIR), 'track');
const file = path.join(folder, 'dashboard-control.md');
const wanted = { linkedin: false, email: true, whatsapp: true, apollo: false };

function start(before: string | null, known: Record<string, unknown> = {}): Record<string, boolean> {
  if (before === null) fs.rmSync(file, { force: true });
  else fs.writeFileSync(file, before);
  const kept = new Map<string, unknown>(Object.entries(known));
  const store = { get: <T,>(key: string, or: T): T => (kept.has(key) ? (kept.get(key) as T) : or), set: (key: string, value: unknown) => void kept.set(key, value) };
  const plan = planAtStart({ store, renderControl } as never, { folder, channels: wanted, now: NOW });
  // In the order of setup.ts.
  plan?.commit();
  plan?.write();
  const seed = kept.get('control') as ControlSeed;
  assert.equal(seed.paused?.until, null);
  const text = fs.readFileSync(file, 'utf8');
  assert.match(text, /^Autopilot: PAUSED until the founder resumes$/m);
  const on = Object.fromEntries(Object.entries(seed.channels).map(([id, channel]) => [id, channel.on]));
  for (const [id, name] of [['linkedin', 'LinkedIn'], ['email', 'Email'], ['whatsapp', 'WhatsApp']] as const) assert.match(text, new RegExp(`^- ${name}: ${on[id] ? 'ON' : 'OFF'}$`, 'm'));
  return on;
}
const said = (state: string, linkedin: string, email: string, whatsapp: string) => `# HQ dashboard controls\n\nAutopilot: ${state}\n\n## Channels\n- LinkedIn: ${linkedin}\n- Email: ${email}\n- WhatsApp: ${whatsapp}\n\n## Notes from the founder\n- none\n`;

beforeEach(() => fs.mkdirSync(folder, { recursive: true }));

it('keeps off what the file has off, and switches nothing on that the settings have off', () => {
  assert.deepEqual(start(said('RUNNING', 'OFF', 'ON', 'OFF')), { linkedin: false, email: true, whatsapp: false });
  assert.deepEqual(start(said('PAUSED until the founder resumes', 'ON', 'OFF', 'ON')), { linkedin: false, email: false, whatsapp: true });
});

it('goes by the settings where there is no file, or none that speaks of channels', () => {
  assert.deepEqual(start(null), { linkedin: false, email: true, whatsapp: true });
  assert.deepEqual(start(''), { linkedin: false, email: true, whatsapp: true });
});

it('does the same when the settings name another folder than HQ knows', () => {
  const have = { control: { paused: null, channels: { linkedin: { on: true, changedAt: null }, email: { on: true, changedAt: null }, whatsapp: { on: true, changedAt: null } }, notes: [], ticks: [], forms: [] }, 'setup.controlFolder': path.join(DATA_DIR, 'gone') };
  assert.deepEqual(start(said('RUNNING', 'OFF', 'OFF', 'ON'), have), { linkedin: false, email: false, whatsapp: true });
});
