// What a student's own kit settings turn into: the rendered settings and instructions, a kit with no witness,
// calls booked under the old title, and the message when nothing has been rendered yet.
import { KIT, KIT_ROOT_OF_RELAY, RUNNING, STAGE, template, setControl } from './env.ts';
import { USER, fake, resetFake, seed, writes } from './calendar-fake.ts';
import { render } from './render-lite.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import * as act from '../src/actions.ts';
import * as cal from '../src/calendar/book.ts';
import { settings } from '../src/calendar/settings.ts';
import { daysText, riyadhInstant as R, ruleReasons } from '../src/calendar/slots.ts';
import { HOME_DIR, config, resetConfig } from '../src/config.ts';
import { writeMode } from '../src/control.ts';
import { doNotContact } from '../src/donotcontact.ts';
import { addEvent } from '../src/events.ts';
import { write } from './env.ts';

const NOW = R(2026, 12, 21, 9, 0); // Monday 09:00 Riyadh

/** Runs `fn` with the settings rendered from a changed kit. */
async function withKit(change: (kit: typeof KIT) => void, fn: () => Promise<void> | void): Promise<void> {
  const before = process.env.RELAY_CONFIG as string;
  const kit = structuredClone(KIT);
  change(kit);
  const file = path.join(path.dirname(before), 'changed.config.json');
  fs.writeFileSync(file, render(template('relay.config.template.json'), kit));
  process.env.RELAY_CONFIG = file;
  resetConfig();
  try {
    await fn();
  } finally {
    process.env.RELAY_CONFIG = before;
    resetConfig();
  }
}

test('the settings template takes the founder, the addresses, the witness and the calendars from the kit', () => {
  const c = config();
  assert.equal(c.gmail.user, KIT.email.gmail);
  assert.equal(c.gmail.name, KIT.founder.fullName);
  assert.equal(c.alwaysCc, KIT.email.university);
  assert.equal(c.kfupm?.user, KIT.email.university);
  assert.deepEqual(c.ownAddresses, [KIT.email.gmail, KIT.email.university]);
  assert.deepEqual(c.subjectMarkers, [KIT.email.subjectMarker]);
  assert.equal(c.limits.emailsPer24h, KIT.limits.emailsPer24h);
  assert.equal(c.limits.bookingsPer24h, KIT.limits.bookingsPer24h);
  assert.equal(c.wake.model, 'sonnet');
  assert.equal(c.wake.effort, 'high');
  assert.deepEqual(settings().witness, { email: KIT.witness.email, name: KIT.witness.name });
  assert.deepEqual(settings().freeBusyOnly, KIT.calendar.freeBusyOnlyCalendars);
});

test('ignored calendars are added to the holiday ones, never in place of them', async () => {
  await withKit(
    (k) => (k.calendar.ignoreCalendars = ['gym@example.com']),
    () => assert.deepEqual(settings().ignoreCalendars, ['@virtual', '#holiday@group.v.calendar.google.com', 'gym@example.com']),
  );
});

test('the call days and hours come from the kit', async () => {
  const friday = R(2026, 12, 25, 10, 0);
  assert.match(ruleReasons(friday, NOW).join(), /Fri is not a call day \(Sunday to Thursday only\)/);
  await withKit(
    (k) => Object.assign(k.calls, { days: ['Sat', 'Fri'], start: '10:00', end: '12:00' }),
    () => {
      assert.deepEqual(ruleReasons(friday, NOW), []);
      assert.equal(daysText(), 'Friday, Saturday');
      assert.match(ruleReasons(R(2026, 12, 25, 12, 0), NOW).join(), /inside 10:00-12:00 Riyadh/);
    },
  );
});

test('somebody who cannot do a call: three questions and the call again, or left to the autopilot when interviews in writing are on', () => {
  const says = (on: boolean) => render(template('prompts/reply-handler.template.md'), { ...KIT, programme: { ...KIT.programme, writtenAnswers: on } });
  assert.match(says(false), /send three short questions about/);
  assert.doesNotMatch(says(false), /send their answers/);
  assert.match(says(true), /\n   - They can't do a call or find it hard[^\n]*send nothing\. The autopilot's next run does that[^\n]*\n   - They are away/);
  assert.doesNotMatch(says(true), /three short questions/);
});

test('the wake instructions carry the founder and no unfilled placeholder, with and without a witness', () => {
  const withWitness = render(template('prompts/reply-handler.template.md'), KIT);
  const none = render(template('prompts/reply-handler.template.md'), { ...KIT, witness: { name: '', org: 'Example Hub', email: '' } });
  for (const text of [withWitness, none]) {
    assert.ok(!text.includes('{{'));
    assert.match(text, /You answer new email replies for Farah Example\./);
    assert.match(text, /Emails end with "Farah Example, Civil Engineering, KFUPM"/);
    assert.match(text, /- B: suppliers \(e\.g\. pump sellers, well drillers\)/);
    assert.match(text, /note_for_founder/);
  }
  assert.match(withWitness, /call calendar_witness|Call calendar_witness/);
  assert.match(withWitness, /Walid Witness \(Example Hub\)/);
  assert.ok(!none.includes('calendar_witness'));
  assert.match(none, /add nobody to the call/);
});

test('with no witness set, "no recording" adds nobody and leaves a note', async () => {
  write('queue/send-queue.csv', 'qno,organisation,person,email,segment,subject,body,source_file\n1,Firm,Omar Haddad,omar@firm.example.com,A,KFUPM student research,"Hello.",list.csv\n');
  write('queue/sent-log.csv', 'qno,email,result,time_riyadh,note\n');
  setControl(RUNNING);
  resetFake();
  writeMode('live');
  await withKit(
    (k) => (k.witness = { name: '', org: 'Example Hub', email: '' }),
    async () => {
      addEvent({ id: 'e-0000k001', at: new Date().toISOString(), channel: 'gmail', kind: 'reply', from: 'omar@firm.example.com', name: 'Omar Haddad', subject: 'Re: KFUPM student research', threadId: '18k', messageId: '<k@example.com>', inThread: true, state: 'new' } as never);
      const r = await act.calendarWitness('e-0000k001');
      assert.equal(r.added, false);
      assert.equal(writes().length, 0);
      assert.match(fs.readFileSync(path.join(HOME_DIR, 'notes.jsonl'), 'utf8'), /no witness is set in your settings, so nobody was added/);
      await assert.rejects(cal.addWitness({ uid: 'any' }), { code: 'no_witness' });
    },
  );
});

test('only events titled "Interview: <name>" are taken for interviews', async () => {
  resetFake();
  cal.clock.now = () => NOW;
  for (const [uid, title] of [['old', 'Dinner with Lina Sample'], ['new', 'Interview: Omar Haddad']]) {
    seed(USER, `${uid}.ics`, ['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', `UID:${uid}`, `DTSTART:2026122${uid === 'old' ? 3 : 4}T070000Z`, `DTEND:2026122${uid === 'old' ? 3 : 4}T073000Z`, `SUMMARY:${title}`, 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n'));
  }
  assert.deepEqual((await cal.findBookings()).bookings.map((b) => b.name), ['Omar Haddad']);
  assert.equal(fake.calendars[USER]?.size, 2);
});

test('with nothing rendered, the error says to run scripts/render.mjs', async () => {
  const before = process.env.RELAY_CONFIG as string;
  delete process.env.RELAY_CONFIG;
  resetConfig();
  try {
    // A working copy that has been set up has the file: then there is no error to check.
    if (!fs.existsSync(path.join(KIT_ROOT_OF_RELAY, 'relay.config.json'))) assert.throws(() => config(), /scripts\/render\.mjs/);
  } finally {
    process.env.RELAY_CONFIG = before;
    resetConfig();
  }
});

test('a mark signed with the founder’s first name, or with "the founder", counts', () => {
  for (const [who, yes] of [[KIT.founder.firstName, true], ['the founder', true], ['Somebody', false]] as const) {
    write('people.csv', `person,email,note\nLina Sample,lina@firm.example.com,"do not follow up - ${who}"\n`);
    assert.equal(doNotContact().match('lina@firm.example.com') !== null, yes, who);
  }
  write('people.csv', 'person,email,note\n');
});

test('a state file that cannot be read stops every send, as a table that cannot be read does', () => {
  const state = path.join(STAGE, 'autopilot-state.md');
  fs.rmSync(state, { force: true });
  assert.doesNotThrow(() => doNotContact());
  fs.symlinkSync(path.join(STAGE, 'no-such-file.md'), state);
  try {
    assert.throws(() => doNotContact(), { code: 'cannot_read' });
  } finally {
    fs.rmSync(state);
  }
});

test('the sentence about recording names Wispr Flow only when that writes the transcripts', () => {
  const prompt = (transcripts: string) => render(template('prompts/reply-handler.template.md'), { ...KIT, afterCall: { ...KIT.afterCall, transcripts } });
  assert.match(prompt('manual'), /an AI assistant writes it up\. For example: .*I use an AI assistant to write it up\."/);
  assert.doesNotMatch(prompt('manual'), /Wispr/);
  assert.match(prompt('wispr-flow'), /an AI assistant and the app Wispr Flow write it up\. For example: .*I use the app Wispr Flow and an AI assistant to write it up\."/);
  assert.ok(prompt('manual').includes('Relay itself adds this line under every email: "Note: My AI agent sent this email automatically on my behalf."'));
});
