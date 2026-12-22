// The founder changes the settings while Relay runs, perhaps to another outreach folder. A process that still holds
// the old settings would read the old folder's switches, so it sends nothing and the watcher ends. Real child processes.
import { CONFIG_FILE, ROOT, RUNNING } from './env.ts';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { TOOL_ROOT } from '../src/config.ts';

const src = (file: string) => JSON.stringify(pathToFileURL(path.join(TOOL_ROOT, 'src', file)).href);
const PAUSED = 'Autopilot: PAUSED until the founder resumes\n\n## Channels\n- Email: ON\n';
let n = 0;

/** Its own scratch folder: two outreach folders, a settings file that names the first, and a child that reads it. */
function world() {
  const root = path.join(ROOT, `change-${++n}`);
  const settings = path.join(root, 'relay.config.json');
  const [first, second] = [path.join(root, 'first'), path.join(root, 'second')];
  for (const [folder, control] of [[first, RUNNING], [second, PAUSED]] as const) {
    fs.mkdirSync(path.join(folder, 'queue'), { recursive: true });
    fs.writeFileSync(path.join(folder, 'dashboard-control.md'), control);
    fs.writeFileSync(path.join(folder, 'queue', 'sent-log.csv'), 'qno,email,result,time_riyadh,note\n');
  }
  const write = (change: (all: Record<string, unknown>) => void) => {
    const all = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')) as Record<string, unknown>;
    all.stage02 = first;
    change(all);
    fs.writeFileSync(settings, JSON.stringify(all));
  };
  write(() => undefined);
  const smtp = path.join(root, 'smtp.jsonl');
  const start = (code: string) => {
    const env: NodeJS.ProcessEnv = { ...process.env, RELAY_HOME: path.join(root, 'home'), RELAY_CONFIG: settings, RELAY_FAKE_SMTP: smtp };
    delete env.RELAY_STAGE02;
    const child = spawn(process.execPath, ['--input-type=module', '-e', code], { env });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    const ended = new Promise<number | null>((done) => child.on('exit', (status) => done(status)));
    const says = async (text: string) => {
      for (let i = 0; i < 400 && !out.includes(text); i++) await new Promise((r) => setTimeout(r, 25));
      assert.ok(out.includes(text), `waiting for "${text}": ${out} ${err}`);
    };
    return { child, ended, says, output: () => out };
  };
  return { root, settings, second, write, start, sent: () => (fs.existsSync(smtp) ? fs.readFileSync(smtp, 'utf8') : '') };
}

/** Reads the settings, says so, waits for the word, then tries to send one email for real (live mode, fake server). */
const SENDER = `
  import fs from 'node:fs';
  const { config } = await import(${src('config.ts')});
  const { writeMode } = await import(${src('control.ts')});
  const { sendNew } = await import(${src('actions.ts')});
  writeMode('live');
  config();
  console.log('ready');
  await new Promise((r) => process.stdin.once('data', r));
  try {
    const r = await sendNew({ to: 'lina@firm.example.com', subject: 'KFUPM student research', text: 'Hi, a question about your work.' });
    console.log('RESULT', JSON.stringify(r));
  } catch (e) {
    console.log('RESULT', e.message);
  }
  process.exit(0);
`;

async function send(change: (w: ReturnType<typeof world>) => void): Promise<{ output: string; sent: string }> {
  const w = world();
  const child = w.start(SENDER);
  await child.says('ready');
  change(w);
  child.child.stdin.write('go\n');
  await child.ended;
  return { output: child.output(), sent: w.sent() };
}

test('unchanged settings send; a moved outreach folder or a broken settings file sends nothing', async () => {
  const same = await send((w) => w.write(() => undefined));
  assert.match(same.sent, /lina@firm\.example\.com/, same.output);
  for (const [change, why] of [
    [(w: ReturnType<typeof world>) => w.write((all) => (all.stage02 = w.second)), /settings changed/],
    [(w: ReturnType<typeof world>) => w.write((all) => (all.alwaysCc = 's211111111@kfupm.edu.sa')), /settings changed/],
    [(w: ReturnType<typeof world>) => fs.writeFileSync(w.settings, '{ "gmail": '), /settings file cannot be read/],
    [(w: ReturnType<typeof world>) => fs.rmSync(w.settings), /settings file cannot be read/],
  ] as const) {
    const r = await send(change);
    assert.equal(r.sent, '', r.output);
    assert.match(r.output, why);
  }
});

test('the watcher ends when the settings change, and stays (sending nothing) while the file is broken', async () => {
  const w = world();
  const child = w.start(`
    const { config } = await import(${src('config.ts')});
    const { sendBlock } = await import(${src('control.ts')});
    const { endWhenSettingsChange } = await import(${src('restart.ts')});
    config();
    endWhenSettingsChange({ everyMs: 50, log: (l) => console.log(l, '|', sendBlock('email')) });
    console.log('ready');
  `);
  await child.says('ready');
  fs.writeFileSync(w.settings, 'half a fi');
  await child.says('cannot be read, so sending is held');
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(child.child.exitCode, null, 'still running');
  w.write((all) => (all.stage02 = w.second));
  assert.equal(await child.ended, 0);
  assert.match(child.output(), /watcher ends now and starts again with the new ones\. \| the settings changed/);
  assert.equal(child.output().match(/cannot be read/g)?.length, 2, 'said once');
});
