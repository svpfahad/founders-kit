/** The checklist rows that must not tick too early or block for ever, and a setting the screens do not show. */
// The made-up Mac comes first: it sets the variables HQ reads when it loads.
import { emptyHome, HOME, madeUp, makeTask, OUTREACH, SETTINGS, writeSettings } from './fixtures/setup/world.ts';
import { rig, settle } from './fixtures/setup/rig.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, it } from 'node:test';

const say = await import('../src/setup/messages.ts');

type Rig = ReturnType<typeof rig>;

const ASKS =
  'In the Claude app open Code, Scheduled, this task, then Edit. Set the permission mode to Auto and the folder to your outreach folder. Until then every run stops and waits for you.';

async function saved(values = madeUp(), memory = new Map<string, string>()): Promise<Rig> {
  const answer = await rig({}, memory).call('POST', '/api/setup/save', { values });
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  await settle();
  return rig({}, memory);
}
const row = async (t: Rig, id: string) => (await t.data()).checklist.find((r) => r.id === id)!;
const rendered = (): string => fs.readFileSync(path.join(OUTREACH, '.kit', 'autopilot-SKILL.md'), 'utf8');
const task = (options: { mode?: string; cwd?: string }): void => makeTask({ ...options, text: `---\nname: stage02-autopilot\n---\n\n${rendered()}` });

beforeEach(() => emptyHome());

describe('the row for the scheduled task', () => {
  it('ticks only in permission mode Auto', async () => {
    const t = await saved();
    for (const mode of ['default', 'acceptEdits', 'plan', '']) {
      task({ mode });
      const found = await row(t, 'task');
      assert.equal(found.done, false, mode);
      assert.ok(found.detail.startsWith(ASKS), found.detail);
    }
    task({ mode: 'auto' });
    assert.equal((await row(t, 'task')).done, true);
  });

  it('ticks only with the outreach folder, where HQ can tell', async () => {
    const t = await saved();
    fs.mkdirSync(path.join(HOME, 'Documents'), { recursive: true });
    task({ cwd: path.join(HOME, 'Documents') });
    const wrong = await row(t, 'task');
    assert.equal(wrong.done, false);
    assert.ok(wrong.detail.startsWith(ASKS), wrong.detail);
    for (const cwd of [OUTREACH, `${OUTREACH}/`, '~/Desktop/FounderProject/stage-02-customer-discovery', '']) {
      task({ cwd });
      assert.equal((await row(t, 'task')).done, true, cwd);
    }
  });
});

describe('the calendar row', () => {
  it('is done, with what is missing and how to allow it, when macOS says no', async () => {
    const t = await saved();
    t.switches.calendar = { state: 'denied', message: 'x' };
    const found = await row(t, 'calendar');
    assert.equal(found.done, true);
    assert.equal(found.detail, say.CALENDAR_DENIED);
    assert.match(found.detail, /cannot compare.*System Settings/);
  });

  it('is done on a Mac app that does not read the calendar', async () => {
    const t = await saved();
    t.switches.calendar = { state: 'off', message: 'x' };
    assert.deepEqual([(await row(t, 'calendar')).done, (await row(t, 'calendar')).detail], [true, say.CALENDAR_NONE]);
  });

  it('waits for an answer until "Go on without it"', async () => {
    const memory = new Map<string, string>();
    const t = await saved(madeUp(), memory);
    t.switches.calendar = { state: 'waiting', message: 'macOS is asking.' };
    assert.equal((await row(t, 'calendar')).done, false);
    assert.equal((await t.call('POST', '/api/setup/calendar', { skip: 'yes' })).status, 400);
    const answer = await t.call('POST', '/api/setup/calendar', { skip: true });
    assert.equal(answer.status, 200);
    const found = await row(t, 'calendar');
    assert.deepEqual([found.done, found.detail], [true, say.CALENDAR_SKIPPED]);
    await t.call('POST', '/api/setup/calendar', { skip: false });
    assert.equal((await row(t, 'calendar')).done, false);
  });
});

describe('a setting the screens do not show', () => {
  it('"neverWriteTo" comes through a save from the screens', async () => {
    const memory = new Map<string, string>();
    const values = madeUp();
    values.neverWriteTo = ['someone@example.org', '@example.net'];
    const t = await saved(values, memory);
    assert.deepEqual(JSON.parse(fs.readFileSync(SETTINGS, 'utf8')).neverWriteTo, values.neverWriteTo);
    const shown = (await t.data()).values as unknown as { neverWriteTo?: string[] };
    assert.deepEqual(shown.neverWriteTo, values.neverWriteTo);
    const again = await t.call('POST', '/api/setup/save', { values: shown });
    assert.equal(again.status, 200);
    assert.deepEqual(JSON.parse(fs.readFileSync(SETTINGS, 'utf8')).neverWriteTo, values.neverWriteTo);
  });

  it('an older file without it still loads', async () => {
    const values = madeUp();
    delete values.neverWriteTo;
    writeSettings(values);
    assert.equal((await rig().data()).state, 'checklist');
  });
});
