import './env.ts';
import { AGENT_NOTE } from '../src/gmail/send.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { FILES } from '../src/config.ts';
import { writeMode } from '../src/control.ts';
import { loadSentIndex } from '../src/gmail/imap.ts';
import { parseRanges, planQueue, sendQueue } from '../src/queue.ts';
import { RUNNING, read, sentMail, setControl, write } from './env.ts';

const body = (n: number) => `Dear person ${n},\n\nA short question about how you treat water, with a comma.\n\nThanks,\nFarah Example`;
const QUEUE =
  'qno,organisation,person,email,segment,subject,body,source_file\n' +
  [1, 2, 3, 4, 5, 6, 7, 8]
    .map((n) => `${n},Org ${n},Person ${n},p${n === 5 ? 2 : n}@org${n === 5 ? 2 : n}.example.com,A,KFUPM student research ${n},"${body(n)}",list.csv`)
    .join('\n') +
  '\n';
const LOG_HEAD = 'qno,email,result,time_riyadh,note\n';

function reset(log = LOG_HEAD): void {
  write('queue/send-queue.csv', QUEUE);
  write('queue/sent-log.csv', log);
  fs.rmSync(FILES.sentIndex, { force: true });
  setControl(RUNNING);
}

test('row ranges are read in the order given', () => {
  assert.deepEqual(parseRanges('392-449, 301-391,7'), [[392, 449], [301, 391], [7, 7]]);
  assert.throws(() => parseRanges('9-3'), /backwards/);
  assert.throws(() => parseRanges('a-b'), /not a row range/);
  assert.throws(() => parseRanges(''), /Give the rows/);
});

test('the plan skips rows already logged, repeated addresses and addresses already in the Sent folder', () => {
  reset(LOG_HEAD + '1,p1@org1.example.com,sent,2026-12-20 10:00:00,\n');
  const index = loadSentIndex();
  index.sentTo['p3@org3.example.com'] = '2026-12-20T07:00:00.000Z';
  const plan = planQueue([[6, 8], [1, 5]], index);
  assert.deepEqual(plan.next.map((r) => r.qno), [6, 7, 8, 2, 4]);
  assert.equal(plan.alreadyLogged, 1);
  assert.deepEqual(plan.duplicateAddress, [5]); // row 5 has the same address as row 2
  assert.deepEqual(plan.alreadyInSent, [3]);
});

test('the plan refuses to run when the sent log cannot be read', () => {
  reset();
  fs.rmSync(`${process.env.RELAY_STAGE02}/queue/sent-log.csv`);
  assert.throws(() => planQueue([[1, 8]], loadSentIndex()), /Cannot read/);
});

test('watch mode drafts each row once and leaves the project log alone', async () => {
  reset();
  writeMode('watch');
  const n = sentMail().length;
  const r = await sendQueue({ ranges: [[1, 3]], max: 5 });
  assert.equal(r.drafted, 3);
  assert.equal(r.sent, 0);
  assert.equal(sentMail().length, n);
  assert.equal(read('queue/sent-log.csv'), LOG_HEAD);
});

test('live mode sends up to max, logs each row in the project format, and never repeats a row', async () => {
  reset();
  writeMode('live');
  const n = sentMail().length;
  const r1 = await sendQueue({ ranges: [[1, 8]], max: 3 });
  assert.equal(r1.sent, 3);
  assert.equal(r1.left, 4); // 8 rows, 3 sent, row 5 repeats an address
  const mails = sentMail().slice(n) as { to: string; cc: string[]; subject: string; text: string }[];
  assert.deepEqual(mails.map((m) => m.to), ['p1@org1.example.com', 'p2@org2.example.com', 'p3@org3.example.com']);
  assert.ok(mails.every((m) => m.cc.length === 1 && m.cc[0] === 's200000000@kfupm.edu.sa'));
  assert.equal(mails[0]?.text, `${body(1)}\n\nNote: My AI agent sent this email automatically on my behalf.`);
  const rows = read('queue/sent-log.csv').trim().split('\n');
  assert.equal(rows.length, 4);
  assert.match(rows[1] as string, /^1,p1@org1\.example\.com,sent,\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2},"Relay: sent by script, Cc s200000000@kfupm\.edu\.sa"$/);

  const r2 = await sendQueue({ ranges: [[1, 8]], max: 10 });
  assert.equal(r2.sent, 4);
  assert.equal(r2.left, 0);
  const all = (sentMail().slice(n) as { to: string }[]).map((m) => m.to);
  assert.equal(new Set(all).size, all.length, 'no address got two emails');
  assert.equal(all.length, 7);
  const r3 = await sendQueue({ ranges: [[1, 8]], max: 10 });
  assert.equal(r3.sent, 0);
});

test('a row another sender logged in the meantime is not sent', async () => {
  reset(LOG_HEAD + '2,p2@org2.example.com,sent,2026-12-21 09:00:00,sent by the autopilot\n');
  writeMode('live');
  const n = sentMail().length;
  const r = await sendQueue({ ranges: [[1, 3]], max: 5 });
  assert.deepEqual((sentMail().slice(n) as { to: string }[]).map((m) => m.to), ['p1@org1.example.com', 'p3@org3.example.com']);
  assert.equal(r.sent, 2);
});

test('the run stops when Gmail says the sending limit is reached', async () => {
  reset();
  writeMode('live');
  process.env.RELAY_FAKE_SMTP_FAIL = 'p2@org2.example.com';
  const r = await sendQueue({ ranges: [[1, 4]], max: 4 });
  delete process.env.RELAY_FAKE_SMTP_FAIL;
  assert.equal(r.sent, 1);
  assert.equal(r.ok, false);
  assert.match(r.stopped ?? '', /limit exceeded/);
  assert.equal(read('queue/sent-log.csv').trim().split('\n').length, 2);
});

test('a broken row is reported and passed over', async () => {
  reset();
  write('queue/send-queue.csv', QUEUE.replace('Dear person 2,', 'Dear [first name],'));
  writeMode('live');
  const r = await sendQueue({ ranges: [[1, 3]], max: 5 });
  assert.equal(r.sent, 2);
  assert.equal(r.problems.length, 1);
  assert.match(r.problems[0] as string, /row 2 .*placeholder/);
  writeMode('watch');
});

test('nothing is sent while the dashboard is paused', async () => {
  reset();
  writeMode('live');
  setControl('Autopilot: PAUSED until the founder resumes\n');
  const n = sentMail().length;
  const r = await sendQueue({ ranges: [[1, 3]], max: 5 });
  assert.equal(sentMail().length, n);
  assert.match(r.stopped ?? '', /paused/);
  setControl(RUNNING);
  writeMode('watch');
});

test('an email that left but could not be written down counts as sent, and the run ends there', async () => {
  const log = `${process.env.RELAY_STAGE02}/queue/sent-log.csv`;
  // The project's log cannot be written to.
  reset();
  writeMode('live');
  const n = sentMail().length;
  fs.chmodSync(log, 0o400);
  try {
    const r = await sendQueue({ ranges: [[6, 8]], max: 3 });
    assert.deepEqual([r.sent, r.ok, r.problems], [1, false, []]);
    assert.match(r.stopped!, /row 6 went out, but Relay could not write down its line in sent-log.csv/);
    assert.equal(sentMail().length, n + 1);
  } finally {
    fs.chmodSync(log, 0o600);
  }
  // Relay's own list cannot be written to.
  reset();
  fs.chmodSync(FILES.sent, 0o400);
  try {
    const r = await sendQueue({ ranges: [[6, 8]], max: 3 });
    assert.equal(r.sent, 1);
    assert.match(r.stopped!, /row 6 went out, but Relay could not write down the list of sent emails/);
    assert.match(read('queue/sent-log.csv'), /^6,p6@org6\.example\.com,sent,/m);
    assert.equal(sentMail().length, n + 2);
  } finally {
    fs.chmodSync(FILES.sent, 0o600);
  }
});
