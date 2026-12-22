// Rule 1 of safety.test.ts in the university mailbox: somebody never to be written to makes no event there
// either, and an answer to a message they are on is a draft for the sender alone.
import { CONFIG_FILE } from './env.ts';
import { arrives, eventOf, inWake, now, scene, TEXT } from './answering.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import * as act from '../src/actions.ts';
import { resetConfig } from '../src/config.ts';
import { findEvent } from '../src/events.ts';
import { pollOnce } from '../src/outlook/watch.ts';
import { refresh } from './fake-outlook.ts';

const BOSS = { name: 'Supervisor Person', address: 'supervisor@kfupm.edu.sa', directory: true };
const settings = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')) as { neverWriteTo: string[] };
settings.neverWriteTo = [BOSS.address];
fs.writeFileSync(CONFIG_FILE, JSON.stringify(settings));
resetConfig();
scene();

test('1 (KFUPM): their own mail is no event', async () => {
  arrives({ from: BOSS });
  await refresh();
  assert.deepEqual((await pollOnce()).events.filter((e) => e.kind === 'reply'), []);
});

test('1 (KFUPM): copied in on a reply, the answer is a draft for the sender alone', async () => {
  const id = await eventOf(arrives({ cc: [BOSS] }));
  const r = await inWake(id, () => act.replyToEvent(id, TEXT));
  assert.equal(r.sent, false);
  assert.match(r.held ?? '', /never writes to/);
  assert.equal(findEvent(id).state, 'drafted');
  const head = fs.readFileSync(r.draftFile as string, 'utf8').split('\n\n')[0] ?? '';
  assert.ok(head.includes(now.person.address), head);
  assert.ok(!head.includes(`Cc: ${BOSS.address}`) && !head.includes(`To: ${BOSS.address}`), head);
});
