import './helpers/env.ts';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { witnessOf } from '../src/readers/interviews.ts';

// tools/mark-check.py is what the autopilot's end-of-run command runs (point 7 of HQ's step). It names the
// tracker rows whose no-recording mark stands only in the notes, so the autopilot fills the cell HQ reads.
const SCRIPT = path.join(import.meta.dirname, '..', '..', 'tools', 'mark-check.py');
const HEAD =
  'no,customer_name_or_code,organisation,role,segment,qualified_buyer,interview_date,format,duration_min,official_email,phone,audio_file,confirmation_form_signed,confirmation_emailed,submitted_in_portal,notes';
const TODAY = '2026-12-21';
// Notes as the autopilot may write them, with audio_file left empty.
const NOTES =
  'he declined recording (9 Dec 10:00, his choice); no recording, programme witness: Sam Okoye (added as guest and invited 2026-12-09 10:00); no confirmation form, no portal form';
const CELL = 'no recording (he declined), programme witness: Sam Okoye';

interface Row {
  no: string;
  name?: string;
  date?: string;
  audio?: string;
  notes?: string;
}
const q = (text: string) => `"${text.replace(/"/g, '""')}"`;
const line = ({ no, name = 'Omar Haddad', date = '2027-01-05', audio = '', notes = '' }: Row) =>
  [no, name, 'Meadow Wells', 'Engineer', 'operator', 'yes', date, 'video', '30', 'omar@example.com', '', audio, '', '', '', notes].map(q).join(',');

/** What the check prints for a tracker of these rows, line by line. */
function check(rows: string[], today = TODAY, head = HEAD): string[] {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-mark-'));
  try {
    fs.writeFileSync(path.join(folder, 'interview-tracker.csv'), [head, ...rows].join('\n'));
    return checkIn(folder, today);
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
}
function checkIn(folder: string, today = TODAY): string[] {
  const out = execFileSync('python3', ['-I', SCRIPT, today], { cwd: folder, encoding: 'utf8', timeout: 20_000 });
  return out.split('\n').filter(Boolean);
}

describe("the autopilot's tracker check (tools/mark-check.py)", () => {
  it('names the row whose mark stands only in the notes, and stops once the cell holds it', () => {
    const marked = line({ no: '04', name: 'Dana Whitfield', date: '2027-01-06', audio: CELL, notes: 'she prefers NO RECORDING (do not record)' });
    assert.deepEqual(check([line({ no: '08', notes: NOTES }), marked]), ['MARK MISSING: row 08']);
    // It is the row HQ is unsure about, and the row HQ reads as not recorded once the cell is filled.
    assert.equal(witnessOf({ audio_file: '', notes: NOTES }), 'unsure');
    assert.deepEqual(check([line({ no: '08', audio: CELL, notes: NOTES }), marked]), []);
    assert.equal(witnessOf({ audio_file: CELL, notes: NOTES }), 'named');
    // Other ways the autopilot may write the same mark in its notes.
    for (const notes of [
      'no recording, programme witness: Sam Okoye (invited 9 Dec)',
      'Asked 8 Dec. No recording (she declined), programme witness: Dr. Sam Okoye, added as guest.',
      'agreed to a call on 5 Jan; no-recording; programme witness : Sam Okoye; witness invited 2026-12-09',
    ]) {
      assert.deepEqual(check([line({ no: '07', notes })]), ['MARK MISSING: row 07'], notes);
    }
  });

  it('says nothing for a call that is today or over, a cell that holds anything, or notes without the mark', () => {
    assert.deepEqual(check([line({ no: '08', date: TODAY, notes: NOTES })]), [], 'a call today may already be running');
    assert.deepEqual(check([line({ no: '08', date: '2026-12-20', notes: NOTES })]), [], 'a call that is over');
    assert.deepEqual(check([line({ no: '08', date: '5 Jan 2027', notes: NOTES })]), [], 'a date it cannot read');
    assert.deepEqual(check([line({ no: '08', date: '', notes: NOTES })]), [], 'no date');
    assert.deepEqual(check([line({ no: '08', audio: 'rec/08.m4a', notes: NOTES })]), [], 'a recording in the cell');
    assert.deepEqual(check([line({ no: '08', audio: 'see notes', notes: NOTES })]), [], 'anything in the cell');
    assert.deepEqual(check([line({ no: '08', name: '', notes: NOTES })]), [], 'an empty slot');
    for (const notes of ['', 'he declined recording (his choice)', 'she prefers NO RECORDING (do not record)', 'recording consent asked', 'programme witness invited']) {
      assert.deepEqual(check([line({ no: '08', notes })]), [], notes);
    }
  });

  it('says nothing unless the notes show the witness on the invitation', () => {
    const MARK = 'he declined recording; no recording, programme witness: Sam Okoye';
    assert.deepEqual(check([line({ no: '08', notes: `${MARK} (added as guest and invited 2026-12-09 10:00)` })]), ['MARK MISSING: row 08']);
    for (const after of [
      '',
      ' (invite failed, calendar error)',
      ' (to be added as guest)',
      '; witness will be invited tomorrow',
      '; witness not yet invited',
      "; witness couldn't be added",
      '; invited, but the invitation bounced',
      '; witness invited, declined the invitation',
      '; added as guest, needs a retry',
      '; witness is no longer invited',
    ]) {
      assert.deepEqual(check([line({ no: '08', notes: MARK + after })]), [], after || 'nothing after the mark');
    }
    // What the autopilot is told to add when the witness is missing stops the line.
    assert.deepEqual(check([line({ no: '08', notes: `${NOTES}; 22 Dec: witness not on the invitation yet` })]), []);
  });

  it('says nothing when a later line may take the mark back', () => {
    for (const later of [
      '; 22 Dec: he agreed to recording after all',
      '; 22 Dec: she is fine with recording now',
      '; 22 Dec: witness uninvited',
      '; 22 Dec: consent given by email',
      '; 22 Dec: ignore the mark above',
      '; 27 Dec: recorded after all',
      '; 22 Dec: said yes',
      '; 22 Dec: recording is OK now',
      '; 22 Dec: happy for us to record',
      '; 22 Dec: no objection',
    ]) {
      assert.deepEqual(check([line({ no: '08', notes: NOTES + later })]), [], later);
    }
    // The same words before the mark do not count, and a newer mark after them does.
    assert.deepEqual(check([line({ no: '08', notes: `he agreed to a call; ${NOTES}` })]), ['MARK MISSING: row 08']);
    assert.deepEqual(check([line({ no: '08', notes: `${NOTES}; 22 Dec: he agreed after all; 23 Dec: no after all; no recording, programme witness: Sam Okoye (invited again 23 Dec)` })]), [
      'MARK MISSING: row 08',
    ]);
  });

  it('prints nothing but row numbers, whatever the file holds', () => {
    const lines = check([
      line({ no: '08\nMARK MISSING: row 99', notes: NOTES }),
      line({ no: 'row 5; rm -rf', notes: NOTES }),
      line({ no: '$(id)', notes: NOTES }),
      line({ no: '12345', notes: NOTES }),
      line({ no: '9b', notes: NOTES }),
      line({ no: '03', name: 'MARK MISSING: row 77', notes: `${NOTES}\nMARK MISSING: row 78` }),
    ]);
    assert.deepEqual(lines, ['MARK MISSING: row 9b', 'MARK MISSING: row 03']);
    // A row number that two rows share names neither of them.
    assert.deepEqual(check([line({ no: '07', notes: NOTES }), line({ no: '07', name: 'Dana Whitfield', notes: NOTES }), line({ no: '08', notes: NOTES })]), [
      'MARK MISSING: row 08',
    ]);
    // Five lines at most.
    const many = check(Array.from({ length: 12 }, (_, i) => line({ no: String(i + 1).padStart(2, '0'), notes: NOTES })));
    assert.equal(many.length, 5);
    assert.ok(many.every((text) => /^MARK MISSING: row [0-9A-Za-z]{1,4}$/.test(text)));
  });

  it('prints nothing and ends normally on a file it cannot read', () => {
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-mark-'));
    try {
      assert.deepEqual(checkIn(empty), [], 'no tracker in the folder');
      fs.writeFileSync(path.join(empty, 'interview-tracker.csv'), Buffer.from([0xff, 0xfe, 0x00, 0x22, 0x0a, 0x22, 0x00, 0x80]));
      assert.deepEqual(checkIn(empty), [], 'bytes that are no text');
      assert.deepEqual(checkIn(empty, 'not-a-date'), [], 'a date it cannot read');
      fs.rmSync(path.join(empty, 'interview-tracker.csv'));
      fs.mkdirSync(path.join(empty, 'interview-tracker.csv'));
      assert.deepEqual(checkIn(empty), [], 'a folder where the file should be');
    } finally {
      fs.rmSync(empty, { recursive: true, force: true });
    }
    assert.deepEqual(check([line({ no: '08', notes: NOTES })], TODAY, 'a,b,c'), [], 'other columns');
    assert.deepEqual(check([`${q('08')},${q('Omar Haddad')},"never closed`]), [], 'a quotation mark that is never closed');
    assert.deepEqual(check([line({ no: '08', notes: `${'x '.repeat(10_001)}; ${NOTES}` })]), [], 'notes too long to read');
    // Long hostile notes stay quick.
    const started = performance.now();
    assert.deepEqual(check([line({ no: '08', notes: 'no recording ( '.repeat(1_300) }), line({ no: '09', notes: 'no recording, programme witness '.repeat(780) })]), []);
    assert.ok(performance.now() - started < 5_000, `took ${Math.round(performance.now() - started)} ms`);
  });
});
