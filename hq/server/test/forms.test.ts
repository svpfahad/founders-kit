import './helpers/env.ts';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { FormClick } from '../src/control.ts';
import { callForms, formRows, missedCalls, missRows, type FormsInput } from '../src/forms.ts';
import { shortId } from '../src/lib/files.ts';
import { parseBookings } from '../src/readers/bookings.ts';
import { freeMissed, parseInterviews, settleToday } from '../src/readers/interviews.ts';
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
  /** What the notes of the booking say. */
  booking?: string;
  signed?: string;
  emailed?: string;
  portal?: string;
}

/** The two files as they would be with these rows. */
function files(rows: Row[], now = NOW) {
  const quote = (cell = '') => (/[",]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell);
  const { slots } = parseInterviews(
    [HEAD, ...rows.map((r) => [r.no, r.name, 'Org', '', '', '', r.date, r.format, '', r.email, '', r.audio, r.signed, r.emailed, r.portal, r.notes].map(quote).join(','))].join('\n'),
    now,
  );
  const booked = rows.filter((r) => r.time).map((r) => [r.name, 'Org', 'A', r.bookedFor ?? r.date, r.time, '', '', r.email, '', r.booking].map(quote).join(','));
  return { slots, bookings: parseBookings([BOOK, ...booked].join('\n'), [], now) };
}

const REST = { clicks: [], misses: [], takesForms: true, takesMisses: true, autopilot: { enabled: true, paused: null, nextRunAt: NEXT_RUN }, engineOn: true, emailOn: true, linkedinOn: true, autopilotSubmits: true, newTimes: () => 'autopilot' as const };
function forms(rows: Row[], change: Partial<Omit<FormsInput, 'slots' | 'bookings'>> = {}) {
  const now = change.now ?? NOW;
  return callForms({ now, ...REST, ...change, ...files(rows, now) });
}

const who = (name: string, email = '') => `${shortId('form-person', name)}-${shortId('form-address', email)}`;
const click = (no: string, date: string, change: Partial<FormClick> = {}): FormClick => ({ id: 'f-000001', no, date, who: who('Dr. Ada Moss'), at: '2026-12-22T11:50:00+03:00', readAt: null, undoneAt: null, refusedAt: null, droppedAt: null, ...change });
const states = (list: ReturnType<typeof forms>) => list.map((f) => `${f.no} ${f.state}`);
/** The two files as missRows wants them. */
const pair = ({ slots, bookings }: ReturnType<typeof files>): Parameters<typeof missRows> => [slots, bookings.map(({ call, email }) => ({ call, email }))];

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
      ], { takesMisses: false }),
      [],
    );
  });

  it('never one where the row speaks of a witness or of no recording in words HQ cannot be sure of', () => {
    for (const notes of ['No recording, she declined. programme witness: Sam Okoye', '21 Dec: he does not want the call recorded', 'he declined recording, witness invited']) {
      assert.deepEqual(forms([{ no: '04', name: 'Ms. Ines Duarte', date: YESTERDAY, time: '10:00', notes }], { takesMisses: false }), [], notes);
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
      return states(callForms({ now: NOW, ...REST, slots, bookings, clicks }));
    };
    for (const [time, flag] of [['18:00', ''], ['10:00', 'cancelled']] as const) {
      assert.deepEqual(seen(time, flag, []), []);
      assert.deepEqual(seen(time, flag, [click('05', TODAY)]), ['05 asked']);
    }
  });

  it('goes by the later one when the same person has two calls that day', () => {
    const { slots } = parseInterviews(`${HEAD}\n05,Dr. Ada Moss,Org,,,,${TODAY},,,,,,,,,\n`, NOW);
    const two = parseBookings(`${BOOK}\nDr. Ada Moss,Org,A,${TODAY},09:00,,,,,\nDr. Ada Moss,Org,A,${TODAY},15:00,,,,,\n`, [], NOW);
    assert.deepEqual(callForms({ now: NOW, ...REST, slots, bookings: two }), []);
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

/* ---------- "Didn't come" ---------- */

/** A click on "Didn't come". */
const miss = (no: string, date: string, change: Partial<FormClick> = {}): FormClick => click(no, date, { id: 'm-000001', ...change });
const WITNESS = 'no recording (she declined), programme witness: Sam Okoye';
const buttons = (list: ReturnType<typeof forms>) => list.map((f) => `${f.no} ${f.offers.join('+')}`);

describe('which calls the founder can say nobody came to', () => {
  const row = { no: '05', name: 'Dr. Ada Moss', date: TODAY, time: '11:00' };

  it('each call that started five minutes ago, beside "Send the form", with the id of its call', () => {
    const [one] = forms([row]);
    assert.deepEqual([one?.offers, one?.clicked, one?.state], [['form', 'missed'], null, 'ready']);
    assert.equal(one?.callId, must(files([row]).bookings[0]).call.id);
    assert.deepEqual(forms([{ ...row, time: '11:56' }]), []);
    assert.deepEqual(buttons(forms([{ ...row, date: YESTERDAY }])), ['05 form+missed']);
    assert.equal(forms([{ ...row, date: YESTERDAY, time: undefined }])[0]?.callId, null);
  });

  it('also one with a programme witness or unclear words about recording, as long as the others, with the reason why no form is there', () => {
    const witness = forms([{ ...row, audio: WITNESS }]);
    assert.deepEqual(buttons(witness), ['05 missed']);
    assert.match(must(witness[0]).line, /has a programme witness, so there is no form to send/);
    const unsure = forms([{ ...row, notes: 'he declined recording, witness invited' }]);
    assert.deepEqual(buttons(unsure), ['05 missed']);
    assert.match(must(unsure[0]).line, /not clear about recording/);
    // A call at 21:30 that nobody came to: the founder may say so the next morning. Two days later nothing is left to click.
    const rest = { audio: WITNESS, time: '21:30' };
    assert.deepEqual(buttons(forms([{ ...row, ...rest, date: YESTERDAY }])), ['05 missed']);
    assert.deepEqual(forms([{ ...row, ...rest, date: '2026-12-20' }]), []);
  });

  it('not one whose row says that it took place', () => {
    assert.deepEqual(buttons(forms([{ ...row, portal: 'yes (portal slot 05)' }])), ['05 form']);
    assert.deepEqual(buttons(forms([{ ...row, emailed: 'sent 22 Dec (Gmail)' }])), ['05 form']);
    assert.deepEqual(forms([{ ...row, notes: 'declined recording during the call' }]), []);
    // What the notes say about recording during the call says so too, also when the programme counts the call.
    const counted = 'they declined recording during the call; 2026-12-22: the programme accepts it with a signed form';
    assert.deepEqual(buttons(forms([{ ...row, notes: counted }])), ['05 form']);
    // Nobody was asked in the call: until the programme counts it, it may be a call nobody came to.
    const asked = 'they declined recording, no witness yet; not recorded, no witness, asked 2026-12-22';
    assert.deepEqual(buttons(forms([{ ...row, notes: asked }])), ['05 missed']);
    assert.deepEqual(buttons(forms([{ ...row, notes: `${asked}; 2026-12-22: the programme accepts it with a signed form` }])), ['05 form']);
    // A draft in the portal is the founder's to submit.
    assert.deepEqual(forms([{ ...row, portal: 'draft (portal slot 05; filled 2026-12-22 11:30)' }]).map((f) => [f.state, f.offers]), [['yours', []]]);
  });

  it('not an interview in writing: there was no call to come to', () => {
    for (const format of ['written (LinkedIn)', 'Written']) {
      const both = [{ ...row, format }, { ...row, no: '06', name: 'Ms. Ines Duarte', date: YESTERDAY, time: undefined, format }];
      assert.deepEqual(buttons(forms(both)), ['05 form', '06 form'], format);
      assert.deepEqual(forms(both).map((f) => f.step), ['prepare', 'prepare'], format);
      assert.deepEqual(forms(both, { takesForms: false }), [], format);
    }
  });

  it('nor one that the autopilot would refuse: a recording is named, or something about it is in the portal or was sent', () => {
    for (const change of [
      { audio: 'moss.m4a' },
      { audio: 'Wispr Flow recording 11:02-11:31 Riyadh; transcript in interviews/05-moss-transcript.md' },
      { portal: 'filled in 2026-12-22 11:40, NOT submitted' },
      { emailed: 'bounced 2026-12-22' },
    ]) {
      assert.deepEqual(buttons(forms([{ ...row, ...change }])), ['05 form'], JSON.stringify(change));
    }
    // A no says nothing about the call, and neither does the mark for one that is not recorded.
    for (const change of [{ audio: 'none' }, { audio: '-' }, { portal: 'no' }, { emailed: 'not yet' }]) {
      assert.deepEqual(buttons(forms([{ ...row, ...change }])), ['05 form+missed'], JSON.stringify(change));
    }
  });

  it('whatever calls are booked with other people whose names are alike', () => {
    const mine = { no: '11', name: 'Mohammed Hassan', email: 'mh@one.example', date: TODAY, time: '11:00' };
    const alike = { no: '12', name: 'Mohammed Ali Hassan', email: 'mah@two.example', date: '2026-12-23', time: '11:00' };
    // With a row of his own, and without one yet.
    for (const other of [alike, { ...alike, no: '', date: '', bookedFor: '2026-12-23' }]) {
      assert.deepEqual(buttons(forms([mine, other])), ['11 form+missed']);
      const { slots, bookings } = files([mine, other]);
      assert.equal(must([...missRows(slots, bookings).values()].find((r) => r.no === '11')).since, '2026-12-22T11:00:00+03:00');
      const clicked = miss('11', TODAY, { who: who('Mohammed Hassan', 'mh@one.example') });
      assert.deepEqual(forms([mine, other], { misses: [clicked] }).map((f) => [f.no, f.state, f.clicked]), [['11', 'asked', 'missed']]);
    }
    // The same address, or none to go by: that is the same person as far as the files can tell.
    for (const email of ['mh@one.example', '']) assert.deepEqual(forms([mine, { ...alike, no: '', date: '', email, bookedFor: '2026-12-23' }]), [], email);
    // But the row with exactly that name has the call, also while its own day is empty.
    assert.deepEqual(buttons(forms([mine, { ...alike, date: '', email: '', bookedFor: '2026-12-23' }])), ['11 form+missed']);
  });

  // Yesterday's rows of the tracker; the call of 07 was moved to today and has begun, and the tracker does not know it yet.
  const sara = { no: '08', name: 'Sara Ali', date: YESTERDAY, time: '10:00' };
  const moved = { no: '07', name: 'Sara Ahmed Ali', email: 'sara.ahmed@example.com', date: YESTERDAY, bookedFor: TODAY, time: '11:00' };
  const seen = (rows: Row[], input: Parameters<typeof forms>[1] = {}) => forms(rows, input).map((f) => [f.no, f.start?.slice(0, 16), f.state, f.offers.join('+')]);

  it('a call that was moved goes to the person it fits best, whatever day that row has', () => {
    const both = [['07', '2026-12-22T11:00', 'ready', 'form+missed'], ['08', '2026-12-21T10:00', 'ready', 'form+missed']];
    assert.deepEqual(seen([sara, moved]), both);
    // The same name twice: the address decides.
    assert.deepEqual(seen([{ ...sara, email: 'sara@example.com' }, { ...moved, name: 'Sara Ali' }]), both);

    // Her own waiting click stands, given before or after the other call began, and the other call stays at the top.
    for (const at of ['2026-12-22T10:30:00+03:00', '2026-12-22T11:50:00+03:00']) {
      const clicked = [miss('08', YESTERDAY, { who: who('Sara Ali'), at })];
      assert.deepEqual(seen([sara, moved], { misses: clicked }).map(([no, , state]) => [no, state]), [['07', 'ready'], ['08', 'asked']], at);
      const { slots, bookings } = files([sara, moved]);
      const out = missedCalls(slots, bookings.map(({ call, email }) => ({ call, email })), clicked);
      assert.deepEqual([...out.calls].map((call) => call.start?.slice(0, 16)), ['2026-12-21T10:00'], at);
    }
  });

  it('a call that was moved goes to nobody when two people fit it equally well', () => {
    const one = { ...sara, email: 'sara@example.com' };
    const two = { ...sara, no: '07', time: undefined, email: 'sara.ali@example.com' };
    const { slots } = files([one, two]);
    // The booking has a third address, or none.
    for (const email of ['s.ali@example.com', '']) {
      const bookings = [...files([one]).bookings, ...files([{ ...moved, name: 'Sara Ali', email }]).bookings];
      const list = callForms({ now: NOW, ...REST, slots, bookings });
      assert.deepEqual(list.map((f) => [f.no, f.start?.slice(0, 16)]), [['08', '2026-12-21T10:00'], ['07', undefined]], email);
    }
  });

  it('of two rows for one person, a call that was moved goes to the later one', () => {
    const first = { ...row, date: '2026-12-20', time: '10:00' };
    const second = { ...row, no: '06', date: YESTERDAY, bookedFor: TODAY };
    for (const email of ['', 'ada@example.com']) {
      assert.deepEqual(seen([{ ...first, email }, { ...second, email }]), [['06', '2026-12-22T11:00', 'ready', 'form+missed']], email);
      assert.deepEqual([...missRows(...pair(files([{ ...first, email }, { ...second, email }]))).values()].map((r) => [r.no, r.since?.slice(0, 16)]), [['05', '2026-12-20T10:00'], ['06', '2026-12-22T11:00']], email);
    }
  });

  it('a call that was moved by some days has its buttons from the day it was moved to', () => {
    const late = { ...row, date: '2026-12-18', bookedFor: TODAY };
    assert.deepEqual(seen([late]), [['05', '2026-12-22T11:00', 'ready', 'form+missed']]);
    assert.deepEqual(seen([late], { now: new Date('2026-12-23T09:00:00Z') }).length, 1);
    assert.deepEqual(seen([late], { now: new Date('2026-12-24T09:00:00Z') }), []);
    assert.deepEqual(seen([{ ...late, bookedFor: undefined }]), [], 'an old call that was not moved is for "Needs you"');
  });

  it('also when the same person has a second row with a call of its own on a later day', () => {
    const second = { ...row, no: '06', date: '2026-12-23' };
    assert.deepEqual(buttons(forms([row, second])), ['05 form+missed']);
    assert.deepEqual(forms([row, second], { misses: [miss('05', TODAY)] }).map((f) => [f.no, f.state]), [['05', 'asked']]);
  });

  it('not one of two rows that would mean the same call', () => {
    const twice = [{ ...row, time: '09:00' }, { ...row, no: '06', time: '11:00' }];
    assert.deepEqual(buttons(forms(twice)), ['06 form', '05 form']);
  });

  it('for a call that was moved and has begun, while the tracker has the old day: with the moved call itself, five minutes in', () => {
    const moved = { ...row, date: YESTERDAY, bookedFor: TODAY };
    const [one] = forms([moved]);
    assert.deepEqual([one?.date, one?.start, one?.callId, one?.offers], [YESTERDAY, '2026-12-22T11:00:00+03:00', must(files([moved]).bookings[0]).call.id, ['form', 'missed']]);
    assert.deepEqual(forms([{ ...moved, time: '11:56' }]), []);
  });

  it('beside "Prepare the entry" as well, when the founder presses Submit', () => {
    const [one] = forms([row], { autopilotSubmits: false });
    assert.deepEqual([one?.step, one?.offers], ['prepare', ['form', 'missed']]);
    assert.match(must(forms([{ ...row, audio: WITNESS }], { autopilotSubmits: false })[0]).line, /has a programme witness, so there is no entry to prepare/);
  });

  it('only what the autopilot\'s instructions know', () => {
    assert.deepEqual(buttons(forms([row], { takesMisses: false })), ['05 form']);
    assert.deepEqual(buttons(forms([row], { takesForms: false })), ['05 missed']);
    assert.deepEqual(forms([row], { takesForms: false, takesMisses: false }), []);
    assert.deepEqual(forms([{ ...row, audio: WITNESS }], { takesMisses: false }), []);
  });

  it('not one the bookings already call missed, nor one that was moved ahead', () => {
    const noted = 'The call did not happen: Dr. Ada Moss did not join on Tue 22 Dec 11:00 Riyadh (Sara, 22 Dec 2026). New times sent by email 22 Dec 11:20.';
    assert.deepEqual(forms([{ ...row, booking: noted }]), []);
    assert.deepEqual(forms([{ ...row, date: YESTERDAY, bookedFor: '2026-12-29', booking: noted }]), []);
  });

  it('name the row by its number, its date and codes of the person, with the start of their newest call', () => {
    const { slots, bookings } = files([row, { no: '06', name: 'Mr. Ravi Menon', date: TODAY, audio: WITNESS }]);
    const rows = [...missRows(slots, bookings).values()];
    assert.deepEqual(rows.map((r) => [r.no, r.date, r.since]), [['05', TODAY, '2026-12-22T11:00:00+03:00'], ['06', TODAY, null]]);
    assert.equal(rows[0]?.who, who('Dr. Ada Moss'));
    // The bookings have the new day before the tracker has it, in the same row or in a second one.
    for (const later of [[{ ...row, bookedFor: '2026-12-29' }], [row, { ...row, no: '', date: '', bookedFor: '2026-12-29' }]]) {
      const moved = files(later);
      assert.deepEqual([...missRows(moved.slots, moved.bookings).values()].map((r) => r.since), ['2026-12-29T11:00:00+03:00']);
    }
    const other = files([row, { no: '06', name: 'Mr. Ravi Menon', date: '2026-12-29', time: '11:00' }]);
    assert.equal([...missRows(other.slots, other.bookings).values()][0]?.since, '2026-12-22T11:00:00+03:00');
  });
});

describe('after a click on "Didn\'t come"', () => {
  const row = { no: '05', name: 'Dr. Ada Moss', date: TODAY, time: '11:30' };
  const one = (change: Partial<Row> = {}, input: Parameters<typeof forms>[1] = {}) => must(forms([{ ...row, ...change }], input)[0]);

  it('the row says who waits for what, and offers nothing but Undo', () => {
    const asked = one({}, { misses: [miss('05', TODAY)] });
    assert.deepEqual([asked.state, asked.clicked, asked.offers, asked.askedAt], ['asked', 'missed', [], '2026-12-22T11:50:00+03:00']);
    assert.equal(asked.line, 'The autopilot sends them new times at its next run, 12:15.');
    const read = one({}, { misses: [miss('05', TODAY, { readAt: '2026-12-22T12:00:00+03:00' })] });
    assert.deepEqual([read.state, read.clicked, read.offers, read.line], ['working', 'missed', [], 'The autopilot has it, and sends them new times. If they came after all, tell it in a note.']);
    // The other button says which of the two it was as well.
    assert.deepEqual([one({}, { clicks: [click('05', TODAY)] }).clicked, one({}, { clicks: [click('05', TODAY)] }).offers], ['form', []]);
  });

  it('the row says what holds it up', () => {
    const line = (input: Partial<FormsInput>) => one({}, { misses: [miss('05', TODAY)], ...input }).line;
    assert.equal(line({ engineOn: false }), 'The Claude app is closed. The autopilot sends them new times once the app is open again.');
    assert.equal(line({ autopilot: { enabled: false, task: 'none', paused: null, nextRunAt: null } }), 'The autopilot is not set up yet. It sends them new times once it is.');
    assert.equal(line({ autopilot: { enabled: false, task: 'unread', paused: null, nextRunAt: null }, emailOn: false }), 'HQ cannot read the Claude app’s timetable, so it cannot tell when the autopilot sends them new times.');
    assert.equal(line({ autopilot: { enabled: false, paused: null, nextRunAt: null } }), 'The autopilot is switched off in the Claude app. It sends them new times once it is switched on.');
    assert.equal(line({ autopilot: { enabled: true, paused: { until: null, askedAt: '', confirmedAt: null }, nextRunAt: null } }), 'The autopilot is paused. It sends them new times once you resume it.');
    assert.equal(line({ emailOn: false }), 'The autopilot sends them new times at its next run, 12:15. Email is switched off, so a message by email waits until you switch it on.');
    assert.equal(line({ emailOn: false, engineOn: false }), 'The Claude app is closed. The autopilot sends them new times once the app is open again.');
    const read = one({}, { misses: [miss('05', TODAY, { readAt: '2026-12-22T12:00:00+03:00' })], emailOn: false });
    assert.equal(read.line, 'The autopilot has it, and sends them new times. Email is switched off, so a message by email waits until you switch it on. If they came after all, tell it in a note.');
  });

  it('the row promises no message to a person whose chat the founder keeps', () => {
    const kept = { newTimes: (name: string) => (name === 'Dr. Ada Moss' ? ('founder' as const) : ('autopilot' as const)) };
    assert.deepEqual([one({}, kept).newTimes, one({ name: 'Mr. Ravi Menon' }, kept).newTimes], ['founder', 'autopilot']);
    const yours = 'The chat with them is yours, so a new time comes from you.';
    assert.equal(one({}, { ...kept, misses: [miss('05', TODAY)] }).line, `The autopilot logs it at its next run, 12:15. ${yours}`);
    assert.equal(one({}, { ...kept, misses: [miss('05', TODAY)], emailOn: false }).line, `The autopilot logs it at its next run, 12:15. ${yours}`);
    assert.equal(one({}, { ...kept, misses: [miss('05', TODAY, { readAt: '2026-12-22T12:00:00+03:00' })] }).line, `The autopilot has it, and logs it. ${yours} If they came after all, tell it in a note.`);
    // "Send the form" is the same for everyone.
    assert.equal(one({}, { ...kept, clicks: [click('05', TODAY)] }).line, 'The autopilot does it at its next run, 12:15.');
  });

  it('the row promises nothing to somebody nobody may write to, and says which channel holds the message up', () => {
    const line = (change: Partial<Row>, input: Partial<FormsInput>) => one(change, { misses: [miss('05', TODAY)], ...input }).line;
    assert.equal(line({}, { newTimes: () => 'nobody', emailOn: false }), 'The autopilot logs it at its next run, 12:15. It writes nothing to them: they are marked “do not contact”.');
    const agreed = { notes: 'booked via LinkedIn 20 Dec' };
    assert.equal(line(agreed, { emailOn: false }), 'The autopilot sends them new times at its next run, 12:15.');
    assert.equal(line(agreed, { linkedinOn: false }), 'The autopilot sends them new times at its next run, 12:15. LinkedIn is switched off, so the message waits until you switch it on.');
    assert.equal(line({}, { linkedinOn: false }), 'The autopilot sends them new times at its next run, 12:15.');
  });

  it('a click that waits stays in sight with its Undo when the instructions no longer know the button', () => {
    for (const [kind, input] of [
      ['missed', { misses: [miss('05', TODAY)], takesMisses: false }],
      ['form', { clicks: [click('05', TODAY)], takesForms: false }],
    ] as const) {
      const kept = one({}, input as unknown as Partial<FormsInput>);
      assert.deepEqual([kept.state, kept.clicked, kept.offers], ['asked', kind, []]);
      assert.equal(kept.line, 'The autopilot’s instructions do not know this button, so your click waits. Press Undo, or update them at the top of Home.');
    }
    // Taken back: only what the instructions know is offered again.
    assert.deepEqual(one({}, { misses: [miss('05', TODAY, { undoneAt: '2026-12-22T11:55:00+03:00' })], takesMisses: false }).offers, ['form']);
    // They do not know HQ at all: Undo is refused until they are put right (see needControls), so the row does not send anybody there first.
    for (const input of [{ misses: [miss('05', TODAY)] }, { clicks: [click('05', TODAY)] }]) {
      const kept = one({}, { ...input, takesForms: false, takesMisses: false });
      assert.deepEqual([kept.state, kept.line], ['asked', 'The autopilot’s instructions do not know HQ, so your click waits. Update them at the top of Home. If the click was wrong, press Undo right after that, before the next run.']);
    }
  });

  it('does not say "press again" where the button is gone', () => {
    const droppedAt = '2026-12-22T11:55:00+03:00';
    assert.equal(one({ audio: 'moss.m4a' }, { misses: [miss('05', TODAY, { droppedAt })] }).line, 'The tracker changed after your click, so HQ took the click back.');
    assert.equal(one({ audio: 'moss.m4a' }, { misses: [miss('05', TODAY, { refusedAt: droppedAt })] }).line, 'The autopilot did not take your click: it did not fit its tracker.');
  });

  it('a "Send the form" that was taken back says nothing more once the founder said that they did not come', () => {
    const undone = click('05', TODAY, { undoneAt: '2026-12-22T11:52:00+03:00', readAt: '2026-12-22T11:55:00+03:00', doneAt: '2026-12-22T11:53:00+03:00' });
    const back = one({}, { clicks: [undone] });
    assert.deepEqual([back.state, back.clicked, back.offers, back.line], ['ready', null, ['form', 'missed'], '']);
  });

  it('the row stays until the autopilot has logged the call, also one with a programme witness and after its day', () => {
    const clicked = { misses: [miss('05', YESTERDAY, { readAt: '2026-12-21T12:00:00+03:00' })] };
    assert.equal(one({ date: YESTERDAY, audio: WITNESS }, clicked).state, 'working');
    assert.deepEqual(forms([{ ...row, date: '', audio: WITNESS }], clicked), []);
  });

  it('gives the buttons back with the reason, when it was refused or the row changed', () => {
    const refused = one({}, { misses: [miss('05', TODAY, { refusedAt: '2026-12-22T12:00:00+03:00' })] });
    assert.deepEqual([refused.state, refused.offers], ['ready', ['form', 'missed']]);
    assert.equal(refused.line, 'The autopilot did not take your click: it did not fit its tracker. Press again if they did not come.');
    assert.match(one({}, { misses: [miss('05', TODAY, { droppedAt: '2026-12-22T11:55:00+03:00' })] }).line, /^The tracker changed after your click/);
    // The last click speaks, whichever button it was.
    const older = miss('05', TODAY, { at: '2026-12-22T11:40:00+03:00', refusedAt: '2026-12-22T11:45:00+03:00' });
    assert.equal(one({}, { misses: [older], clicks: [click('05', TODAY, { undoneAt: '2026-12-22T11:52:00+03:00' })] }).line, '');
    assert.match(one({}, { misses: [miss('05', TODAY, { undoneAt: '2026-12-22T11:55:00+03:00', readAt: '2026-12-22T12:00:00+03:00' })] }).line, /^The autopilot had already started when you pressed Undo\. The autopilot has it/);
  });

  it('says so when HQ took the click back because the call got a new time', () => {
    const taken = miss('05', TODAY, { at: '2026-12-22T10:06:00+03:00', droppedAt: '2026-12-22T10:20:00+03:00' });
    const later = one({ time: '11:00' }, { misses: [taken] });
    assert.deepEqual([later.state, later.offers], ['ready', ['form', 'missed']]);
    assert.equal(later.line, 'This call got a new time after your click, so HQ took the click back. Press again if they did not come.');
    // One that a run had read was logged. It says nothing about the new call.
    assert.equal(one({ time: '11:00' }, { misses: [{ ...taken, droppedAt: null, readAt: '2026-12-22T10:15:00+03:00' }] }).line, '');
  });

  it('a click that is done with leaves nothing behind when the person came after all', () => {
    const done = miss('05', TODAY, { readAt: '2026-12-22T11:50:00+03:00', doneAt: '2026-12-22T11:55:00+03:00' });
    const back = one({}, { misses: [done] });
    assert.deepEqual([back.state, back.clicked, back.offers, back.line], ['ready', null, ['form', 'missed'], '']);
    assert.equal(one({}, { misses: [done], clicks: [click('05', TODAY)] }).clicked, 'form');
  });

  it('a new call with the same person later that day starts afresh', () => {
    const at = (time: string, now: string) => forms([{ ...row, time }], { now: new Date(now), misses: [miss('05', TODAY, { readAt: '2026-12-22T12:00:00+03:00' })] });
    assert.deepEqual(at('16:00', '2026-12-22T15:50:00+03:00'), []);
    assert.deepEqual(at('16:00', '2026-12-22T16:10:00+03:00').map((f) => [f.state, f.offers, f.line]), [['ready', ['form', 'missed'], '']]);
  });
});

describe('the calls nobody came to', () => {
  const LATER = { no: '06', name: 'Mr. Ravi Menon', date: TODAY, time: '11:00' };
  const ROW = { no: '05', name: 'Dr. Ada Moss', date: TODAY, time: '11:00' };
  const missed = (rows: Row[], clicks: FormClick[], now = NOW) => {
    const { slots, bookings } = files(rows, now);
    const people = bookings.map(({ call, email }) => ({ call, email }));
    const out = missedCalls(slots, people, clicks);
    const tracker = parseInterviews([HEAD, ...rows.map((r) => `${r.no},${r.name},Org,,,,${r.date},,,,,${r.audio ? `"${r.audio}"` : ''},,,${r.portal ?? ''},`)].join('\n'), now);
    const mine = missedCalls(tracker.slots, people, clicks);
    return { calls: [...out.calls].map((call) => call.person), slots: [...out.slots].map((slot) => slot.no), after: settleToday(freeMissed(tracker, mine.slots, now), people, now) };
  };

  it('are the ones the founder clicked and the ones the bookings name, and no other', () => {
    assert.deepEqual(missed([ROW, LATER], []).slots, []);
    const clicked = missed([ROW, LATER], [miss('05', TODAY)]);
    assert.deepEqual([clicked.calls, clicked.slots], [['Dr. Ada Moss'], ['05']]);
    const note = missed([{ ...ROW, booking: 'The call did not happen: she did not join on Tue 22 Dec 11:00 Riyadh.' }, LATER], []);
    assert.deepEqual([note.calls, note.slots], [['Dr. Ada Moss'], ['05']]);
    // Taken back, for somebody else, for another day, or from before the call: no missed call.
    for (const change of [{ undoneAt: '2026-12-22T11:55:00+03:00' }, { who: who('Mr. Zed Otto') }, { date: YESTERDAY }, { at: '2026-12-22T10:59:00+03:00' }]) {
      assert.deepEqual(missed([ROW], [miss('05', TODAY, change)]).slots, [], JSON.stringify(change));
    }
  });

  it('are not the ones that got another day after the click, although the tracker still has the old one', () => {
    for (const rows of [[{ ...ROW, bookedFor: '2026-12-29' }], [ROW, { ...ROW, no: '', date: '', bookedFor: '2026-12-29' }]]) {
      assert.deepEqual(missed(rows, [miss('05', TODAY)]).slots, []);
      const { slots, bookings } = files(rows);
      assert.deepEqual(callForms({ now: NOW, ...REST, slots, bookings, misses: [miss('05', TODAY)] }), []);
    }
  });

  it('are the moved call itself when the tracker still has the old day', () => {
    const { slots, bookings } = files([{ ...ROW, date: YESTERDAY, bookedFor: TODAY }]);
    const out = missedCalls(slots, bookings.map(({ call, email }) => ({ call, email })), [miss('05', YESTERDAY)]);
    assert.deepEqual([...out.calls], [must(bookings[0]).call]);
  });

  it('are never counted as interviews: today, the day after, or with a programme witness', () => {
    for (const audio of [undefined, WITNESS]) {
      for (const now of [NOW, new Date('2026-12-23T09:00:00Z')]) {
        const without = missed([{ ...ROW, audio }], [], now).after;
        assert.equal(without.progress.held + without.progress.witnessed, 1);
        const { progress, slots } = missed([{ ...ROW, audio }], [miss('05', TODAY)], now).after;
        assert.deepEqual([progress.held, progress.witnessed, progress.booked, slots[0]?.state], [0, 0, 0, 'empty']);
        assert.equal(progress.toBook, without.progress.toBook + 1);
      }
    }
  });

  it('do not take an interview in writing out of the count, given by someone who had missed the call that day', () => {
    const { slots, bookings } = files([{ ...ROW, format: 'written (email)', booking: 'The call did not happen: she did not join on Tue 22 Dec 11:00 Riyadh.' }]);
    const out = missedCalls(slots, bookings.map(({ call, email }) => ({ call, email })), []);
    assert.deepEqual([out.calls.size, out.slots.size], [1, 0]);
  });
});
