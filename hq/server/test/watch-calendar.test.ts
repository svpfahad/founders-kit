import { DATA_DIR } from './helpers/env-copy.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const { Hub, startWatching } = await import('../src/events.ts');

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('watching the calendar file in HQ\'s data folder', () => {
  it('tells Home, Outreach and Health when calendar.json changes, and nothing for the other files there', async () => {
    const hub = new Hub();
    const events: string[][] = [];
    hub.subscribe((event) => {
      if (event.type === 'changed') events.push(event.screens);
    });
    const stop = startWatching(hub);
    try {
      await wait(800); // the first attach marks every screen as changed
      events.length = 0;
      fs.writeFileSync(path.join(DATA_DIR, 'hq.sqlite-wal'), 'x');
      await wait(900);
      assert.deepEqual(events, [], 'the database files are not the calendar');
      fs.writeFileSync(path.join(DATA_DIR, 'calendar.json'), '{}');
      await wait(900);
      assert.equal(events.length, 1);
      assert.deepEqual([...(events[0] ?? [])].sort(), ['health', 'home', 'outreach']);
    } finally {
      stop();
    }
  });
});
