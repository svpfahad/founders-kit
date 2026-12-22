// The safety rules of recheck.test.ts that need the Outlook page: B (the answer is rehearsed before the
// calendar is touched), I (a call is moved or cancelled only in a conversation the founder wrote in) and D (lines
// under a quote without marks). The page and the calendar are fakes; everyone is made up.
import './env.ts';
import { resetFake, writes } from './calendar-fake.ts';
import { answers, arrives, eventOf, inWake, now, scene, TEXT } from './answering.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import * as act from '../src/actions.ts';
import * as cal from '../src/calendar/book.ts';
import { riyadhInstant } from '../src/calendar/slots.ts';
import { HOME_DIR } from '../src/config.ts';
import { write } from './env.ts';
import { server } from './fake-outlook.ts';

scene();
const MONDAY = '2026-12-28 16:00';
const TUESDAY = '2026-12-29 16:00';

test.beforeEach(async () => {
  resetFake();
  write('bookings.csv', 'person,organisation,segment,date_riyadh,time_riyadh,their_timezone,meeting_link,official_email,booked_on,notes\n');
  cal.clock.now = () => riyadhInstant(2026, 12, 21, 9, 0);
  cal.clock.sleep = async () => {};
  fs.rmSync(cal.POOL_FILE, { force: true });
  fs.rmSync(path.join(HOME_DIR, 'booked.jsonl'), { force: true });
  await cal.poolAdd(['https://meet.google.com/aaa-bbbb-ccc', 'https://meet.google.com/ddd-eeee-fff']);
});

const notes = () => act.readNotes(200).map((n) => n.text).join('\n');
/** A row in Sent Items: an email of the founder's in this conversation. */
const wrote = (conv: string, time: string) => {
  const row = { conv, time, to: [now.person.address], cc: [], subject: 'KFUPM student research', lines: ['Dear Dr'], links: [], html: '' };
  // Newest first, as Outlook lists them.
  if (time.startsWith('Tue')) server.sent.unshift(row);
  else server.sent.push(row);
};
const tool = (id: string, work: () => Promise<unknown>) => answers(inWake(id, work));

test('B: an answer the founder wrote by hand is seen before a booking, and thread_read says so', async () => {
  const mail = arrives();
  const id = await eventOf(mail);
  wrote(mail.conv, 'Tue 12/22/2026 10:30 AM');
  const read = await tool(id, () => act.threadText(id));
  assert.match(String(read.value), /already answered this conversation/);
  const r = await tool(id, () => act.calendarBook(id, MONDAY));
  assert.equal(r.code, 'needs_founder', JSON.stringify(r));
  assert.match(notes(), /an answer would not leave/);
  assert.equal(writes().length, 0);
  assert.equal(server.pressed, 0);
});

test('B: with nothing in the way the call is booked, and the rehearsal sends nothing', async () => {
  const id = await eventOf(arrives());
  const read = await tool(id, () => act.threadText(id));
  assert.doesNotMatch(String(read.value), /RELAY LOOKED IN OUTLOOK/);
  const r = await tool(id, () => act.calendarBook(id, MONDAY));
  assert.equal(r.value?.booked, true, JSON.stringify(r));
  assert.equal(server.pressed, 0);
  assert.equal(server.drafts.length, 0);
});

test('I: a call is moved only in a conversation the founder wrote in', async () => {
  const mail = arrives();
  const id = await eventOf(mail);
  const first = await tool(id, () => act.calendarBook(id, MONDAY));
  assert.equal(first.value?.booked, true, JSON.stringify(first));
  const booked = writes().length;
  for (const work of [() => act.calendarMove(id, TUESDAY), () => act.calendarCancel(id)]) {
    const r = await tool(id, work);
    assert.equal(r.code, 'needs_founder', JSON.stringify(r));
  }
  assert.match(notes(), /never wrote in that conversation/);
  assert.equal(writes().length, booked);
  // Their mail to them is further down in Sent Items, older than the reply.
  wrote(mail.conv, 'Mon 12/21/2026 2:00 PM');
  const r = await tool(id, () => act.calendarMove(id, TUESDAY));
  assert.equal(r.value?.moved, true, JSON.stringify(r));
});

test('D: lines of theirs under a quote without marks hold the answer from the university mailbox', async () => {
  const quote = 'From: Farah Example <farah.example@gmail.com>\nSent: Sunday\nTo: Noor\nSubject: KFUPM student research\n\nDear Dr, a short question.';
  const theirs = await eventOf(arrives({ body: `Sounds good.\n\n${quote}\n\nPlease do not email me again.` }));
  const read = await tool(theirs, () => act.threadText(theirs));
  assert.match(String(read.value), /the quoted mail under this is not shown/);
  const held = await tool(theirs, () => act.replyToEvent(theirs, TEXT));
  assert.equal(held.value?.sent, false, JSON.stringify(held));
  assert.match(held.value?.held ?? '', /lines you did not write/);

  now.person = { name: 'Dr Noor Llami', address: 'noor11@uni.example.com' };
  const clean = await eventOf(arrives({ body: `Sounds good.\n\n${quote}` }));
  const sent = await tool(clean, () => act.replyToEvent(clean, TEXT));
  assert.equal(sent.value?.sent, true, JSON.stringify(sent));
});
