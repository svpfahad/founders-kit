import './env.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { FILES } from '../src/config.ts';
import { writeMode } from '../src/control.ts';
import { loadSentIndex, noteSent, sentInLast24h } from '../src/gmail/imap.ts';
import { AGENT_NOTE, checkContent, deliver, prepare } from '../src/gmail/send.ts';
import { RUNNING, sentMail, setControl } from './env.ts';

const KFUPM = 's200000000@kfupm.edu.sa';
const ok = { kind: 'new' as const, to: 'Ali@Company.example.com', subject: 'KFUPM student research on water treatment', text: 'Dear Ali,\n\nA short question about how you treat water.\n\nThanks,\nFarah Example' };

test('the KFUPM address is added to Cc on every email', () => {
  const p = prepare(ok);
  assert.equal(p.to, 'ali@company.example.com');
  assert.deepEqual(p.cc, [KFUPM]);
  assert.match(p.from, /Farah Example.*farah.example@gmail.com/);
});

test('other Cc addresses are kept once, the KFUPM address is not doubled', () => {
  const p = prepare({ ...ok, cc: ['boss@company.example.com', 'BOSS@company.example.com', KFUPM, 'ali@company.example.com', 'farah.example@gmail.com'] });
  assert.deepEqual(p.cc, ['boss@company.example.com', KFUPM]);
});

test('every email ends with the agent note, once', () => {
  const p = prepare(ok);
  assert.equal(p.text, `${ok.text}\n\n${AGENT_NOTE}`);
  assert.equal(prepare({ ...ok, text: p.text }).text, p.text);
  assert.equal(checkContent('reply', 'Re: x', checkContent('reply', 'Re: x', ok.text)), p.text);
});

test('bad addresses are refused', () => {
  assert.throws(() => prepare({ ...ok, to: 'a@b.example.com, c@d.example.com' }), /not one email address/);
  assert.throws(() => prepare({ ...ok, to: 'not-an-address' }), /not one email address/);
  assert.throws(() => prepare({ ...ok, to: 'farah.example@gmail.com' }), /own addresses/);
  assert.throws(() => prepare({ ...ok, cc: ['nope'] }), /not an email address/);
});

test('empty or broken content is refused', () => {
  assert.throws(() => prepare({ ...ok, subject: '  ' }), /subject is empty/);
  assert.throws(() => prepare({ ...ok, subject: 'a\nBcc: x@y.example.com' }), /one line/);
  assert.throws(() => prepare({ ...ok, text: 'Hi' }), /too short/);
  assert.throws(() => prepare({ ...ok, text: 'Dear [first name], a question about water treatment.' }), /placeholder/);
  assert.throws(() => prepare({ ...ok, text: 'Dear {{name}}, a question about water treatment.' }), /placeholder/);
});

test('offering a phone or WhatsApp call is refused in every wording (Meet only)', () => {
  for (const text of [
    'Happy to do a WhatsApp call whenever suits you this week.',
    'We could talk by video or phone, whichever you prefer.',
    'A 15-minute chat by video, phone or in person would help a lot.',
    'Could we have a quick phone call on Tuesday afternoon?',
    'I can call on WhatsApp if that is easier for you.',
    'Happy to talk over the phone whenever suits you.',
  ]) {
    assert.throws(() => prepare({ ...ok, text }), /Google Meet only/, text);
  }
  // Saying no to such a call, without those words, passes.
  assert.ok(prepare({ ...ok, text: 'I can\'t make international calls from my line, so could we use Google Meet? It opens in any browser.' }));
});

test('any unfilled template slot is refused', () => {
  for (const text of ['Would [time] on Tuesday suit you for a short call?', 'Here is the link: [Meet link] for our short call.', 'Thanks again for your time.\n\n[Your name]', 'Dear <first name>, a short question about water.']) {
    assert.throws(() => prepare({ ...ok, text }), /placeholder/, text);
  }
  assert.ok(prepare({ ...ok, text: 'My address is <farah.example@gmail.com> and the link is https://meet.google.com/abc-defg-hij' }));
});

test('a reply must name the message it answers, and the quote is not checked as the founder\'s words', () => {
  assert.throws(() => prepare({ ...ok, kind: 'reply' }), /needs the message it answers/);
  const p = prepare({ ...ok, kind: 'reply', inReplyTo: '<in-1@company.example.com>', references: ['<a@b>', 'junk'], quote: 'On Mon, Ali wrote:\n> call me by video or phone, [name]' });
  assert.throws(() => prepare({ ...ok, text: 'Dear [first name], a question about water treatment.' }), /placeholder/);
  assert.deepEqual(p.references, ['<a@b>']);
  assert.match(p.text, /Farah Example\n\nNote: My AI agent sent this email automatically on my behalf\.\n\nOn Mon, Ali wrote:\n> call me by video or phone/);
});

test('watch mode keeps a draft and sends nothing', async () => {
  setControl(RUNNING);
  writeMode('watch');
  const r = await deliver(ok);
  assert.equal(r.sent, false);
  assert.equal(r.drafted, true);
  assert.equal(sentMail().length, 0);
  const draft = fs.readFileSync(r.draftFile as string, 'utf8');
  assert.match(draft, /^To: ali@company.example.com\nCc: s200000000@kfupm.edu.sa\nSubject: KFUPM student research/);
});

test('live mode sends with the Cc and counts the email', async () => {
  writeMode('live');
  const before = sentInLast24h(loadSentIndex());
  const r = await deliver(ok);
  assert.equal(r.sent, true);
  const mail = sentMail().at(-1) as { to: string; cc: string[]; subject: string };
  assert.equal(mail.to, 'ali@company.example.com');
  assert.deepEqual(mail.cc, [KFUPM]);
  assert.equal(sentInLast24h(loadSentIndex()), before + 1);
  assert.ok(loadSentIndex().sentTo['ali@company.example.com']);
  const logged = fs.readFileSync(FILES.sent, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { to: string; messageId?: string; drafted?: boolean });
  assert.ok(logged.some((l) => l.to === 'ali@company.example.com' && l.messageId));
});

test('a draft-only email is never sent, even in live mode', async () => {
  writeMode('live');
  const n = sentMail().length;
  const r = await deliver({ ...ok, to: 'held@company.example.com', draftOnly: true });
  assert.equal(r.sent, false);
  assert.equal(r.drafted, true);
  assert.equal(sentMail().length, n);
});

test('mail that is not about the outreach is counted but its recipient is not kept', () => {
  const index = loadSentIndex();
  noteSent(index, { at: new Date().toISOString(), to: ['friend@example.net'], recipients: 1, subject: 'Dinner on Friday', threadId: '1', outreach: false });
  noteSent(index, { at: new Date().toISOString(), to: ['p@firm.example.com'], recipients: 2, subject: 'KFUPM student research', threadId: '2', outreach: true });
  assert.ok(!JSON.stringify(index).includes('friend@example.net'));
  assert.ok(!JSON.stringify(index).includes('Dinner'));
  assert.equal(index.recent.at(-2)?.to, '');
  assert.equal(index.recent.at(-1)?.to, 'p@firm.example.com');
  assert.ok(index.sentTo['p@firm.example.com']);
});

test('live mode refuses while the dashboard is paused or email is off', async () => {
  writeMode('live');
  const n = sentMail().length;
  setControl('Autopilot: PAUSED until the founder resumes\n');
  await assert.rejects(deliver(ok), /paused from the dashboard/);
  setControl(RUNNING.replace('- Email: ON', '- Email: OFF'));
  await assert.rejects(deliver(ok), /switched off/);
  assert.equal(sentMail().length, n);
  setControl(RUNNING);
});

test('live mode stops at the daily limit', async () => {
  writeMode('live');
  const index = loadSentIndex();
  for (let i = 0; i < 200; i++) index.recent.push({ at: new Date().toISOString(), to: `x${i}@y.example.com`, recipients: 2 });
  index.updatedAt = new Date().toISOString();
  fs.writeFileSync(FILES.sentIndex, JSON.stringify(index));
  const n = sentMail().length;
  await assert.rejects(deliver(ok), /the limit is 200/);
  assert.equal(sentMail().length, n);
  fs.rmSync(FILES.sentIndex);
  writeMode('watch');
});
