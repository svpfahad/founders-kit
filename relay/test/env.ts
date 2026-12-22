// Imported first by every test file: points Relay at a scratch folder, fake secrets and a fake mail server.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { render } from './render-lite.ts';

export const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-test-'));
export const STAGE = path.join(ROOT, 'stage02');
export const SMTP_FILE = path.join(ROOT, 'smtp.jsonl');
export const CONFIG_FILE = path.join(ROOT, 'relay.config.json');
export const PROMPT_FILE = path.join(ROOT, 'reply-handler.md');

/** A made-up founder's kit settings: what every test runs on. */
export const KIT = {
  founder: { fullName: 'Farah Example', firstName: 'Farah', signature: 'Farah Example, Civil Engineering, KFUPM', background: 'a civil engineering student at KFUPM and a solo founder' },
  email: { gmail: 'farah.example@gmail.com', university: 's200000000@kfupm.edu.sa', subjectMarker: 'KFUPM student research', sendFromUniversity: false },
  venture: {
    researchTopic: 'how farms get and treat water today',
    doNotPitchBeforeCall: 'the membrane idea itself',
    whoCounts: 'anyone who runs or supplies farm water systems',
    segments: [
      { code: 'A', label: 'farm owners', examples: 'date farms, greenhouses' },
      { code: 'B', label: 'suppliers', examples: 'pump sellers, well drillers' },
    ],
    declineAsk: 'a colleague who handles water for the farm',
  },
  outreachFolder: STAGE,
  neverWriteTo: [] as string[],
  programme: { confirmationEmail: 'programme.office@example.org', name: 'Example Founders Programme', stageName: 'Customer Discovery', interviewsNeeded: 15 },
  witness: { name: 'Walid Witness', org: 'Example Hub', email: 'witness@example.org' },
  calls: { days: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu'], start: '09:00', end: '22:00', minutes: 30, gapMinutes: 30, minLeadHours: 18, windowDays: 14 },
  limits: { emailsPer24h: 200, bookingsPer24h: 6 },
  afterCall: { portalSubmit: 'founder', transcripts: 'manual' },
  calendar: { ignoreCalendars: [] as string[], freeBusyOnlyCalendars: ['shared.one@example.com', 'shared.two@example.com'] },
};

export const KIT_ROOT_OF_RELAY = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const template = (rel: string) => fs.readFileSync(path.join(KIT_ROOT_OF_RELAY, rel), 'utf8');

// A run's working folder is kept inside the scratch folder too.
const rendered = JSON.parse(render(template('relay.config.template.json'), KIT)) as { wake: { cwd: string } };
rendered.wake.cwd = path.join(ROOT, 'wake');
fs.writeFileSync(CONFIG_FILE, JSON.stringify(rendered, null, 2));
fs.writeFileSync(PROMPT_FILE, render(template('prompts/reply-handler.template.md'), KIT));

process.env.RELAY_HOME = path.join(ROOT, 'home');
process.env.RELAY_CONFIG = CONFIG_FILE;
process.env.RELAY_PROMPT = PROMPT_FILE;
process.env.RELAY_STAGE02 = STAGE;
process.env.RELAY_FAKE_SECRETS = JSON.stringify({ 'gmail-app-password': 'test-password' });
process.env.RELAY_FAKE_SMTP = SMTP_FILE;
delete process.env.RELAY_WAKE;

// The tests never start the real Claude Code: this stand-in is signed out unless a test writes another one.
export const FAKE_CLAUDE = path.join(ROOT, 'claude');
export function fakeClaude(script: string): void {
  fs.writeFileSync(FAKE_CLAUDE, `#!/bin/sh\n${script}\n`, { mode: 0o700 });
}
fakeClaude(`echo '{"loggedIn": false}'; exit 1`);
process.env.RELAY_CLAUDE = FAKE_CLAUDE;

fs.mkdirSync(path.join(STAGE, 'queue'), { recursive: true });

export const TRIAL_FILE = path.join(ROOT, 'home', 'kfupm-trial.json');

/**
 * Changes the "kfupm" part of the settings file, as the founder would. Switching sending on also records that the
 * two-message test was done, so a test of the sending itself starts where a founder who did it stands.
 */
export function setKfupm(change: { send?: boolean; emailsPer24h?: unknown }): void {
  const all = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')) as { kfupm?: Record<string, unknown> };
  fs.writeFileSync(CONFIG_FILE, JSON.stringify({ ...all, kfupm: { ...all.kfupm, ...change } }));
  if (change.send === true) {
    fs.mkdirSync(path.dirname(TRIAL_FILE), { recursive: true });
    fs.writeFileSync(TRIAL_FILE, JSON.stringify({ gmail: KIT.email.gmail, kfupm: KIT.email.university }));
  }
}

export function write(rel: string, text: string): void {
  fs.writeFileSync(path.join(STAGE, rel), text);
}

export function read(rel: string): string {
  return fs.readFileSync(path.join(STAGE, rel), 'utf8');
}

/** Emails the fake mail server "sent" so far. */
export function sentMail(): Record<string, unknown>[] {
  try {
    return fs
      .readFileSync(SMTP_FILE, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l) as Record<string, unknown>);
  } catch {
    return [];
  }
}

export function setControl(text: string): void {
  write('dashboard-control.md', text);
}

export const RUNNING = '# Dashboard control\n\nAutopilot: RUNNING\n\n## Channels\n- LinkedIn: ON\n- Email: ON\n- WhatsApp: ON\n';

process.on('exit', () => fs.rmSync(ROOT, { recursive: true, force: true }));
