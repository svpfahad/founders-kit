import './helpers/env.ts';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { FormClick } from '../src/control.ts';
import { callForms, formRows, type FormsInput } from '../src/forms.ts';
import { shortId } from '../src/lib/files.ts';
import { parseBookings } from '../src/readers/bookings.ts';
import { parseInterviews } from '../src/readers/interviews.ts';
import { must } from './helpers/util.ts';

const NOW = new Date('2026-12-22T09:00:00Z'); // Tue 22 Dec, 12:00 in Riyadh
const TODAY = '2026-12-22';
const YESTERDAY = '2026-12-21';
const NEXT_RUN = '2026-12-22T12:15:00+03:00';

const HEAD = 'no,customer_name_or_code,organisation,role,segment,qualified_buyer,interview_date,format,duration_min,official_email,phone,audio_file,confirmation_form_signed,confirmation_emailed,submitted_in_portal,notes';
const BOOK = 'person,organisation,segment,date_riyadh,time_riyadh,their_timezone,meeting_link,official_email,booked_on,notes';

interface Row {
  no: string;
  name: string;
  date: string;
  /** When the call starts, or none booked. */
  time?: string;
  /** The day the bookings have it, when that is not the tracker's. */
  bookedFor?: string;
  format?: string;
  email?: string;
  notes?: string;
  audio?: string;
  signed?: string;
  emailed?: string;
  portal?: string;
}

function forms(rows: Row[], change: Partial<Omit<FormsInput, 'slots' | 'bookings'>> = {}) {
  const now = change.now ?? NOW;
  const quote = (cell = '') => (/[",]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell);
  const { slots } = parseInterviews(
    [HEAD, ...rows.map((r) => [r.no, r.name, 'Org', '', '', '', r.date, r.format, '', r.email, '', r.audio, r.signed, r.emailed, r.portal, r.notes].map(quote).join(','))].join('\n'),
    now,
  );
  const booked = rows.filter((r) => r.time).map((r) => [r.name, 'Org', 'A', r.bookedFor ?? r.date, r.time, '', '', r.email, '', ''].map(quote).join(','));
  const bookings = parseBookings([BOOK, ...booked].join('\n'), [], now);
  return callForms({ now, clicks: [], autopilot: { enabled: true, paused: null, nextRunAt: NEXT_RUN }, engineOn: true, emailOn: true, autopilotSubmits: true, ...change, slots, bookings });
}

const who = (name: string, email = '') => `${shortId('form-person', name)}-${shortId('form-address', email)}`;
const click = (no: string, date: string, change: Partial<FormClick> = {}): FormClick => ({ id: 'f-000001', no, date, who: who('Dr. Ada Moss'), at: '2026-12-22T11:50:00+03:00', readAt: null, undoneAt: null, refusedAt: null, droppedAt: null, ...change });
const states = (list: ReturnType<typeof forms>) => list.map((f) => `${f.no} ${f.state}`);

describe('which interviews have a form to send', () => {
  it('today: from five minutes after the call was due to start', () => {
    const at = (time: string) => states(forms([{ no: '05', name: 'Dr. Ada Moss', date: TODAY, time }]));
    assert.deepEqual(at('10:00'), ['05 ready']);
    assert.deepEqual(at('11:55'), ['05 ready']);
    assert.deepEqual(at('11:56'), []);
    assert.deepEqual(at('16:00'), []);
  });

  it('today without a call to go by: not before tomorrow', () => {
    const row = { no: '05', name: 'Dr. Ada Moss', date: TODAY };
    assert.deepEqual(forms([row]), []);
    assert.deepEqual(states(forms([row], { now: new Date('2026-12-22T21:10:00Z') })), ['05 ready']);
  });

  it('yesterday too, and nothing older: that is asked under "Needs you"', () => {
    assert.deepEqual(
      states(forms([
        { no: '03', name: 'Dr. Olav Berg', date: '2026-12-20', time: '10:00' },
        { no: '04', name: 'Ms. Ines Duarte', date: YESTERDAY, time: '10:00' },
        { no: '06', name: 'Mr. Ravi Menon', date: '2026-12-23', time: '10:00' },
      ])),
      ['04 ready'],
    );
  });

  it('never one with a programme witness, one without a name, or one whose row has no plain number', () => {
    assert.deepEqual(
      forms([
        { no: '04', name: 'Ms. Ines Duarte', date: YESTERDAY, time: '10:00', audio: 'no recording (she declined), programme witness: Sam Okoye' },
        { no: '05', name: '', date: YESTERDAY },
        { no: '6 and 7', name: 'Mr. Ravi Menon', date: YESTERDAY, time: '10:00' },
      ]),
      [],
    );
  });

  it('never one where the row speaks of a witness or of no recording in words HQ cannot be sure of', () => {
    for (const notes of ['No recording, she declined. programme witness: Sam Okoye', '21 Dec: he does not want the call recorded', 'he declined recording, witness invited']) {
      assert.deepEqual(forms([{ no: '04', name: 'Ms. Ines Duarte', date: YESTERDAY, time: '10:00', notes }]), [], notes);
    }
  });

  it('never one whose recording may not be used, until the notes say that they agreed or that the programme counts it', () => {
    const row = (notes: string) => states(forms([{ no: '04', name: 'Ms. Ines Duarte', date: YESTERDAY, time: '10:00', notes }]));
    assert.deepEqual(row('booked via email; recording not used, waiting for Noor'), []);
    assert.deepEqual(row('booked via email; they declined recording during the call'), []);
    assert.deepEqual(row('booked via email; agreed to recording, says Noor 2026-12-16'), ['04 ready']);
    assert.deepEqual(row('they declined recording during the call; not recorded, no witness, asked 2026-12-15; 2026-12-16: the programme accepts it with a signed form'), ['04 ready']);
    assert.deepEqual(row('recording not used, waiting for Noor; 2026-12-16: the programme accepts it with a signed form'), ['04 ready']);
  });

  it('an interview in writing: at once, never "Send the form", because the autopilot does not submit it', () => {
    const written = { no: '04', name: 'Ms. Ines Duarte', date: TODAY, format: 'written (email)', audio: 'none needed: answered in writing', notes: 'answered in writing 2026-12-21, no call because she travels until January' };
    const draft = 'draft (portal slot 04; filled 2026-12-21 09:00)';
    for (const autopilotSubmits of [true, false]) {
      for (const date of [TODAY, YESTERDAY]) {
        const [form] = forms([{ ...written, date }], { autopilotSubmits });
        assert.deepEqual([form?.state, form?.step, form?.start, form?.line], ['ready', 'prepare', null, 'Answered in writing, without a call.']);
      }
      assert.deepEqual(states(forms([{ ...written, portal: draft }], { autopilotSubmits })), ['04 yours']);
      const submitted = { ...written, portal: 'yes (portal slot 04; submitted by the founder, seen 2026-12-21 10:00)' };
      assert.deepEqual(states(forms([submitted], { autopilotSubmits })), [], 'submitted: a form that confirms a call is not offered');
      assert.deepEqual(states(forms([{ ...submitted, signed: 'not needed: answered in writing' }], { autopilotSubmits })), []);
      assert.deepEqual(states(forms([{ ...submitted, emailed: 'sent 2026-12-21 (Gmail to ines@example.com)' }], { autopilotSubmits })), ['04 sent'], 'a programme that wants the form: it says so once it went out');
    }
    assert.deepEqual(states(forms([{ ...written, format: 'Google Meet' }])), [], 'a call without a booking waits for the next day');
  });

  it('neither of two rows with the same number: a click could not say which', () => {
    const rows = (other: string) => states(forms([
      { no: '04', name: 'Ms. Ines Duarte', date: YESTERDAY, time: '10:00' },
      { no: other, name: 'Mr. Ravi Menon', date: YESTERDAY, time: '11:00' },
      { no: '07', name: 'Dr. Olav Berg', date: YESTERDAY, time: '12:00' },
    ]));
    assert.deepEqual(rows('04'), ['07 ready']);
    assert.deepEqual(rows('4'), ['07 ready']);
    assert.deepEqual(rows('05'), ['07 ready', '05 ready', '04 ready']);
  });

  it('not one whose call was moved and is still to come, while the tracker has the old day', () => {
    const moved = { no: '04', name: 'Ms. Ines Duarte', date: YESTERDAY, time: '16:00', bookedFor: '2026-12-23' };
    assert.deepEqual(forms([moved]), []);
    assert.deepEqual(states(forms([{ ...moved, bookedFor: undefined }])), ['04 ready']);
    // Somebody else's call to come says nothing, and a click already given can still be taken back.
    assert.deepEqual(states(forms([{ ...moved, bookedFor: undefined }, { no: '06', name: 'Mr. Ravi Menon', date: '2026-12-23', time: '10:00' }])), ['04 ready']);
    assert.deepEqual(states(forms([moved], { clicks: [click('04', YESTERDAY, { who: who('Ms. Ines Duarte') })] })), ['04 asked']);
  });

  it('newest call first, by day and then by time', () => {
    const list = forms([
      { no: '01', name: 'Dr. Olav Berg', date: YESTERDAY, time: '16:00' },
      { no: '02', name: 'Ms. Ines Duarte', date: TODAY, time: '09:00' },
      { no: '03', name: 'Mr. Ravi Menon', date: TODAY, time: '10:30' },
    ]);
    assert.deepEqual(list.map((f) => f.person), ['Mr. Ravi Menon', 'Ms. Ines Duarte', 'Dr. Olav Berg']);
    assert.equal(Date.parse(list[0]?.start ?? ''), Date.parse('2026-12-22T10:30:00+03:00'));
  });

  it('keeps what was clicked in sight when the call is moved to later that day or cancelled, so that it can be taken back', () => {
    const { slots } = parseInterviews(`${HEAD}\n05,Dr. Ada Moss,Org,,,,${TODAY},,,,,,,,,\n`, NOW);
    const seen = (time: string, flag: 'cancelled' | '', clicks: FormClick[]) => {
      const bookings = parseBookings(`${BOOK}\nDr. Ada Moss,Org,A,${TODAY},${time},,,,,\n`, [], NOW);
      for (const { call } of bookings) call.calendarFlag = flag;
      return states(callForms({ now: NOW, slots, bookings, clicks, autopilot: { enabled: true, paused: null, nextRunAt: null }, engineOn: true, emailOn: true, autopilotSubmits: true }));
    };
    for (const [time, flag] of [['18:00', ''], ['10:00', 'cancelled']] as const) {
      assert.deepEqual(seen(time, flag, []), []);
      assert.deepEqual(seen(time, flag, [click('05', TODAY)]), ['05 asked']);
    }
  });

  it('goes by the later one when the same person has two calls that day', () => {
    const { slots } = parseInterviews(`${HEAD}\n05,Dr. Ada Moss,Org,,,,${TODAY},,,,,,,,,\n`, NOW);
    const two = parseBookings(`${BOOK}\nDr. Ada Moss,Org,A,${TODAY},09:00,,,,,\nDr. Ada Moss,Org,A,${TODAY},15:00,,,,,\n`, [], NOW);
    assert.deepEqual(callForms({ now: NOW, slots, bookings: two, clicks: [], autopilot: { enabled: true, paused: null, nextRunAt: null }, engineOn: true, emailOn: true, autopilotSubmits: true }), []);
  });
});

describe('how far a form got', () => {
  const row = { no: '05', name: 'Dr. Ada Moss', date: TODAY, time: '10:00' };
  const one = (change: Partial<Row> = {}, input: Parameters<typeof forms>[1] = {}) => must(forms([{ ...row, ...change }], input)[0]);

  it('ready, with a word when only the confirmation form is left', () => {
    assert.deepEqual([one().state, one().line, one().askedAt], ['ready', '', null]);
    const inPortal = one({ portal: 'yes (portal slot 05)' });
    assert.deepEqual([inPortal.state, inPortal.line], ['ready', 'Already in the portal. Only the confirmation form is left to send.']);
  });

  it('asked, with the time of the next run', () => {
    const asked = one({}, { clicks: [click('05', TODAY)] });
    assert.deepEqual([asked.state, asked.line, asked.askedAt], ['asked', 'The autopilot does it at its next run, 12:15.', '2026-12-22T11:50:00+03:00']);
  });

  it('asked, with what holds it up', () => {
    const clicks = [click('05', TODAY)];
    const line = (input: Partial<FormsInput>) => one({}, { clicks, ...input }).line;
    assert.match(line({ engineOn: false }), /^The Claude app is closed\./);
    assert.match(line({ autopilot: { enabled: false, paused: null, nextRunAt: null } }), /switched off in the Claude app/);
    assert.equal(line({ autopilot: { enabled: false, task: 'none', paused: null, nextRunAt: null } }), 'The autopilot is not set up yet. It does this once it is.');
    assert.match(line({ autopilot: { enabled: false, task: 'unread', paused: null, nextRunAt: null } }), /cannot read the Claude app’s timetable/);
    assert.match(line({ autopilot: { enabled: true, paused: { until: null, askedAt: '', confirmedAt: null }, nextRunAt: null } }), /paused/);
    assert.equal(line({ autopilot: { enabled: true, paused: null, nextRunAt: null } }), 'The autopilot does it at its next run.');
    assert.equal(line({ autopilot: { enabled: true, paused: null, nextRunAt: '2026-12-23T07:00:00+03:00' } }), 'The autopilot does it at its next run, Wed 23 Dec 07:00.');
    assert.match(line({ emailOn: false }), /next run, 12:15\. Email is switched off, so the confirmation form waits/);
  });

  it('working, once the autopilot confirmed the click', () => {
    const clicks = [click('05', TODAY, { readAt: '2026-12-22T12:00:00+03:00' })];
    assert.deepEqual([one({}, { clicks }).state, one({}, { clicks }).line], ['working', 'The autopilot has it. If the recording is not ready yet, it tries again by itself.']);
    assert.equal(one({ portal: 'yes' }, { clicks }).line, 'In the portal. The confirmation form is next.');
    assert.match(one({ portal: 'yes' }, { clicks, emailOn: false }).line, /Email is switched off/);
  });

  it('says so when Undo came too late, and is ready again when it came in time', () => {
    const late = click('05', TODAY, { undoneAt: '2026-12-15T11:30:00+03:00', readAt: '2026-12-15T12:00:00+03:00' });
    assert.match(one({}, { clicks: [late] }).line, /^The autopilot had already started when you pressed Undo\. The autopilot has it\./);
    assert.equal(one({}, { clicks: [click('05', TODAY, { undoneAt: '2026-12-15T11:30:00+03:00' })] }).state, 'ready');
  });

  it('ready again, with the reason, when the autopilot found no such row', () => {
    const refused = click('05', TODAY, { refusedAt: '2026-12-22T12:00:00+03:00' });
    for (const portal of ['', 'yes']) assert.deepEqual([one({ portal }, { clicks: [refused] }).state, /did not take your click/.test(one({ portal }, { clicks: [refused] }).line)], ['ready', true]);
    // A new click counts, and an Undo of that one leaves nothing to say about the first.
    assert.equal(one({}, { clicks: [refused, click('05', TODAY)] }).state, 'asked');
    assert.equal(one({}, { clicks: [refused, click('05', TODAY, { undoneAt: '2026-12-22T11:55:00+03:00' })] }).line, '');
  });

  it('ready again, with the reason, when HQ took the click back because the row had changed', () => {
    const dropped = click('05', TODAY, { droppedAt: '2026-12-22T11:55:00+03:00' });
    const changed = /^The tracker changed after your click, so HQ took the click back\./;
    assert.deepEqual([one({}, { clicks: [dropped] }).state, changed.test(one({}, { clicks: [dropped] }).line)], ['ready', true]);
    // The reason follows the person, also to another row, and is not said about anyone else.
    assert.match(one({ no: '09' }, { clicks: [dropped] }).line, changed);
    assert.match(one({ email: 'ada@example.org' }, { clicks: [dropped] }).line, changed);
    assert.equal(one({ name: 'Mr. Zed Otto' }, { clicks: [dropped] }).line, '');
    // A run that had read it first carries it out all the same.
    assert.equal(one({}, { clicks: [{ ...dropped, readAt: '2026-12-22T11:56:00+03:00' }] }).state, 'working');
  });

  it('sent, when the row says both things, however it was asked', () => {
    for (const cells of [{ emailed: 'sent 22 Dec (Gmail)' }, { signed: 'sent unsigned 22 Dec; waiting for signature' }, { emailed: 'yes' }, { signed: 'signed 22 Dec' }]) {
      assert.deepEqual([one({ portal: 'yes', ...cells }).state, one({ portal: 'yes', ...cells }).line], ['sent', 'In the portal, and the confirmation form is sent.']);
      assert.equal(one(cells).state, 'ready', 'a form that went out does not put the interview in the portal');
    }
    for (const emailed of ['no', 'not sent yet', 'to be sent', 'waiting']) assert.equal(one({ portal: 'yes', emailed }).state, 'ready', emailed);
  });

  it("a sent one goes at the end of its day, or twelve hours after the founder's click", () => {
    const sent = { no: '05', name: 'Dr. Ada Moss', date: YESTERDAY, time: '16:00', portal: 'yes', emailed: 'sent 22 Dec' };
    assert.deepEqual(forms([sent]), []);
    const clicked = (at: string) => [click('05', YESTERDAY, { at, readAt: at })];
    assert.deepEqual(states(forms([sent], { clicks: clicked('2026-12-22T09:00:00+03:00') })), ['05 sent']);
    assert.deepEqual(forms([sent], { clicks: clicked('2026-12-21T17:00:00+03:00') }), []);
  });

  it('one the founder asked for stays until it is sent, also after two days', () => {
    const old = { no: '05', name: 'Dr. Ada Moss', date: '2026-12-19', time: '16:00' };
    assert.deepEqual(forms([old]), []);
    assert.deepEqual(states(forms([old], { clicks: [click('05', '2026-12-19', { readAt: '2026-12-19T18:00:00+03:00' })] })), ['05 working']);
  });

  it('a click for another date, another row or another person does not count', () => {
    assert.equal(one({}, { clicks: [click('05', YESTERDAY)] }).state, 'ready');
    assert.equal(one({}, { clicks: [click('06', TODAY)] }).state, 'ready');
    assert.equal(one({}, { clicks: [click('05', TODAY, { who: who('Mr. Zed Otto') })] }).state, 'ready');
    assert.equal(one({ email: 'ada@example.org' }, { clicks: [click('05', TODAY)] }).state, 'ready');
    assert.equal(one({ email: ' ADA@example.org' }, { clicks: [click('05', TODAY, { who: who('Dr. Ada Moss', 'ada@example.org') })] }).state, 'asked');
  });
});

describe('the rows a click may stand for', () => {
  it('are named by number, date and codes of the person and the address: no words from the file', () => {
    const { slots } = parseInterviews(`${HEAD}\n05,Dr. Ada Moss,Org,,,,${TODAY},,,ada@example.org,,,,,,\n06,,,,,,,,,,,,,,,\n`, NOW);
    const rows = [...formRows(slots).values()];
    assert.deepEqual(rows, [{ no: '05', date: TODAY, who: who('Dr. Ada Moss', 'ada@example.org') }]);
    assert.match(must(rows[0]).who, /^[a-f0-9]{12}-[a-f0-9]{12}$/);
  });

  it('hold a call still to come too: a click on it is not taken back because of the hour', () => {
    const { slots } = parseInterviews(`${HEAD}\n05,Dr. Ada Moss,Org,,,,2026-12-30,,,,,,,,,\n`, NOW);
    assert.equal(formRows(slots).size, 1);
  });
});

describe("when the founder presses Submit (afterCall.portalSubmit is \"founder\")", () => {
  const row = { no: '05', name: 'Dr. Ada Moss', date: TODAY, time: '10:00' };
  const DRAFT = 'draft (portal slot 05; filled 2026-12-22 11:30)';
  const mine = (change: Partial<Row> = {}, input: Parameters<typeof forms>[1] = {}) => must(forms([{ ...row, ...change }], { autopilotSubmits: false, ...input })[0]);

  it('a click prepares the entry, and sends the form once the entry is submitted', () => {
    assert.deepEqual([mine().state, mine().step, mine().line, mine().portalUrl], ['ready', 'prepare', '', '']);
    assert.deepEqual([mine({ portal: 'yes (portal slot 05; submitted by the founder, seen 22 Dec 11:40)' }).step, mine({ portal: 'yes' }).state], ['send', 'ready']);
    assert.equal(mine({ portal: 'yes' }).line, 'Already in the portal. Only the confirmation form is left to send.');
    assert.equal(mine({ portal: 'yes', emailed: 'sent 22 Dec' }).state, 'sent');
  });

  it('says nothing about email while it only prepares, and speaks of the transcript', () => {
    const clicks = [click('05', TODAY)];
    assert.equal(mine({}, { clicks, emailOn: false }).line, 'The autopilot does it at its next run, 12:15.');
    const read = [click('05', TODAY, { readAt: '2026-12-22T12:00:00+03:00' })];
    assert.equal(mine({}, { clicks: read }).line, 'The autopilot has it. If the transcript is not ready yet, it tries again by itself.');
  });

  it('a draft in the portal is the founder\'s turn: the portal to open, and no click', () => {
    const address = 'https://portal.example.com/interviews';
    for (const clicks of [[], [click('05', TODAY)], [click('05', TODAY, { readAt: '2026-12-22T12:00:00+03:00' })]]) {
      const form = mine({ portal: DRAFT }, { clicks });
      assert.deepEqual([form.state, form.portalUrl, form.line], ['yours', address, 'The draft is in the portal: read it there and press Submit.']);
    }
    // Also today without a call to go by: the draft says that the call took place.
    assert.equal(mine({ portal: DRAFT, time: undefined }).state, 'yours');
    assert.deepEqual(forms([{ ...row, date: '2026-12-19', portal: DRAFT }], { autopilotSubmits: false }), [], 'after two days it is asked under "Needs you"');
  });

  it('keeps Undo for a click not read yet where the autopilot would press Submit itself', () => {
    const at = (clicks: FormClick[]) => must(forms([{ ...row, portal: DRAFT }], { clicks })[0]).state;
    assert.equal(at([click('05', TODAY)]), 'asked');
    assert.equal(at([]), 'yours');
    assert.equal(at([click('05', TODAY, { readAt: '2026-12-22T12:00:00+03:00' })]), 'yours');
  });

  it('gives a row with a programme witness nothing, draft or not', () => {
    assert.deepEqual(forms([{ ...row, portal: DRAFT, audio: 'no recording (she declined), programme witness: Sam Okoye' }], { autopilotSubmits: false }), []);
  });
});
