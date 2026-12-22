/**
 * A made-up Mac for the setup tests: an empty home folder, HQ's data folder and a copy of the kit,
 * all under a scratch folder. Import this before anything from src/: config.ts reads the
 * variables once.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
/** The founders-kit folder this copy of HQ is part of. */
const REAL_KIT = path.resolve(here, '..', '..', '..', '..', '..');

export const ROOT = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hq-setup-')));
export const HOME = path.join(ROOT, 'home');
export const DATA = path.join(ROOT, 'data');
export const SETTINGS = path.join(HOME, '.founders-kit', 'config.json');
export const OUTREACH = path.join(HOME, 'Desktop', 'FounderProject', 'stage-02-customer-discovery');
export const CONTROL = path.join(OUTREACH, 'dashboard-control.md');
export const TASKS_DIR = path.join(HOME, '.claude', 'scheduled-tasks');
export const TASK_FILE = path.join(TASKS_DIR, 'stage02-autopilot', 'SKILL.md');
export const TIMETABLE = path.join(HOME, 'Library', 'Application Support', 'Claude', 'claude-code-sessions', 'org-1', 'acct-1', 'scheduled-tasks.json');

process.on('exit', () => fs.rmSync(ROOT, { recursive: true, force: true }));

/** The parts of the kit that the checks and the renderer read. Rendered files land in the copy. */
export function copyKit(to: string): string {
  const copy = (name: string, filter?: (source: string) => boolean): void => {
    const from = path.join(REAL_KIT, name);
    if (fs.existsSync(from)) fs.cpSync(from, path.join(to, name), { recursive: true, ...(filter ? { filter } : {}) });
  };
  copy('kit.config.example.json');
  copy('scripts', (source) => path.basename(source) !== 'test');
  copy('outreach');
  copy(path.join('hq', 'scripts', 'autopilot-step0.template.md'));
  copy(path.join('relay', 'relay.config.template.json'));
  copy(path.join('relay', 'prompts'), (source) => !source.endsWith('reply-handler.md'));
  return fs.realpathSync(to);
}

export const KIT = copyKit(path.join(ROOT, 'kit'));

fs.mkdirSync(HOME, { recursive: true });
fs.mkdirSync(DATA, { recursive: true });
process.env.HQ_HOME = HOME;
process.env.HQ_DATA_DIR = DATA;
process.env.HQ_KIT_ROOT = KIT;
process.env.KIT_CONFIG = SETTINGS;
process.env.HQ_FAKE_ENGINE = 'running';
delete process.env.HQ_PORT;
delete process.env.HQ_DEV;
delete process.env.HQ_READ_ONLY;

/** Back to a Mac where nothing has happened yet. */
export function emptyHome(): void {
  for (const folder of [HOME, DATA]) {
    fs.rmSync(folder, { recursive: true, force: true });
    fs.mkdirSync(folder, { recursive: true });
  }
  fs.mkdirSync(path.join(HOME, 'Desktop'), { recursive: true });
  fs.mkdirSync(TASKS_DIR, { recursive: true });
}

/** A made-up founder: every personal field filled in, the rest as the form starts. */
export function madeUp(): Record<string, any> {
  const values = JSON.parse(fs.readFileSync(path.join(KIT, 'kit.config.example.json'), 'utf8'));
  values.founder = {
    fullName: 'Noor Testwell',
    firstName: 'Noor',
    signature: 'Noor Testwell, Civil Engineering, KFUPM',
    background: 'a civil engineering student at KFUPM',
    studentLine: 'a civil engineering student at KFUPM in Saudi Arabia',
  };
  values.email.gmail = 'noor.testwell@example.com';
  values.email.university = 'noor.testwell@example.org';
  values.venture = {
    name: 'Quiet Rooms',
    oneLiner: 'curtains that keep rooms cool without power',
    researchTopic: 'how buildings in hot cities are kept cool today',
    shortTopic: 'cooling',
    doNotPitchBeforeCall: 'the curtain itself',
    whoCounts: 'anyone who designs, builds or runs buildings',
    segments: [
      { code: 'A', label: 'building owners', examples: 'school managers, shop owners' },
      { code: 'B', label: 'contractors', examples: 'curtain makers, fit-out firms' },
    ],
    declineAsk: 'a colleague who looks after the building',
    assumptions: ['Owners pay too much for cooling', 'Contractors would fit a new curtain'],
  };
  values.outreachFolder = OUTREACH;
  values.neverRead = [path.join(HOME, 'Desktop', 'FounderProject', 'programme')];
  Object.assign(values.programme, {
    name: 'Sample Founders Programme',
    portalUrl: 'https://portal.sample-programme.example/interviews',
    interviewsNeeded: 12,
    dueDate: '2031-06-30',
    confirmationEmail: 'forms@sample-programme.example',
  });
  values.channels = { linkedin: false, email: true, whatsapp: true, apollo: false };
  return values;
}

/** The settings file as something other than the setup screens would leave it. */
export function writeSettings(values: unknown): void {
  fs.mkdirSync(path.dirname(SETTINGS), { recursive: true, mode: 0o700 });
  fs.writeFileSync(SETTINGS, `${JSON.stringify(values, null, 2)}\n`, { mode: 0o600 });
}

/** The Claude app's timetable with the autopilot task, and the task's instructions. */
export function makeTask(options: { cwd?: string; cron?: string; enabled?: boolean; mode?: string; model?: string; text?: string; createdAt?: number } = {}): void {
  fs.mkdirSync(path.dirname(TIMETABLE), { recursive: true });
  fs.writeFileSync(
    TIMETABLE,
    JSON.stringify({
      scheduledTasks: [
        {
          id: 'stage02-autopilot',
          displayName: 'Outreach autopilot',
          cronExpression: options.cron ?? '*/30 8-21 * * *',
          enabled: options.enabled ?? true,
          model: options.model ?? 'claude-sonnet-5-6',
          permissionMode: options.mode ?? 'auto',
          createdAt: options.createdAt ?? Date.now(),
          cwd: options.cwd ?? '',
        },
      ],
    }),
  );
  fs.mkdirSync(path.dirname(TASK_FILE), { recursive: true });
  fs.writeFileSync(TASK_FILE, options.text ?? '---\nname: stage02-autopilot\ndescription: made-up\n---\n\nOld words.\n');
}

/** Every file under a folder with its contents, to show that nothing changed. */
export function snapshot(folder: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (dir: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(file);
      else out[path.relative(folder, file)] = entry.isSymbolicLink() ? `-> ${fs.readlinkSync(file)}` : fs.readFileSync(file, 'utf8');
    }
  };
  if (fs.existsSync(folder)) walk(folder);
  return out;
}

export const mode = (file: string): number => fs.statSync(file).mode & 0o777;
