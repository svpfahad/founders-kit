import './env.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import { factsOf } from '../src/gmail/watch.ts';
import { classify, parseHeaders, type MailFacts } from '../src/classify.ts';

const base: MailFacts = { fromAddress: 'someone@company.example.com', fromName: 'Some One', subject: 'Hello', headers: {}, inOutreachThread: false, knownAddress: false, subjectMarker: false, own: false };
const kind = (f: Partial<MailFacts>) => classify({ ...base, ...f }).kind;

test('mail from the founder is ignored', () => {
  assert.equal(kind({ own: true, inOutreachThread: true }), 'ignore');
});

test('a person answering in an outreach thread is a reply', () => {
  assert.equal(kind({ inOutreachThread: true, subject: 'Re: KFUPM student research' }), 'reply');
});

test('a known address or the outreach subject alone is enough', () => {
  assert.equal(kind({ knownAddress: true }), 'reply');
  assert.equal(kind({ subjectMarker: true }), 'reply');
});

test('unrelated mail is ignored, even from a company that was emailed', () => {
  assert.equal(kind({}), 'ignore');
});

test('out-of-office mail in an outreach thread is an automatic reply, not a reply', () => {
  assert.equal(kind({ inOutreachThread: true, headers: { 'auto-submitted': 'auto-replied' } }), 'auto_reply');
  assert.equal(kind({ knownAddress: true, subject: 'Automatic reply: KFUPM student research' }), 'auto_reply');
  assert.equal(kind({ subject: 'Out of office' }), 'ignore');
  assert.equal(kind({ inOutreachThread: true, headers: { 'auto-submitted': 'no' } }), 'reply');
});

test('delivery failures count only when they are about an outreach email', () => {
  const bounce = { fromAddress: 'mailer-daemon@googlemail.com', fromName: 'Mail Delivery Subsystem', subject: 'Delivery Status Notification (Failure)' };
  assert.equal(kind({ ...bounce, inOutreachThread: true }), 'bounce');
  assert.equal(kind({ ...bounce, failedRecipientKnown: true, headers: { 'x-failed-recipients': 'Gone@Company.example.com' } }), 'bounce');
  assert.equal(classify({ ...base, ...bounce, failedRecipientKnown: true, headers: { 'x-failed-recipients': 'Gone@Company.example.com' } }).failedRecipient, 'gone@company.example.com');
  assert.equal(kind(bounce), 'ignore');
});

test('newsletters are ignored even from a known address', () => {
  assert.equal(kind({ knownAddress: true, headers: { 'list-unsubscribe': '<mailto:x@y.example.com>' } }), 'ignore');
  assert.equal(kind({ subjectMarker: true, headers: { precedence: 'bulk' } }), 'ignore');
});

test('LinkedIn notices are sorted by what they announce', () => {
  const msg = classify({ ...base, fromAddress: 'messaging-digest-noreply@linkedin.com', fromName: 'Dana Sample via LinkedIn', subject: 'Dana just messaged you' });
  assert.equal(msg.kind, 'linkedin_message');
  assert.equal(msg.name, 'Dana Sample');
  const acc = classify({ ...base, fromAddress: 'invitations@linkedin.com', fromName: 'LinkedIn', subject: 'Rana Sample accepted your invitation' });
  assert.equal(acc.kind, 'linkedin_accept');
  assert.equal(acc.name, 'Rana Sample');
  assert.equal(kind({ fromAddress: 'jobs-noreply@linkedin.com', subject: '30 new jobs for you' }), 'ignore');
});

test('LinkedIn comments and reactions are not message notices', () => {
  assert.equal(kind({ fromAddress: 'messages-noreply@linkedin.com', subject: 'Tariq Sample and 4 others commented on your post.' }), 'ignore');
  assert.equal(kind({ fromAddress: 'messages-noreply@linkedin.com', subject: 'Bilal Sample replied to your comment.' }), 'ignore');
  assert.equal(kind({ fromAddress: 'messages-noreply@linkedin.com', subject: 'Rana Sample sent you a new message' }), 'linkedin_message');
  assert.equal(kind({ fromAddress: 'messaging-digest-noreply@linkedin.com', subject: 'Rana just messaged you' }), 'linkedin_message');
});

test('a calendar "accepted" needs no reply; a "declined" goes to Claude', () => {
  const yes = classify({ ...base, knownAddress: true, subject: 'Accepted: [EXTERNAL] دعوة: Interview: Lina Sample @ الاثنين 2 نوفمبر' });
  assert.equal(yes.kind, 'calendar');
  assert.equal(kind({ knownAddress: true, subject: 'Tentatively Accepted: Interview' }), 'calendar');
  assert.equal(kind({ knownAddress: true, subject: 'Declined: Interview: Dr. Noor Sample' }), 'reply');
  assert.equal(kind({ knownAddress: true, subject: 'New Time Proposed: Interview' }), 'reply');
  assert.equal(kind({ subject: 'Accepted: team lunch' }), 'ignore');
  // The word inside a normal subject is not a calendar answer.
  assert.equal(kind({ inOutreachThread: true, subject: 'Re: KFUPM student research: accepted: yes' }), 'reply');
});

test('a help desk "ticket created" notice is automatic; a person answering through a help desk is not', () => {
  assert.equal(kind({ subjectMarker: true, subject: 'Beispiel Kundenservice [#ABC-12345] Ein Ticket wurde erstellt: KFUPM student research: 15 minutes on water' }), 'auto_reply');
  assert.equal(kind({ subjectMarker: true, subject: 'Your request has been received: KFUPM student research' }), 'auto_reply');
  assert.equal(kind({ inOutreachThread: true, subject: 'Re: [#ABC-12345] KFUPM student research: 15 minutes on water' }), 'reply');
});

test('a "delivery is delayed" notice is not a failure', () => {
  assert.equal(kind({ fromAddress: 'mailer-daemon@googlemail.com', subjectMarker: true, subject: 'Delivery Status Notification (Delay)' }), 'ignore');
  assert.equal(kind({ fromAddress: 'postmaster@example.org', subjectMarker: true, subject: 'Zustellung verzögert: KFUPM student research: 15 minutes on water' }), 'ignore');
  assert.equal(kind({ fromAddress: 'mailer-daemon@googlemail.com', subjectMarker: true, subject: 'Delivery Status Notification (Failure)' }), 'bounce');
});

test('folded header lines are joined', () => {
  const h = parseHeaders('Content-Type: multipart/report;\r\n\treport-type=delivery-status\r\nAuto-Submitted: auto-generated\r\n');
  assert.match(h['content-type'] ?? '', /report-type=delivery-status/);
  assert.equal(h['auto-submitted'], 'auto-generated');
});

test('a new-subject email from someone the outreach emailed is a reply, even when the files do not list them', () => {
  const index = { uidValidity: '1', lastUid: 1, updatedAt: '', threads: {}, sentTo: { 'dana@example.org': '2026-12-20T10:00:00.000Z' }, recent: [] };
  const mail = (address: string) => ({ uid: 9, threadId: '1900000000000000001', envelope: { from: [{ address, name: 'Dana' }], subject: 'PM discussion' }, headers: Buffer.from('') });
  const known = factsOf(mail('Dana@Example.org') as never, index, new Map());
  assert.equal(known.knownAddress, true);
  assert.equal(classify(known).kind, 'reply');
  const stranger = factsOf(mail('someone@else.example.org') as never, index, new Map());
  assert.equal(stranger.knownAddress, false);
  assert.equal(classify(stranger).kind, 'ignore');
});
