// Answering from the KFUPM mailbox, in a real windowless Chrome against a fake Outlook page:
// is the message still open, or did the founder answer it, start a draft, or did they write again?
import './env.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import * as act from '../src/actions.ts';
import { findEvent, setEventState } from '../src/events.ts';
import { openFolder } from '../src/outlook/page.ts';
import { loadSnapshot } from '../src/outlook/thread.ts';
import { TEXT, answers, arrives, eventOf, scene } from './answering.ts';
import { GMAIL, fakePage, server } from './fake-outlook.ts';

scene();

test('two messages of one conversation are told apart, and the older one is not answered once they wrote again', async () => {
  const first = arrives({ conv: 'twice', body: 'The first message, with a question in it.' });
  const a = await eventOf(first);
  const b = await eventOf(arrives({ conv: 'twice', body: 'The second message, with the answer in it.' }));
  assert.match(loadSnapshot(a).text, /first message/);
  assert.match(loadSnapshot(b).text, /second message/);
  const early = await answers(act.replyToEvent(a, TEXT));
  assert.equal(early.code, 'newer_message');
  assert.match(early.message!, new RegExp(b));
  assert.equal(server.pressed, 0);
  const thread = await act.threadText(b);
  assert.match(thread, /their last 2 messages[\s\S]*first message[\s\S]*second message/);
  assert.equal((await answers(act.replyToEvent(b, TEXT))).value.sent, true);
  // The answer covers both messages, so the older one is closed with it.
  assert.equal(findEvent(a).state, 'handled');
  assert.equal((await answers(act.replyToEvent(a, TEXT))).code, 'already_handled');
  // Were it still open, the conversation itself would show the answer after both messages.
  setEventState(a, 'new');
  assert.equal((await answers(act.replyToEvent(a, TEXT))).code, 'already_answered');
  assert.equal(server.pressed, 1);
});

test('what the founder answered by hand is not answered again: from Outlook, or from Gmail with the copy in the other tab', async () => {
  const one = arrives();
  const a = await eventOf(one);
  server.sent.unshift({ conv: one.conv, time: 'Tue 12/22/2026 9:30 AM', to: [], cc: [], subject: '', lines: [], links: [], html: '' });
  assert.equal((await answers(act.replyToEvent(a, TEXT))).code, 'already_answered');
  const two = arrives();
  const b = await eventOf(two);
  arrives({ conv: two.conv, from: GMAIL, tab: 'Other', time: 'Tue 12/22/2026 9:31 AM' });
  for (let i = 0; i < 30; i++) arrives({ from: { name: 'News', address: 'news@example.com' }, tab: 'Other', unread: false, time: `Tue 12/22/2026 10:${String(i).padStart(2, '0')} AM` });
  assert.equal((await answers(act.replyToEvent(b, TEXT))).code, 'already_answered');
  assert.equal(server.pressed, 0);
  server.inbox = server.inbox.filter((m) => !(m.from.address === 'news@example.com' && m.time.includes('10:')));
});

test('a draft the founder started by hand stops the answer and is left alone', async () => {
  const mail = arrives();
  const id = await eventOf(mail);
  server.drafts.unshift({ conv: mail.conv, time: 'Tue 12/22/2026 9:40 AM', own: true });
  const r = await answers(act.replyToEvent(id, TEXT));
  assert.equal(r.code, 'outlook_not_sent');
  assert.match(r.message!, /there is a draft in that conversation/);
  assert.equal(server.drafts.length, 1);
  assert.equal(server.pressed, 0);
  server.drafts = [];
});

test('an empty Drafts folder is known as empty, and an empty Sent Items is never believed', async () => {
  const page = fakePage();
  const drafts = () => page.evaluate(openFolder, 'drafts' as const);
  server.drafts = [];
  await page.evaluate(openFolder, 'inbox' as const);
  assert.deepEqual(await drafts(), { items: 0 });
  // Outlook's number can be behind: what is shown counts.
  server.drafts = [{ conv: 'mine', time: 'Tue 12/22/2026 9:00 AM' }];
  await page.evaluate(openFolder, 'inbox' as const);
  assert.deepEqual(await drafts(), { items: 1 });
  await page.evaluate(() => (globalThis as any).document.querySelectorAll('[data-folder-name="drafts"]').forEach((e: any) => e.setAttribute('title', 'Drafts - 0 items (0 unread)')));
  assert.deepEqual(await drafts(), { items: 1 });
  // Nothing at all in Sent Items: an answer of the founder could be missed, so nothing goes out.
  server.drafts = [];
  const id = await eventOf(arrives());
  const all = server.sent;
  server.sent = [];
  const r = await answers(act.replyToEvent(id, TEXT));
  server.sent = all;
  assert.equal(r.code, 'outlook_not_sent');
  assert.match(r.message!, /sent items folder could not be read/);
  assert.equal(server.pressed, 0);
});
