// Answering from the KFUPM mailbox, in a real windowless Chrome against a fake Outlook page:
// Send was pressed and nobody can see what became of it.
import './env.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import * as act from '../src/actions.ts';
import { findEvent } from '../src/events.ts';
import { newlySent } from '../src/outlook/answer.ts';
import { openFolder, readInbox } from '../src/outlook/page.ts';
import { times } from '../src/outlook/post.ts';
import type { TabRow } from '../src/outlook/watch.ts';
import { SAMI, TEXT, answers, arrives, eventOf, notes, scene } from './answering.ts';
import { fakePage, server } from './fake-outlook.ts';

scene();

test('when Outlook does not show what became of it, the answer counts as sent, the founder is told, and nothing is tried again', async () => {
  for (const how of ['stuck', 'lost'] as const) {
    server.send = how;
    server.pressed = 0;
    notes.length = 0;
    const id = await eventOf(arrives());
    const r = await answers(act.replyToEvent(id, TEXT));
    assert.equal(r.value.sent, true);
    assert.match(r.value.unsure, /Do not send it again/);
    assert.equal(findEvent(id).state, 'handled');
    assert.equal(notes.length, 1);
    assert.match(notes[0]!, /look in Sent Items and Drafts/);
    assert.equal((await answers(act.replyToEvent(id, TEXT))).code, 'already_handled');
    assert.equal(server.pressed, 1);
    server.drafts = [];
  }
});

test('what was there before is no proof: an older email drawn late, the rows of Drafts, the draft itself', async () => {
  const cases: ['lost' | 'kept', (conv: string) => void, RegExp][] = [
    ['lost', (conv) => server.sent.push({ conv, time: 'Mon 12/21/2026 5:55 PM', to: [], cc: [], subject: '', lines: [], links: [], html: '', late: true }), /did not show up in Sent Items/],
    ['kept', () => (server.lingers = true), /its draft is still in Drafts/],
  ];
  for (const [how, set, why] of cases) {
    server.send = how;
    notes.length = 0;
    const mail = arrives();
    const id = await eventOf(mail);
    set(mail.conv);
    const r = await answers(act.replyToEvent(id, TEXT));
    assert.match(r.value.unsure, why, how);
    assert.equal(notes.length, 1, how);
  }
  // One guard at a time: the rows of the folder before are waited out,
  const page = fakePage();
  assert.equal(server.drafts.length, 1);
  await page.evaluate(openFolder, 'drafts' as const);
  const drafts = (await page.evaluate(readInbox)).rows;
  assert.deepEqual(drafts.map((r) => r.draft), [true]);
  assert.ok(await page.evaluate(openFolder, 'sent items' as const));
  const sent = (await page.evaluate(readInbox)).rows;
  assert.ok(sent.length > 1 && sent.every((r) => !r.draft && r.convId !== drafts[0]!.convId));
  // and neither a draft, nor an older email, nor one without a time counts as sent.
  const row = (o: Partial<TabRow>): TabRow => ({ convId: 'c', unread: false, from: '', name: '', subject: '', timeText: '', time: '2026-12-22T09:00', preview: '', tab: null, ...o });
  const since = '2026-12-22T08:30';
  assert.equal(newlySent('c', since, [], [row({})]), true);
  assert.equal(newlySent('c', since, [row({})], [row({}), row({})]), true); // two in one minute
  for (const o of [{ draft: true }, { time: '2026-12-22T08:29' }, { time: null }, { convId: 'other' }]) assert.equal(newlySent('c', since, [], [row(o)]), false, JSON.stringify(o));
  assert.equal(newlySent('c', since, [row({})], [row({})]), false);
});

test('the page freezes right after Send: Relay closes it, the answer counts as sent, and the next look works', async () => {
  const kept = { ...times };
  Object.assign(times, { answerMs: 3000, proofMs: 500 });
  server.send = 'freezes';
  try {
    const id = await eventOf(arrives());
    const r = await answers(act.replyToEvent(id, TEXT));
    assert.match(r.value.unsure, /stopped answering/);
    assert.equal(findEvent(id).state, 'handled');
    assert.equal(server.pressed, 1);
    assert.match(notes[0]!, /look in Sent Items and Drafts/);
  } finally {
    Object.assign(times, kept);
    server.send = 'ok';
  }
  assert.equal((await answers(act.replyToEvent(await eventOf(arrives({ from: SAMI })), TEXT))).value.unsure, undefined);
});
