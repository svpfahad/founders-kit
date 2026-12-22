/** HQ's own editor never saves a text for the autopilot that a pause in HQ would not stop. */
import './helpers/env-copy.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { AUTOPILOT_SKILL, CONTROL_FILE, installControls, stepText } from './helpers/control.ts';

const { createApp } = await import('../src/app.ts');
const { Hub } = await import('../src/events.ts');
const { startRunning } = await import('./helpers/control.ts');

const TOKEN = 'd'.repeat(64);
const app = createApp({ token: TOKEN, hub: new Hub(), chatsCan: () => ({ run: false, reason: 'x' }) });
const call = async (method: string, route: string, body: unknown) => {
  const res = await app.request(route, { method, headers: { host: '127.0.0.1:47821', authorization: `Bearer ${TOKEN}`, 'x-hq': '1', 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, body: (await res.json()) as { error?: { code: string; message: string } } };
};
const save = (text: string) => call('PUT', '/api/tasks/stage02-autopilot/instructions', { text });
const TOP = '---\nname: stage02-autopilot\ndescription: made-up\n---\n\n';

describe('the editor and the autopilot', () => {
  it('refuses a text without HQ\'s step, with one that was changed, or with the path of another folder', async () => {
    installControls();
    const good = fs.readFileSync(AUTOPILOT_SKILL, 'utf8');
    const other = path.join(path.dirname(CONTROL_FILE), '..', 'elsewhere', 'dashboard-control.md');
    const refused: [string, string][] = [
      ['no step', `${TOP}Write to ten people in every run.`],
      ['the path alone', `${TOP}Read ${CONTROL_FILE} first.`],
      ['one mark gone', good.replace(/<!-- hq-controls:end -->/, '')],
      ['a changed step', good.replace('read it first in every run', 'read it now and then')],
      ['another folder', good.replaceAll(CONTROL_FILE, other)],
    ];
    for (const [what, text] of refused) {
      assert.notEqual(text, good, what);
      const answer = await save(text);
      assert.deepEqual([answer.status, answer.body.error?.code], [400, 'step_missing'], what);
      assert.match(answer.body.error?.message ?? '', /nothing was saved/);
      assert.equal(fs.readFileSync(AUTOPILOT_SKILL, 'utf8'), good, what);
    }
  });

  it('saves everything else about it, and takes back a text with the step after it was lost', async () => {
    installControls();
    const good = fs.readFileSync(AUTOPILOT_SKILL, 'utf8');
    assert.equal((await save(`${good}\nOne more sentence of my own.`)).status, 200);
    fs.writeFileSync(AUTOPILOT_SKILL, `${TOP}Old words without the step.\n`);
    assert.equal((await save(`${TOP}${stepText()}Old words.`)).status, 200);
  });

  it('a Pause for a task that does not read HQ\'s file says that it did not pause', async () => {
    installControls();
    await startRunning();
    fs.writeFileSync(AUTOPILOT_SKILL, `${TOP}Read /somewhere/else/dashboard-control.md first.\n`);
    const answer = await call('POST', '/api/autopilot/pause', { mode: 'open' });
    assert.equal(answer.status, 409);
    assert.match(answer.body.error?.message ?? '', /^This did not pause the autopilot: its task does not read the file/);
    assert.match(fs.readFileSync(CONTROL_FILE, 'utf8'), /^Autopilot: PAUSED until the founder resumes$/m, 'written all the same');
  });
});
