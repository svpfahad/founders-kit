import './helpers/env.ts';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { SourceError } from '../src/lib/files.ts';
import { emptyProgress, parseInterviews, readInterviews } from '../src/readers/interviews.ts';
import { stage02Text } from './helpers/paths.ts';
import { must } from './helpers/util.ts';

const NOW = new Date('2026-12-20T16:45:00Z'); // 19:45 in Riyadh, 28 days before the due date
const HEADER =
  'no,customer_name_or_code,organisation,role,segment,qualified_buyer,interview_date,format,duration_min,official_email,phone,audio_file,confirmation_form_signed,confirmation_emailed,submitted_in_portal,notes';

/** A tracker row with the few columns that matter. */
function row(no: string, name: string, date: string, portal = '', notes = ''): string {
  const quote = (cell: string) => (/[",\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell);
  return [no, name, 'Org', '', '', '', date, '', '', '', '', '', '', '', portal, notes].map(quote).join(',');
}

function parse(rows: string[], now = NOW) {
  return parseInterviews(`${HEADER}\n${rows.join('\n')}\n`, now);
}

describe('an interview in writing', () => {
  const written = (date: string, format = 'written (LinkedIn)', portal = '') => must(parse([`08,Prof. Rolf Dahl,Org,,,,${date},${format},,rolf@example.edu,,none needed: answered in writing,,,${portal},"answered in writing ${date}, no call because he travels"`]).slots[0]);

  it('is held on its own day: no call is still to come', () => {
    assert.equal(written('2026-12-20').state, 'held');
    assert.equal(written('2026-12-20', 'Google Meet').state, 'booked', 'a call of today is still ahead');
    assert.equal(written('2026-12-19').state, 'held');
    assert.equal(written('2026-12-21').state, 'booked', 'a day that has not come yet says nothing about answers');
    assert.equal(written('2026-12-20', 'written (email)', 'yes').state, 'submitted');
  });

  it('says nothing about a recording or a witness', () => {
    const slot = written('2026-12-20');
    assert.deepEqual([slot.written, slot.witness, slot.witnessUnsure, slot.saidNo, slot.recordingBarred], [true, false, false, false, false]);
    assert.equal(written('2026-12-20', 'Google Meet').written, false);
  });
});

describe('parseInterviews: the fixture file', () => {
  const { progress, slots } = parseInterviews(stage02Text('interview-tracker.csv'), NOW);
  const slot = (no: string) => must(slots.find((s) => s.no === no), `slot ${no}`);

  it('reads all 15 slots', () => {
    assert.equal(slots.length, 15);
    assert.deepEqual(
      slots.map((s) => s.no),
      Array.from({ length: 15 }, (_, i) => String(i + 1).padStart(2, '0')),
    );
  });

  it('counts each state', () => {
    assert.equal(progress.submitted, 1);
    assert.equal(progress.held, 2);
    assert.equal(progress.booked, 5);
    assert.equal(slots.filter((s) => s.state === 'empty').length, 7);
  });

  it('works out what is left', () => {
    assert.equal(progress.target, 15);
    assert.equal(progress.toBook, 7);
    assert.equal(progress.dueDate, '2027-01-17');
    assert.equal(progress.daysLeft, 28);
    // (15 - 1 submitted - 2 held) still to hold, over 28 days.
    assert.equal(progress.perDay, 0.4);
  });

  it('lists every slot with its state and name', () => {
    assert.equal(progress.slots.length, 15);
    assert.deepEqual(progress.slots[0], { no: '01', state: 'submitted', name: 'Mr. Tomas Varga' });
    assert.deepEqual(progress.slots[14], { no: '15', state: 'empty', name: '' });
  });

  it('counts "yes (20 Nov, by Sara; under review)" as submitted', () => {
    assert.equal(slot('01').state, 'submitted');
  });

  it('counts "filled in … NOT submitted" on a past date as held, not submitted', () => {
    const s = slot('02');
    assert.equal(s.state, 'held');
    assert.equal(s.portalNote, 'filled in portal slot 02 on 20 Nov, on review page, NOT submitted');
  });

  it('counts a past date with an empty portal cell as held', () => {
    assert.equal(slot('07').state, 'held');
    assert.equal(slot('07').portalNote, '');
  });

  it('counts future dates as booked', () => {
    for (const no of ['03', '04', '05', '06']) assert.equal(slot(no).state, 'booked', no);
  });

  it('reads a date that has a time after it', () => {
    assert.equal(slot('10').state, 'booked');
    assert.equal(slot('10').date, '2031-04-01');
    assert.equal(slot('10').name, 'P-07');
  });

  it('counts a named row with no date as empty', () => {
    assert.equal(slot('08').state, 'empty');
    assert.equal(slot('08').name, 'Prof. Rolf Dahl');
    assert.equal(slot('09').state, 'empty');
  });

  it('counts a dated row with no name as empty', () => {
    assert.equal(slot('11').state, 'empty');
    assert.equal(slot('11').date, '2031-05-01');
  });

  it('keeps the notes of each row', () => {
    assert.match(slot('03').notes, /^booked via LinkedIn 2026-11-09, Google Meet link/);
    assert.equal(slot('04').notes, 'booked via email 2026-11-09; MS Teams');
    assert.equal(slot('05').notes, 'TENTATIVE; booked via WhatsApp 2026-11-09');
  });
});

describe('parseInterviews: the rules', () => {
  it('counts only an answer that starts with "yes" as submitted', () => {
    const { slots } = parse([
      row('01', 'A', '2025-01-01', 'yes'),
      row('02', 'B', '2025-01-01', 'Yes, 18 Dec'),
      row('03', 'C', '2025-01-01', '  YES'),
      row('04', 'D', '2025-01-01', 'yesterday I filled it in'),
      row('05', 'E', '2025-01-01', 'no'),
      row('06', 'F', '2025-01-01', 'not yes'),
    ]);
    assert.deepEqual(
      slots.map((s) => s.state),
      ['submitted', 'submitted', 'submitted', 'held', 'held', 'held'],
    );
  });

  it('counts a submitted row whatever its date or name', () => {
    const { slots } = parse([row('01', '', '', 'yes'), row('02', 'B', '2031-01-01', 'yes')]);
    assert.deepEqual(
      slots.map((s) => s.state),
      ['submitted', 'submitted'],
    );
  });

  it('counts today as booked and yesterday as held, by the date in Riyadh', () => {
    const { slots } = parse([row('01', 'A', '2026-12-20'), row('02', 'B', '2026-12-19'), row('03', 'C', '2026-12-21')]);
    assert.deepEqual(
      slots.map((s) => s.state),
      ['booked', 'held', 'booked'],
    );
  });

  it('turns a call on the Riyadh day before into held after Riyadh midnight', () => {
    // 21:30 UTC is 00:30 on 21 Dec in Riyadh.
    const { slots } = parse([row('01', 'A', '2026-12-20')], new Date('2026-12-20T21:30:00Z'));
    assert.equal(must(slots[0]).state, 'held');
  });

  it('skips rows that have no number', () => {
    const { slots } = parse([row('01', 'A', '2031-01-01'), row('', 'B', '2031-01-01')]);
    assert.equal(slots.length, 1);
  });

  it('never gives a negative number to book', () => {
    const rows = Array.from({ length: 25 }, (_, i) => row(String(i + 1), `P${i}`, '2031-01-01'));
    const { progress } = parse(rows);
    assert.equal(progress.booked, 25);
    assert.equal(progress.toBook, 0);
  });

  it('divides by one day when the due date has passed', () => {
    const { progress } = parse([row('01', 'A', '2025-01-01', 'yes')], new Date('2027-01-19T09:00:00Z'));
    assert.equal(progress.daysLeft, -2);
    assert.equal(progress.perDay, 14);
  });

  it('reads a file with only a header as 15 slots to book', () => {
    const { progress, slots } = parseInterviews(`${HEADER}\n`, NOW);
    assert.equal(slots.length, 0);
    assert.equal(progress.toBook, 15);
    assert.equal(progress.submitted, 0);
  });
});

describe('parseInterviews: a file that cannot be read', () => {
  it('names the missing column in plain words', () => {
    const text = stage02Text('interview-tracker.csv').replace('submitted_in_portal', 'sent_to_portal');
    assert.throws(
      () => parseInterviews(text, NOW),
      (error: unknown) => {
        assert.ok(error instanceof SourceError);
        assert.equal(
          error.plain,
          'interview-tracker.csv has no "submitted_in_portal" column. HQ expects: no, customer_name_or_code, interview_date, submitted_in_portal.',
        );
        return true;
      },
    );
  });

  it('names every missing column for an empty file', () => {
    assert.throws(
      () => parseInterviews('', NOW),
      (error: unknown) => error instanceof SourceError && /"no", "customer_name_or_code", "interview_date", "submitted_in_portal"/.test(error.plain),
    );
  });
});

describe('emptyProgress and readInterviews', () => {
  it('describes a tracker that could not be read', () => {
    const p = emptyProgress(NOW);
    assert.equal(p.submitted, 0);
    assert.equal(p.witnessed, 0);
    assert.equal(p.held, 0);
    assert.equal(p.booked, 0);
    assert.equal(p.toBook, 15);
    assert.equal(p.daysLeft, 28);
    assert.equal(p.perDay, 0.5);
    assert.deepEqual(p.slots, []);
  });

  it('reads the fixture tracker through the file reader', () => {
    const read = readInterviews(NOW);
    assert.equal(read.slots.length, 15);
    assert.equal(read.progress.submitted, 1);
  });
});

describe('parseInterviews: a draft that waits for Submit', () => {
  it('knows "draft (...)", which does not count as submitted', () => {
    const { slots, progress } = parse([
      row('01', 'Dr. Ada Moss', '2026-12-18', 'draft (portal slot 01; filled 2026-12-19 10:00)'),
      row('02', 'Ms. Ines Duarte', '2026-12-18', ' Draft(portal slot 02)'),
      row('03', 'Mr. Ravi Menon', '2026-12-18', 'yes (portal slot 03; submitted by the founder, seen 19 Dec 09:00)'),
      row('04', 'Dr. Olav Berg', '2026-12-18', 'filled in as a draft, NOT submitted'),
      row('05', 'Mr. Zed Otto', '2026-12-18'),
    ]);
    assert.deepEqual(slots.map((s) => `${s.state} ${s.draft}`), ['held true', 'held true', 'submitted false', 'held false', 'held false']);
    assert.equal(progress.submitted, 1);
  });
});
