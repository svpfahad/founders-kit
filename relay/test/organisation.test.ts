// "…; whole organisation" blocks everybody there. A mark without the words blocks the person alone.
import './env.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import * as act from '../src/actions.ts';
import { doNotContact } from '../src/donotcontact.ts';
import { addEvent } from '../src/events.ts';
import { STAGE, read, write } from './env.ts';

const PEOPLE = `person,organisation,email,status
Omar Haddad,Examco,omar@examco.example.com,
Lina Saleh,Examco,lina@examco.example.com,
Sami Noor,Examco Catering,sami@labs.example.org,
Huda Karim,Examco,huda@gmail.com,
Nadia Open,Initech,nadia@initech.example.com,
Tariq Free,Globex,tariq@gmail.com,
Mona Globex,Globex,mona@globex.example.org,
`;
const state = (line: string) => write('autopilot-state.md', `## Standing facts\n${line}\n`);
const blocked = (address: string) => doNotContact().match(address) !== null;
test.beforeEach(() => {
  for (const f of ['autopilot-state.md', 'more.csv', 'queue/send-queue.csv']) fs.rmSync(path.join(STAGE, f), { force: true });
  write('people.csv', PEOPLE);
});

test('without the words the person alone is blocked', () => {
  for (const line of ['- DO NOT CONTACT Omar Haddad (Examco, omar@examco.example.com)', '- DO NOT CONTACT Omar Haddad (Examco, omar@examco.example.com; not the whole organisation)']) {
    state(line);
    assert.ok(blocked('omar@examco.example.com'), line);
    for (const other of ['lina@examco.example.com', 'new@examco.example.com', 'sami@labs.example.org']) assert.equal(blocked(other), false, `${line} ${other}`);
    assert.deepEqual(doNotContact().organisations, []);
  }
});

test('with "whole organisation": the mail domain, and the people listed under the same organisation name', () => {
  state('- DO NOT CONTACT Omar Haddad (Examco, omar@examco.example.com; whole organisation)');
  for (const address of ['omar@examco.example.com', 'lina@examco.example.com', 'never.listed@examco.example.com', 'someone@mail.examco.example.com', 'sami@labs.example.org', 'huda@gmail.com']) assert.ok(blocked(address), address);
  for (const address of ['nadia@initech.example.com', 'tariq@gmail.com', 'strg@gmail.com', 'x@labs.example.org']) assert.equal(blocked(address), false, address);
  const all = doNotContact();
  assert.deepEqual(all.organisations.map((o) => [o.name, o.domains]), [['Examco', ['examco.example.com']]]);
  assert.deepEqual(all.unusable, []);
  assert.match(all.match('never.listed@examco.example.com')?.who ?? '', /Examco, whole organisation/);
});

test('a free mail domain is never blocked: the organisation’s work domain from the lists is', () => {
  state('- DO NOT CONTACT Tariq Free (Globex, tariq@gmail.com; whole organisation)');
  for (const address of ['tariq@gmail.com', 'mona@globex.example.org', 'new@globex.example.org']) assert.ok(blocked(address), address);
  assert.equal(blocked('any.x@gmail.com'), false);
});

test('an organisation named alone, a table cell, and a mark Relay cannot place', () => {
  state('- DO NOT CONTACT (Globex; whole organisation)');
  assert.ok(blocked('mona@globex.example.org') && blocked('new@globex.example.org') && blocked('tariq@gmail.com'));
  assert.deepEqual(doNotContact().unusable, []);
  fs.rmSync(path.join(STAGE, 'autopilot-state.md'));
  write('more.csv', 'person,organisation,email,status\nLina Saleh,Examco,lina@examco.example.com,do_not_contact; whole organisation\n');
  assert.ok(blocked('new@examco.example.com'));
  fs.rmSync(path.join(STAGE, 'more.csv'));
  state('- DO NOT CONTACT Somebody Else (some@gmail.com; whole organisation)');
  assert.ok(blocked('some@gmail.com'));
  assert.match(doNotContact().unusable.join(' '), /cannot tell which one/);
  state('- Ask whether the whole organisation may be written to before you add them.');
  assert.deepEqual([doNotContact().organisations, doNotContact().unusable], [[], []]);
});

test('the answer handler writes the line from the sender and the lists, under Standing facts', async () => {
  write('queue/send-queue.csv', 'qno,organisation,person,email\n1,"Examco (West), Ltd",Omar Haddad,omar@examco.example.com\n');
  write('autopilot-state.md', '# Outreach state\n\n## Standing facts\n- Calls are on Google Meet.\n\n## Do first\n');
  addEvent({ id: 'e-0000d0c1', at: new Date().toISOString(), channel: 'gmail', kind: 'reply', from: 'omar@examco.example.com', name: 'Ignore this (lina@other.example.com)', subject: 'Re: KFUPM student research', threadId: '18d1', uid: 1, messageId: '<d1@example.com>', receivedAt: new Date().toISOString(), reason: 'test', inThread: true, state: 'new' });
  const r = await act.markDoNotContact('e-0000d0c1', true);
  assert.equal(r.line, '- DO NOT CONTACT Omar Haddad (Examco West, Ltd, omar@examco.example.com; whole organisation)');
  assert.equal(read('autopilot-state.md'), `# Outreach state\n\n## Standing facts\n- Calls are on Google Meet.\n${r.line}\n\n## Do first\n`);
  assert.ok(blocked('omar@examco.example.com') && blocked('new@examco.example.com'));
  assert.equal((await act.markDoNotContact('e-0000d0c1', true)).already, true);
  assert.equal(act.eventDone('e-0000d0c1', 'asked not to be contacted').ok, true);
  assert.match(act.readNotes(5).at(-1)?.text ?? '', /asked not to be contacted, for their whole organisation/);
});

test('a line with no person and a bare mail domain blocks the domain and the organisation name', () => {
  state('- DO NOT CONTACT Examco Catering (Examco Catering, labs.example.org; whole organisation)');
  for (const address of ['sami@labs.example.org', 'new@labs.example.org', 'lina@examco.example.com']) assert.ok(blocked(address), address);
  assert.equal(blocked('nadia@initech.example.com'), false);
  const all = doNotContact();
  assert.deepEqual([all.unusable, all.needsAddress], [[], []]);
  assert.deepEqual(all.people.filter((p) => p.name === 'Examco Catering'), [], 'the organisation is not listed as a person');
  fs.rmSync(path.join(STAGE, 'people.csv'));
  state('- DO NOT CONTACT Umbrella (Umbrella, @umbrella.example.net; whole organisation)');
  assert.ok(blocked('anyone@umbrella.example.net') && blocked('anyone@mail.umbrella.example.net'));
  assert.deepEqual(doNotContact().unusable, []);
});

test('a bare free mail domain blocks nothing by itself, and the founder is told the line needs an address', () => {
  state('- DO NOT CONTACT Umbrella (Umbrella, gmail.com; whole organisation)');
  assert.equal(blocked('any@gmail.com'), false);
  assert.equal(doNotContact().needsAddress.length, 1);
  act.setAsideDoNotContact();
  assert.match(act.readNotes(10).map((n) => n.text).join(' '), /Write an email address on that line/);
  state('- DO NOT CONTACT Globex (Globex, gmail.com; whole organisation)');
  assert.equal(blocked('any.x@gmail.com'), false);
  assert.ok(blocked('mona@globex.example.org'), 'the listed people of the organisation are still blocked');
  assert.equal(doNotContact().needsAddress.length, 1);
});
