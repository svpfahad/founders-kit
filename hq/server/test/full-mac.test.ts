/* The other end from new-mac.test.ts: a Mac that has everything HQ reads. */
import { installControls } from './helpers/control.ts';
import { DATA_DIR, HOME_COPY } from './helpers/env-copy.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { feedFileIn, sampleFeed } from './helpers/feed.ts';

installControls();
fs.writeFileSync(feedFileIn(HOME_COPY), JSON.stringify(sampleFeed()));
fs.writeFileSync(path.join(DATA_DIR, 'calendar.json'), JSON.stringify({ version: 1, writtenAt: new Date().toISOString(), access: 'full', calendars: [], events: [] }));

const screens = await import('../src/screens.ts');
const { must } = await import('./helpers/util.ts');

describe('a Mac with everything on it', () => {
  const b = screens.gather(new Date());

  it('reads every source, with no "Nothing yet."', () => {
    const sources = screens.buildHealth(b).sources;
    for (const id of ['feed', 'tasks', 'chats', 'usage', 'calendar']) assert.equal(must(sources.find((s) => s.id === id), id).state, 'ok', id);
    assert.deepEqual(sources.filter((s) => s.state === 'none'), []);
  });

  it('knows the autopilot task, and can pause it', () => {
    const autopilot = screens.autopilotSummary(b);
    assert.deepEqual([autopilot.task, autopilot.stepMissing, autopilot.enabled, autopilot.controllable], [undefined, undefined, true, true]);
  });
});
