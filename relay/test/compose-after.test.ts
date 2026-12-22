// Answering from the KFUPM mailbox, in a real windowless Chrome against a fake Outlook page:
// the moment of Send, a question instead of sending, the rehearsal, and the switches.
import './env.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import * as act from '../src/actions.ts';
import * as browser from '../src/browser.ts';
import { writeMode } from '../src/control.ts';
import { findEvent, readEvents } from '../src/events.ts';
import { answerForm, startAnswer, writeAnswer, type FormRead } from '../src/outlook/compose.ts';
import { openMessage } from '../src/outlook/page.ts';
import { askWatcher } from '../src/outlook/post.ts';
import { trial } from '../src/outlook/trial.ts';
import { LINES, TEXT, answers, arrives, eventOf, notes, now, scene, sentLines } from './answering.ts';
import { setKfupm } from './env.ts';
import { GMAIL, ME, fakePage, server } from './fake-outlook.ts';

scene();

test('after the question about a forgotten attachment nothing was sent, unless the email shows up all the same', async () => {
  const id = await eventOf(arrives());
  const before = server.sent.length;
  server.send = 'asks';
  const r = await answers(act.replyToEvent(id, TEXT));
  assert.equal(r.code, 'outlook_not_sent');
  assert.match(r.message!, /forgotten to attach a file/);
  assert.equal(server.sent.length, before);
  assert.deepEqual(server.drafts, []);
  assert.equal(findEvent(id).state, 'new');
  server.send = 'asks-late'; // it leaves about a second later, long after the form was thrown away
  const s = await answers(act.replyToEvent(id, TEXT));
  assert.equal(s.message, undefined);
  assert.deepEqual([s.value.sent, s.value.unsure], [true, undefined]);
  assert.equal(server.sent.length, before + 1);
  assert.equal(findEvent(id).state, 'handled');
});

test('every other dialog is left alone: its Cancel could stop the email that is on its way', async () => {
  for (const how of ['tip', 'sending'] as const) {
    server.send = how;
    const before = server.sent.length;
    const r = await answers(act.replyToEvent(await eventOf(arrives()), TEXT));
    assert.deepEqual([r.value?.sent, r.value?.unsure], [true, undefined], how);
    assert.equal(server.sent.length, before + 1);
  }
  assert.equal(server.clicked, 0);
});

test('a form that cannot be thrown away is told to the founder, and its draft stops the next answer there', async () => {
  server.noDiscard = true;
  const mail = arrives({ cc: [GMAIL, { name: 'Lab seven', address: 'lab7@uni.example.com', kindOnForm: 'PublicDL' }] });
  const id = await eventOf(mail);
  const r = await answers(act.replyToEvent(id, TEXT));
  assert.equal(r.code, 'only_sender');
  assert.match(r.message!, /mailing list[\s\S]*still in Outlook's Drafts/);
  assert.equal(notes.length, 1);
  assert.match(notes[0]!, /could not throw its draft away/);
  assert.equal(server.drafts.length, 1);
  assert.match((await answers(act.replyToEvent(id, TEXT))).message!, /there is a draft in that conversation/);
  assert.equal(server.pressed, 0);
});

test('in a wake, an answer that cannot go out is kept as a draft that says why', async () => {
  const id = await eventOf(arrives());
  server.send = 'asks';
  process.env.RELAY_WAKE = '1';
  process.env.RELAY_WAKE_EVENTS = id;
  try {
    const r = await answers(act.replyToEvent(id, TEXT));
    assert.equal(r.value.sent, false);
    assert.match(r.value.held, /forgotten to attach a file/);
    assert.match(fs.readFileSync(r.value.draftFile, 'utf8'), /Not sent by Relay, because it could not be sent[\s\S]*Dear Dr Noor/);
    assert.equal(findEvent(id).state, 'drafted');
  } finally {
    delete process.env.RELAY_WAKE;
    delete process.env.RELAY_WAKE_EVENTS;
  }
});

test('Send is pressed only while the form holds exactly what was approved', async () => {
  const mail = arrives();
  await eventOf(mail);
  const page = fakePage();
  assert.equal((await page.evaluate(openMessage, { convId: mail.conv, timeText: mail.time, from: mail.from.address })).ok, true);
  assert.deepEqual(await page.evaluate(startAnswer, 'Reply all' as const), { why: '', ours: true });
  assert.equal((await page.evaluate(startAnswer, 'Reply all' as const)).ours, false); // a form that is open is not taken over
  assert.equal(await page.evaluate(writeAnswer, ['Hello,', '', 'One line.']), '');
  const approved = (await page.evaluate(answerForm, null)).form;
  assert.deepEqual([approved.lines, approved.from, approved.quoteFrom, approved.send], [['Hello,', 'One line.'], ME.address, now.person.address, true]);
  const changes: [string, (form: FormRead) => void][] = [
    ['another recipient', (f) => f.cc.push({ name: 'x', address: 'x@y-org.example.com' })],
    ['another text', (f) => (f.lines[1] = 'Another line.')],
    ['another subject', (f) => (f.subject = 'RE: something else')],
    ['another message', (f) => (f.quoteText = 'something else')],
  ];
  for (const [what, change] of changes) {
    const other = structuredClone(approved);
    change(other);
    assert.equal((await page.evaluate(answerForm, other)).pressed, false, what);
  }
  assert.equal(server.pressed, 0);
  server.send = 'stuck';
  assert.equal((await page.evaluate(answerForm, approved)).pressed, true);
  await page.waitForTimeout(100);
  assert.equal(server.pressed, 1);
  await browser.closeReader();
  server.drafts = [];
});

test('a rehearsal does everything but Send, on an own copy and on a real reply', async () => {
  const own = arrives({ from: GMAIL, to: [now.person], cc: [ME], subject: 'KFUPM student research' });
  const before = server.sent.length;
  const a = await answers(trial({}));
  assert.equal(a.message, undefined);
  assert.equal(a.value.outcome.sent, 'no');
  assert.deepEqual([a.value.outcome.form.to[0].address, a.value.outcome.form.cc[0].address], [GMAIL.address, ME.address]);
  assert.equal(server.inbox.find((m) => m.conv === own.conv)!.unread, true);
  const mail = arrives();
  const id = await eventOf(mail);
  server.sent.unshift({ conv: mail.conv, time: 'Tue 12/22/2026 9:50 AM', to: [], cc: [], subject: '', lines: [], links: [], html: '' });
  const b = await answers(trial({ event: id }));
  // After an answer the rehearsal stops where the real one would: nothing is opened.
  assert.match(b.message!, /already answered/);
  assert.equal(findEvent(id).state, 'new');
  assert.equal(server.pressed, 0);
  assert.equal(server.sent.length, before + 1);
  assert.deepEqual(server.drafts, []);
});

test('the test between the founder\'s own two addresses goes out in watch mode, and writes down what Outlook showed after Send', async () => {
  writeMode('watch');
  try {
    const own = arrives({ from: GMAIL, to: [ME], cc: [], subject: 'Relay test 14 Mar 10:00' });
    const ask = () => answers(askWatcher({ event: '', subject: own.subject!, text: TEXT, test: 'send' }));
    const r = await ask();
    assert.equal(r.message, undefined);
    assert.equal(r.value.sent, 'yes');
    const mail = server.sent[0]!;
    assert.deepEqual([mail.conv, mail.to, mail.cc], [own.conv, [GMAIL.address], [ME.address]]);
    assert.deepEqual(mail.lines, LINES);
    assert.ok(r.value.trace.some((l: string) => /^\d+\.\d s after Send: the form is closed$/.test(l)), r.value.trace.join('\n'));
    assert.match(r.value.trace.at(-1), /Drafts shows nothing; Sent Items shows 2026-12-22T/);
    assert.deepEqual([sentLines().at(-1)!.kind, sentLines().at(-1)!.to], ['test', GMAIL.address]);
    // With a question after Send, the record says so, and is there although nothing was sent.
    server.send = 'asks';
    const asked = await ask();
    assert.equal(asked.code, 'outlook_not_sent');
    assert.match(asked.message!, /after Send: Outlook says "[^"]*forgotten to attach a file[^"]*"; the way back was chosen/);
    assert.equal(notes.length, 0);
  } finally {
    writeMode('live');
  }
});

test('watch mode and the switch: without both, nothing is handed to the watcher', async () => {
  const id = await eventOf(arrives());
  setKfupm({ send: false });
  assert.match((await answers(act.replyToEvent(id, TEXT))).message!, /cannot send from the KFUPM mailbox yet/);
  setKfupm({ send: true });
  writeMode('watch');
  const r = await answers(act.replyToEvent(id, TEXT));
  assert.deepEqual([r.value.sent, r.value.drafted], [false, true]);
  writeMode('live');
  assert.equal(server.pressed, 0);
  assert.equal(readEvents().find((e) => e.id === id)!.state, 'drafted');
});
