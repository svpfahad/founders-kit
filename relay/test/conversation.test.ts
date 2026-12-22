// Which mails of one Gmail thread belong together. Made-up people only.
import './env.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import { conversationOf, conversations, sameFirm, type Light } from '../src/gmail/conversation.ts';

const OWN = 's200000000@kfupm.edu.sa';
const GMAIL = 'farah.example@gmail.com';
let n = 0;
const mail = (from: string, to: string, o: Partial<Light> = {}): Light => {
  const uid = ++n;
  return { uid, messageId: `<${uid}@x>`, names: [], from, to: to.split(' ').filter(Boolean), cc: [], subject: from === OWN || from === GMAIL ? 'KFUPM student research' : 'Re: KFUPM student research', at: new Date(1_790_000_000_000 + uid * 60_000).toISOString(), own: from === OWN || from === GMAIL, sent: from === GMAIL, draft: false, ...o };
};
const ids = (mails: Light[] | null) => mails?.map((m) => m.messageId) ?? null;
const of = (mails: Light[], m: Light) => ids(conversationOf(mails, m));

test('one conversation stays whole, whatever its programs name', () => {
  const first = mail(OWN, 'a@firm-a.example');
  const plain = mail('a@firm-a.example', OWN);
  const elsewhere = mail('assistant@office.example', OWN);
  const colleague = mail('b@firm-a.example', OWN, { names: ['<a mail that never came to Gmail>'.replaceAll(' ', '-')] });
  const again = mail(OWN, 'a@firm-a.example');
  const retyped = mail(OWN, 'assistant@office.example', { subject: 'Re: KFUPM student research' });
  const passedOn = mail(GMAIL, 'friend@else.example', { subject: 'Fwd: KFUPM student research' });
  const helpdesk = mail('help@tickets.example', OWN, { names: ['<ticket-7@tickets.example>'] });
  const all = [first, plain, elsewhere, colleague, again, retyped, passedOn, helpdesk];
  assert.deepEqual(conversations(all), [all]);
  assert.equal(conversationOf(all, plain), null);
  assert.deepEqual(conversations([]), [[]]);
});

test('first emails to different people make a pile, and each person has their own part', () => {
  const [a, b] = [mail(OWN, 'a@firm-a.example'), mail(OWN, 'b@firm-b.example')];
  const answerA = mail('a@firm-a.example', OWN, { names: [a.messageId!] });
  const plainB = mail('B@firm-b.example'.toLowerCase(), OWN);
  const first = mail(OWN, 'a@firm-a.example', { names: [a.messageId!, answerA.messageId!] });
  const more = mail('a@firm-a.example', OWN, { names: [first.messageId!] });
  const all = [a, b, answerA, plainB, first, more];
  assert.equal(conversations(all).length, 3);
  assert.deepEqual(of(all, answerA), ids([a, answerA, first, more]));
  assert.deepEqual(of(all, plainB), ids([b, plainB]), "an answer that names nothing goes with the founder's mail to them");
  // By the address alone, and by an address written in another way.
  assert.deepEqual(ids(conversationOf(all, { from: 'A+x@firm-a.example' })), ids([a, answerA, first, more]));
  assert.deepEqual(conversationOf(all, { from: 'nobody@else.example' }), []);
});

test('two answers to a mail that is not in Gmail belong together', () => {
  const pile = [mail(OWN, 'a@firm-a.example'), mail(OWN, 'b@firm-b.example')];
  const one = mail('c@firm-c.example', OWN, { names: ['<gone@kfupm>'] });
  const two = mail('d@firm-c.example', OWN, { names: ['<gone@kfupm>', '<also-gone@firm-c>'] });
  assert.deepEqual(of([...pile, one, two], two), ids([one, two]));
});

test('a colleague in Cc of many puts no strangers together', () => {
  const C = 'helper@partner.example';
  const first = ['a', 'b', 'c'].map((x) => mail(OWN, `${x}@firm-${x}.example`, { cc: [C] }));
  const answers = ['a', 'b', 'c'].map((x, i) => mail(`${x}@firm-${x}.example`, OWN, { cc: [C], names: [first[i]!.messageId!] }));
  const [inA, inB] = [0, 1].map((i) => mail(C, OWN, { names: [first[i]!.messageId!] }));
  const plain = mail(C, OWN);
  const all = [...first, ...answers, inA!, inB!, plain];
  assert.deepEqual(of(all, inA!), ids([first[0]!, answers[0]!, inA!, plain]), 'the mail to A, and nothing of B and C');
  assert.deepEqual(of(all, answers[1]!), ids([first[1]!, answers[1]!, inB!]));
  assert.deepEqual(of(all, plain), ids([plain]), 'nobody can say which of the three it answers');
  // In Cc of one alone it can only be that one.
  const one = [mail(OWN, 'd@firm-d.example', { cc: ['e@firm-d.example'] }), mail(OWN, 'f@firm-f.example')];
  const answer = mail('e@firm-d.example', OWN);
  assert.deepEqual(of([...one, answer], answer), ids([one[0]!, answer]));
});

test("the founder's own addresses, the witness and mail robots join nothing", () => {
  const pile = ['a', 'b'].map((x) => mail(OWN, `${x}@firm-${x}.example`, { cc: [GMAIL, 'witness@example.org'] }));
  for (const who of [OWN, GMAIL, 'witness@example.org', 'postmaster@mail.example.com']) {
    const m = mail(who, `${OWN} b@firm-b.example`, { subject: 'Re: KFUPM student research' });
    const bounce = mail(who, OWN, { names: [pile[0]!.messageId!], subject: 'Undeliverable: x' });
    assert.deepEqual(of([...pile, m], m), ids([m]), who);
    assert.deepEqual(of([...pile, m, bounce], bounce), ids([pile[0]!, bounce]), who);
  }
});

test('the thread after a full one: follow-ups and answers to mails that are not there', () => {
  // Gmail begins a new thread after 100 mails. Whatever belongs to the old one goes on in the new one.
  const followUps = ['a', 'b'].map((x) => mail(GMAIL, `${x}@firm-${x}.example`, { names: [`<first-${x}@kfupm>`], subject: 'Re: KFUPM student research' }));
  const answer = mail('a@firm-a.example', GMAIL, { names: ['<first-a@kfupm>', followUps[0]!.messageId!] });
  const other = mail('c@firm-c.example', OWN, { names: ['<first-c@kfupm>'] });
  assert.deepEqual(of([...followUps, answer, other], answer), ids([followUps[0]!, answer]));
  assert.deepEqual(of([answer, other], other), ids([other]), 'answers from two companies, and nothing else');
  // Two colleagues, or one mail of the founder and one answer that names something unknown: that can be one conversation.
  const colleague = mail('b@firm-a.example', OWN, { names: ['<internal@firm-a>'] });
  assert.equal(conversationOf([answer, colleague], answer), null);
  assert.equal(conversationOf([followUps[0]!, other], other), null);
});

test('a mail that repeats the id of another one does not become that person', () => {
  const pile = ['a', 'b'].map((x) => mail(OWN, `${x}@firm-${x}.example`));
  const real = mail('a@firm-a.example', OWN, { names: [pile[0]!.messageId!] });
  const forged = mail('x@evil.example', OWN, { messageId: '<mine@evil>' });
  assert.deepEqual(ids(conversationOf([...pile, real, forged], { from: 'x@evil.example', messageId: real.messageId })), ids([forged]));
});

test('a draft is no mail to anybody', () => {
  const first = mail(OWN, 'a@firm-a.example');
  const draft = mail(OWN, 'b@firm-b.example', { draft: true });
  assert.equal(conversations([first, draft]).length, 1);
});

test('one firm: the same domain or a part of it, never a mail service anybody can join', () => {
  for (const [a, b] of [['a@firm.example', 'b@firm.example'], ['a@firm.example', 'b@mail.firm.example']]) assert.equal(sameFirm(a!, b!), true, `${a} ${b}`);
  for (const [a, b] of [['a@gmail.com', 'b@gmail.com'], ['a@firm.example', 'b@otherfirm.example'], ['a@firm.example', ''], ['', '']]) assert.equal(sameFirm(a!, b!), false, `${a} ${b}`);
});
