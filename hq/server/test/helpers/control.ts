/**
 * Helpers for tests of the write paths. Import after env-copy.ts (HQ_HOME must be a temporary copy).
 */
import fs from 'node:fs';
import path from 'node:path';
import { HOME_COPY } from './env-copy.ts';
import { STAGE02_REL } from './paths.ts';

export const STAGE02_DIR = path.join(HOME_COPY, STAGE02_REL);
export const CONTROL_FILE = path.join(STAGE02_DIR, 'dashboard-control.md');
export const ACK_FILE = path.join(STAGE02_DIR, 'dashboard-ack.md');
export const TASKS_DIR = path.join(HOME_COPY, '.claude', 'scheduled-tasks');
export const AUTOPILOT_SKILL = path.join(TASKS_DIR, 'stage02-autopilot', 'SKILL.md');
export const LEDGER = path.join(HOME_COPY, '.claude', 'agenda', 'ledger.md');
// Another tool's to-do list: HQ neither reads nor writes it, and the tests check that it stays as it is.
fs.mkdirSync(path.dirname(LEDGER), { recursive: true });
fs.writeFileSync(LEDGER, '- [ ] Example | Water the plants\n');

/** HQ's step as the kit writes it, in short: its two marks, and between them the full path of the control file. */
export function stepText(file = CONTROL_FILE, forms = true, misses = forms): string {
  const over = forms ? 'Under "## Calls the founder says are over", each line is a call that is over.\n' : '';
  const missed = misses ? 'Under "## Calls where the person did not come", each line is a call nobody came to.\n' : '';
  return `<!-- hq-controls:start (test) -->\n## Step 0\nHQ writes ${file}; read it first in every run, and write one line into dashboard-ack.md.\n${over}${missed}<!-- hq-controls:end -->\n`;
}

/** Puts HQ's step into the autopilot's instructions, in place of the one that is there. `misses`: it knows "Didn't come" too. */
export function installControls({ forms = true, misses = forms, file = CONTROL_FILE }: { forms?: boolean; misses?: boolean; file?: string } = {}): void {
  const text = fs.readFileSync(AUTOPILOT_SKILL, 'utf8').replace(/\n?<!-- hq-controls:start[\s\S]*hq-controls:end -->\n/, '');
  fs.writeFileSync(AUTOPILOT_SKILL, `${text}\n${stepText(file, forms, misses)}`);
}

/** The autopilot runs, as after a click on "Start sending": HQ says so, and so does the file. */
export async function startRunning(now = new Date()): Promise<void> {
  const [{ resumeAutopilot }, { setValue }] = await Promise.all([import('../../src/control.ts'), import('../../src/db.ts')]);
  setValue('control', {});
  resumeAutopilot(now);
}

export function writeAck(...lines: string[]): void {
  fs.writeFileSync(ACK_FILE, `# Acks\n${lines.join('\n')}\n`);
}

export function controlText(): string {
  return fs.readFileSync(CONTROL_FILE, 'utf8');
}

/** The ids ("n-abc123") that sit in square brackets at the start of list lines of the control file. */
export function idsIn(text: string, prefix: 'n' | 'd' | 'f' | 'm'): string[] {
  return [...text.matchAll(new RegExp(`^- \\[(${prefix}-[a-f0-9]{6})\\]`, 'gm'))].map((m) => m[1] as string);
}

/** Files in a folder whose name looks like a left-over temporary file. */
export function tempFilesIn(dir: string): string[] {
  return fs.readdirSync(dir).filter((name) => name.includes('.hq-tmp-'));
}
