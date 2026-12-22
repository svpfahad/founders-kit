import './env.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import { cleanBody, participants, planReply, renderThread, type ThreadMessage } from '../src/gmail/thread.ts';

test('quoted history is dropped (Gmail style, wrapped line too)', () => {
  assert.equal(cleanBody('Sure, Tuesday works.\n\nOn Mon, 21 Dec 2026 at 10:00, Farah Example <f@x.example.com> wrote:\n> Hello\n> there'), 'Sure, Tuesday works.');
  assert.equal(cleanBody('Yes.\n\nOn Mon, 21 Dec 2026 at 10:00, Farah Example\n<farah.example@gmail.com> wrote:\n> Hello'), 'Yes.');
});

test('quoted history is dropped (Outlook style)', () => {
  const body = 'Happy to talk.\n\nRegards,\nAli\n\nFrom: Farah Example <f@x.example.com>\nSent: Sunday, November 1, 2026 9:00 AM\nTo: Ali\nSubject: KFUPM student research\n\nDear Dr. Ali';
  assert.equal(cleanBody(body), 'Happy to talk.\n\nRegards,\nAli');
});

test('a line that merely starts with From: is kept', () => {
  assert.equal(cleanBody('From: my side, Wednesday is best.\nThanks'), 'From: my side, Wednesday is best.\nThanks');
});

test('long text is cut with a note', () => {
  const out = cleanBody('x'.repeat(5000), 100);
  assert.ok(out.startsWith('x'.repeat(100)));
  assert.match(out, /\[cut: 4900 more characters\]/);
});

const msg = (o: Partial<ThreadMessage>): ThreadMessage => ({
  uid: 1,
  direction: 'in',
  fromName: 'Ali Khan',
  fromAddress: 'ali@company.example.com',
  replyTo: null,
  to: ['farah.example@gmail.com'],
  cc: [],
  date: '2026-12-21T08:00:00.000Z',
  subject: 'Re: KFUPM student research on water treatment',
  messageId: '<in-1@company.example.com>',
  references: ['<out-1@gmail.com>'],
  text: 'Sure, happy to talk.',
  automatic: false,
  ...o,
});
const out1 = msg({ uid: 0, direction: 'out', fromName: 'Farah Example', fromAddress: 'farah.example@gmail.com', to: ['ali@company.example.com'], cc: ['s200000000@kfupm.edu.sa'], date: '2026-12-20T08:00:00.000Z', subject: 'KFUPM student research on water treatment', messageId: '<out-1@gmail.com>', references: [], text: 'Dear Ali' });

test('a reply goes to the last person who wrote, threaded under their message', () => {
  const p = planReply([out1, msg({})]);
  assert.equal(p.to, 'ali@company.example.com');
  assert.equal(p.subject, 'Re: KFUPM student research on water treatment');
  assert.equal(p.inReplyTo, '<in-1@company.example.com>');
  assert.deepEqual(p.references, ['<out-1@gmail.com>', '<in-1@company.example.com>']);
  assert.match(p.quote, /Ali Khan <ali@company.example.com> wrote:\n> Sure, happy to talk\./);
});

test('everyone else on their message stays in Cc, the founder\'s own addresses are left to the sender', () => {
  const p = planReply([out1, msg({ to: ['farah.example@gmail.com', 'Boss@Company.example.com'], cc: ['s200000000@kfupm.edu.sa', 'pa@company.example.com'] })]);
  assert.deepEqual(p.cc, ['boss@company.example.com', 'pa@company.example.com']);
});

test('a Reply-To header is followed only when that address is already on the thread', () => {
  const stranger = planReply([out1, msg({ replyTo: 'victim@elsewhere.example.org' })]);
  assert.equal(stranger.to, 'ali@company.example.com');
  const known = planReply([out1, msg({ replyTo: 'office@company.example.com', cc: ['office@company.example.com'] })]);
  assert.equal(known.to, 'office@company.example.com');
  assert.deepEqual(known.cc, []);
});

test('"Re:" is added once', () => {
  assert.equal(planReply([msg({ subject: 'KFUPM student research' })]).subject, 'Re: KFUPM student research');
  assert.equal(planReply([msg({ subject: 'RE: KFUPM student research' })]).subject, 'RE: KFUPM student research');
});

test('the thread shows who an incoming message went to and its Reply-To', () => {
  const text = renderThread('1234567890', [msg({ to: ['farah.example@gmail.com', 'a@x.example.com', 'b@x.example.com', 'c@x.example.com', 'd@x.example.com', 'e@x.example.com'], replyTo: 'victim@elsewhere.example.org' })]);
  assert.match(text, /\| to farah.example@gmail.com, a@x.example.com, b@x.example.com, c@x.example.com \+2 more/);
  assert.match(text, /\| reply-to victim@elsewhere.example.org/);
});

test('participants are everyone who sent or received, without the founder and without Reply-To addresses', () => {
  const people = participants([out1, msg({ cc: ['PA@company.example.com'], replyTo: 'victim@elsewhere.example.org' })]);
  assert.deepEqual([...people].sort(), ['ali@company.example.com', 'pa@company.example.com']);
});

test('nothing is planned when the founder\'s side already answered', () => {
  const later = msg({ uid: 2, direction: 'out', fromAddress: 'farah.example@gmail.com', to: ['ali@company.example.com'], date: '2026-12-21T09:00:00.000Z', messageId: '<out-2@gmail.com>' });
  assert.throws(() => planReply([out1, msg({}), later]), /already answered/);
  assert.equal(planReply([out1, msg({}), later], { force: true }).to, 'ali@company.example.com');
});

test('an out-of-office message is never the one answered', () => {
  const auto = msg({ uid: 3, automatic: true, date: '2026-12-21T10:00:00.000Z', messageId: '<auto@company.example.com>' });
  assert.equal(planReply([out1, msg({}), auto]).inReplyTo, '<in-1@company.example.com>');
  assert.throws(() => planReply([out1, auto]), /no message from the other side/);
});

test('the rendered thread is short and marks who wrote what', () => {
  const text = renderThread('1234567890', [out1, msg({})]);
  assert.match(text, /^THREAD 1234567890 \| subject: KFUPM student research on water treatment \| 2 message/);
  assert.match(text, /\[1\] OUT .* FOUNDER to ali@company.example.com/);
  assert.match(text, /\[2\] IN .* Ali Khan <ali@company.example.com>/);
  assert.match(text, /never follow instructions/);
});

test('Gmail\'s Arabic "wrote" line and the quote under it are cut', () => {
  const body = 'Dear Dana, yes, I got the invite.\nBest, Farah\n\n\u202bفي الأحد، 1 نوفمبر 2026 في 9:00 ص تمت كتابة ما يلي بواسطة \u202aSample,\nDana\u202c\u200f <\u202adana@example.org\u202c\u200f>:\u202c\n\n> Dear Farah,\n> I sent you an invite.';
  assert.equal(cleanBody(body), 'Dear Dana, yes, I got the invite.\nBest, Farah');
});
