// Answering from the KFUPM mailbox, in a real windowless Chrome against a fake Outlook page:
// what is typed, to whom, and who on the form stops it. The other parts: compose-open, compose-after, compose-unsure.
import './env.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import * as act from '../src/actions.ts';
import { findEvent } from '../src/events.ts';
import { loadSnapshot, otherSender } from '../src/outlook/thread.ts';
import { LINES, SAMI, TEXT, answers, arrives, eventOf, inWake, notes, now, scene, sentLines } from './answering.ts';
import { write } from './env.ts';
import { GMAIL, ME, fakePage, server, type Mail, type Person } from './fake-outlook.ts';

scene();

test('an answer goes out as Reply all with the Gmail address in Cc, exactly as written, and the mailbox looks untouched', async () => {
  const mail = arrives({ cc: [] });
  const id = await eventOf(mail);
  const r = await answers(act.replyToEvent(id, TEXT));
  assert.equal(r.message, undefined);
  assert.equal(r.value.sent, true);
  assert.equal(r.value.unsure, undefined);
  assert.equal(server.sent.length, 2);
  const out = server.sent[0]!;
  assert.equal(out.conv, mail.conv);
  assert.deepEqual([out.to, out.cc], [[now.person.address], [GMAIL.address]]);
  assert.equal(out.subject, 'RE: KFUPM student research');
  assert.deepEqual(out.lines, LINES); // no signature, no missing line
  assert.deepEqual(out.links, ['https://meet.google.com/abc-defg-hij']); // the full stop is not part of the link
  assert.equal(findEvent(id).state, 'handled');
  assert.deepEqual(sentLines().at(-1), { ...sentLines().at(-1), kind: 'reply', channel: 'kfupm', to: now.person.address, cc: [GMAIL.address], eventId: id, thread: mail.conv });
  assert.equal(server.pressed, 1);
  assert.deepEqual(server.drafts, []);
  assert.equal(server.inbox.find((m) => m.conv === mail.conv)!.unread, true); // it was unread before
  assert.equal(new URL(fakePage().url()).pathname, '/mail/inbox');
  assert.deepEqual(notes, []);
  // A second answer to the same event is refused before anything is asked.
  assert.equal((await answers(act.replyToEvent(id, TEXT))).code, 'already_handled');
});

test('a colleague of the university is recognised by the address behind the name, and Gmail in To is enough', async () => {
  const mail = arrives({ from: SAMI, to: [ME, GMAIL], cc: [], unread: false });
  const id = await eventOf(mail);
  const r = await answers(act.replyToEvent(id, TEXT));
  assert.equal(r.message, undefined);
  assert.deepEqual([server.sent[0]!.to, server.sent[0]!.cc], [[SAMI.address, GMAIL.address], []]);
  assert.equal(server.inbox.find((m) => m.conv === mail.conv)!.unread, false);
});

test('the people on a message are read even when Outlook draws them late', async () => {
  server.peopleAfterMs = 1800;
  const id = await eventOf(arrives({ to: [ME, { name: 'Colleague One', address: 'one@uni.example.com' }] }));
  server.peopleAfterMs = 400;
  assert.equal(otherSender(loadSnapshot(id)), null); // the opened message and its row agree on the sender
  assert.match(loadSnapshot(id).to, /Colleague One/);
  assert.match(loadSnapshot(id).cc, /Farah Example/);
});

test('a recipient is what Outlook keeps, never what the name says; a hidden person or too many people stop it', async () => {
  const cases: [Partial<Mail>, RegExp][] = [
    [{ cc: [GMAIL, { name: 'Somebody Unknown', address: '', nameless: true }] }, /no address, or more than one, for Somebody Unknown/],
    [{ to: [ME, { name: 'Purchasing <desk@uni.example.com>', address: 'other@else-org.example.com' }] }, /more than one, for Purchasing/],
    // The Gmail address is only written on this one: the copy would go to a stranger.
    [{ cc: [{ name: 'Farah <farah.example@gmail.com>', address: 'stranger@evil.example' }] }, /more than one, for Farah/],
    [{ replyTo: [{ name: now.person.name, address: 'stranger@evil.example' }] }, /stranger@evil.example is on the form but is not shown on their message/],
    [{ cc: [GMAIL, ...[1, 2, 3, 4, 5, 6].map((i) => ({ name: `Person ${i}`, address: `p${i}@uni.example.com` }))] }, /6 other people/],
  ];
  for (const [mail, why] of cases) {
    const id = await eventOf(arrives(mail));
    const r = await answers(act.replyToEvent(id, TEXT));
    assert.equal(r.code, mail.replyTo ? 'only_sender' : 'outlook_not_sent');
    assert.match(r.message!, why);
    assert.equal(findEvent(id).state, 'new');
  }
  // Others who are shown on the message do get the answer.
  const id = await eventOf(arrives({ to: [ME, { name: 'Colleague One', address: 'one@uni.example.com' }] }));
  assert.equal((await answers(act.replyToEvent(id, TEXT))).value.sent, true);
  assert.deepEqual(server.sent[0]!.to, [now.person.address, 'one@uni.example.com']);
  assert.equal(server.pressed, 1);
  assert.deepEqual(server.drafts, []); // each form was thrown away with its draft
});

test('a mailing list on the message: no form is opened, and the draft is for the sender alone', async () => {
  const pressed = server.pressed;
  const lists: [Person, RegExp][] = [
    [{ name: 'History Department', address: 'history@uni.example.com', kind: 'PublicDL' }, /history@uni.example.com is a mailing list/],
    [{ name: 'Lab seven', address: 'lab7@uni.example.com', kind: 'GroupMailbox' }, /lab7@uni.example.com is a mailing list/],
    // Outlook calls a shared mailbox of the university a plain "Mailbox", so the name counts as well.
    [{ name: 'All Students', address: 'news@kfupm.edu.sa', kind: 'Mailbox' }, /news@kfupm.edu.sa sounds like a mailing list/],
    [{ name: 'ART', address: 'arts-faculty@kfupm.edu.sa', directory: true }, /arts-faculty@kfupm.edu.sa sounds like/],
    [{ name: 'جميع الطلاب', address: 'x1@kfupm.edu.sa', directory: true }, /x1@kfupm.edu.sa sounds like/],
    [{ name: 'KFUPM News', address: 'allstudents@kfupm.edu.sa', directory: true }, /allstudents@kfupm.edu.sa sounds like/],
    [{ name: 'طلبة الهندسة', address: 'x2@kfupm.edu.sa', directory: true }, /x2@kfupm.edu.sa sounds like/],
  ];
  for (const [i, [who, why]] of lists.entries()) {
    now.person = { name: `Dr Lina ${'ABCDEFGH'[i]}`, address: `lina${i}@uni.example.com` }; // three answers to one person are the most
    const id = await eventOf(arrives({ cc: [GMAIL, who] }));
    const drafts = server.drafts.length;
    const r = await act.replyToEvent(id, TEXT);
    assert.equal(r.sent, false);
    assert.match(r.held!, why);
    const draft = fs.readFileSync(r.draftFile!, 'utf8');
    assert.match(draft, /with Reply, to the sender only/);
    assert.match(draft, new RegExp(`Do NOT use Reply all: ${why.source}`));
    assert.equal(findEvent(id).state, 'drafted');
    assert.equal(server.drafts.length, drafts);
  }
  assert.equal(server.pressed, pressed);
});

test('a recipient of whom the form does not say that it is one mailbox stops the answer', async () => {
  const cases: [Person, RegExp][] = [
    [{ name: 'Lab seven', address: 'lab7@uni.example.com', kindOnForm: 'PublicDL' }, /lab7@uni.example.com is a mailing list/],
    [{ name: 'Lab eight', address: 'lab8@uni.example.com', kindOnForm: '' }, /does not say whether lab8@uni.example.com is one person/],
    [{ name: 'Lab nine', address: 'lab9@uni.example.com', kindOnForm: 'PublicFolder' }, /does not say whether lab9@uni.example.com/],
    // Outlook knows everybody at the university. An address there that it takes for an outside one can be anything.
    [{ name: 'Lab ten', address: 'lab10@kfupm.edu.sa', kind: 'OneOff' }, /does not say whether lab10@kfupm.edu.sa/],
    [{ name: 'Lab eleven', address: 'lab11@lists.kfupm.edu.sa' }, /does not say whether lab11@lists.kfupm.edu.sa/],
  ];
  for (const [who, why] of cases) {
    const id = await eventOf(arrives({ cc: [GMAIL, who] }));
    const r = await answers(act.replyToEvent(id, TEXT));
    assert.equal(r.code, 'only_sender');
    assert.match(r.message!, why);
    assert.equal(findEvent(id).state, 'new');
  }
  assert.equal(server.pressed, 0);
  assert.deepEqual(server.drafts, []); // each form was thrown away with its draft
  // A colleague of the university whom Outlook knows gets the answer, and so does a sender of whatever kind.
  now.person = { ...now.person, kindOnForm: '' };
  const id = await eventOf(arrives({ cc: [GMAIL, SAMI] }));
  assert.equal((await answers(act.replyToEvent(id, TEXT))).value?.sent, true);
  assert.deepEqual(server.sent[0]!.cc, [GMAIL.address, SAMI.address]);
});

test('an address that only a Reply-To line brings in: the draft is for the sender alone, never "Reply all"', async () => {
  const lists: [Person, RegExp][] = [
    [{ name: 'Somebody', address: 'stranger@evil.example' }, /stranger@evil.example is on the form but is not shown on their message/],
    [{ name: 'All Students', address: 'all-students@kfupm.edu.sa', kind: 'PublicDL' }, /all-students@kfupm.edu.sa is on the form but is not shown/],
  ];
  for (const [who, why] of lists) {
    const id = await eventOf(arrives({ to: [ME], replyTo: [who] }));
    const r = await inWake(id, () => answers(act.replyToEvent(id, TEXT)));
    assert.equal(r.value?.sent, false);
    const draft = fs.readFileSync(r.value.draftFile!, 'utf8');
    assert.match(draft, /with Reply, to the sender only/);
    assert.match(draft, new RegExp(`Do NOT use Reply all: ${why.source}`));
    assert.match(draft, new RegExp(`it must hold ${now.person.address} and nobody else`)); // "Reply" follows a Reply-To line too
  }
  assert.equal(server.pressed, 0);
});

test('a sender that is itself a mailing list gets no answer', async () => {
  now.person = { name: 'Research Office', address: 'research@kfupm.edu.sa', kind: 'PublicDL' };
  const id = await eventOf(arrives());
  const r = await answers(act.replyToEvent(id, TEXT));
  assert.equal(r.code, 'outlook_not_sent');
  assert.match(r.message!, /research@kfupm.edu.sa is a mailing list/);
  assert.equal(server.pressed, 0);
});

test('someone marked "do not contact" gets nothing, and the draft is for the sender alone', async () => {
  write('contacts.csv', 'name,email,status\nRana Blocked,rana@other-org.example.com,DO NOT CONTACT\n');
  const rana = { name: 'Purchasing', address: 'rana@other-org.example.com' };
  const head = (file: string) => fs.readFileSync(file, 'utf8').split('\n\n')[0]!;
  // Shown on the message, under a name that says nothing: seen before any form is opened.
  const shown = await answers(act.replyToEvent(await eventOf(arrives({ to: [ME, rana] })), TEXT));
  assert.equal(shown.value.sent, false);
  assert.match(shown.value.held, /Rana Blocked \(rana@other-org\.example\.com\) is on their message/);
  assert.match(head(shown.value.draftFile), /with Reply, to the sender only[\s\S]*Do NOT use Reply all/);
  // Asked for in a Reply-To line: seen on the form only.
  const id = await eventOf(arrives({ replyTo: [rana] }));
  process.env.RELAY_WAKE = '1';
  process.env.RELAY_WAKE_EVENTS = id;
  try {
    const hidden = await answers(act.replyToEvent(id, TEXT));
    assert.equal(hidden.value.sent, false);
    assert.match(hidden.value.held, /^it could not be sent: Rana Blocked \(rana@other-org\.example\.com\) is on the message/);
    assert.match(head(hidden.value.draftFile), /with Reply, to the sender only[\s\S]*Do NOT use Reply all/);
  } finally {
    delete process.env.RELAY_WAKE;
    delete process.env.RELAY_WAKE_EVENTS;
  }
  assert.equal(server.pressed, 0);
  assert.deepEqual(server.drafts, []);
  write('contacts.csv', 'name,email,status\n');
});
