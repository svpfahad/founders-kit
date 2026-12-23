import './helpers/env.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { PATHS } from '../src/config.ts';
import { SourceError } from '../src/lib/files.ts';
import { briefFor, orderCalls, parseBookings, readBookings, readBriefs, saysMissed, type Brief } from '../src/readers/bookings.ts';
import { stage02Text } from './helpers/paths.ts';
import { must } from './helpers/util.ts';

const NOW = new Date('2026-12-20T16:45:00Z'); // 19:45 in Riyadh
const HEADER = 'person,organisation,segment,date_riyadh,time_riyadh,their_timezone,meeting_link,official_email,booked_on,notes';

function brief(id: string): Brief {
  const m = /^(\d{4}-\d{2}-\d{2})-(.+?)(?:-brief)?$/.exec(id);
  return { id, date: m?.[1] ?? '', name: m?.[2] ?? id, path: `/nowhere/${id}.pdf`, page: false };
}

function oneRow(cells: Partial<Record<'person' | 'date' | 'time' | 'link' | 'notes', string>>, now = NOW) {
  const row = [
    cells.person ?? 'Dr. Test Person',
    'Test Org',
    'A',
    cells.date ?? '2031-03-04',
    cells.time ?? '10:00',
    '',
    cells.link ?? '',
    '',
    '',
    cells.notes ?? '',
  ].map((cell) => (/[",\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell));
  return must(parseBookings(`${HEADER}\n${row.join(',')}\n`, [], now)[0]).call;
}

const readBriefIds = () => readBriefs().map((b) => b.id).sort();

describe('readBriefs', () => {
  it('lists each brief once, and ignores the file name with a space', () => {
    assert.deepEqual(readBriefIds(), [
      '2026-12-22-whitfield-brief',
      '2031-03-04-whitfield-brief',
      '2031-03-05-okafor-brief',
      '2031-03-09-ek-brief',
    ]);
  });

  it('reads the date and the name out of the file name', () => {
    const b = must(readBriefs().find((x) => x.id === '2031-03-05-okafor-brief'));
    assert.equal(b.date, '2031-03-05');
    assert.equal(b.name, 'okafor');
    assert.equal(b.path, path.join(PATHS.briefsDir, '2031-03-05-okafor-brief.pdf'));
    assert.equal(b.page, false);
  });

  it('takes the web page of a brief when there is one, not the PDF next to it', () => {
    const b = must(readBriefs().find((x) => x.id === '2031-03-04-whitfield-brief'));
    assert.equal(b.path, path.join(PATHS.briefsDir, '2031-03-04-whitfield-brief.html'));
    assert.equal(b.page, true);
  });

  it('never takes the list of all calls, which sits in the same folder, for a brief', () => {
    assert.ok(fs.existsSync(path.join(PATHS.briefsDir, 'all-calls.html')));
    assert.ok(!readBriefIds().includes('all-calls'));
  });
});

describe('briefFor', () => {
  const briefs = [
    brief('2026-12-22-whitfield-brief'),
    brief('2031-03-04-whitfield-brief'),
    brief('2031-03-05-okafor-brief'),
    brief('2031-03-07-al-example-brief'),
  ];

  it('prefers the brief of the same day', () => {
    assert.equal(briefFor(briefs, 'Prof. Dana Whitfield', '2031-03-04'), '2031-03-04-whitfield-brief');
    assert.equal(briefFor(briefs, 'Prof. Dana Whitfield', '2026-12-22'), '2026-12-22-whitfield-brief');
  });

  it('takes the only brief that carries the name when no day matches', () => {
    assert.equal(briefFor(briefs, 'Dr. Chidi Okafor', '2031-03-06'), '2031-03-05-okafor-brief');
    assert.equal(briefFor(briefs, 'Dr. Chidi Okafor', ''), '2031-03-05-okafor-brief');
  });

  it('gives null when several briefs carry the name and none is of the same day', () => {
    assert.equal(briefFor(briefs, 'Prof. Dana Whitfield', '2031-04-01'), null);
    assert.equal(briefFor(briefs, 'Prof. Dana Whitfield', ''), null);
  });

  it('gives null for a person with no brief', () => {
    assert.equal(briefFor(briefs, 'Mr. Pavel Horak', '2031-03-10'), null);
    assert.equal(briefFor(briefs, '', '2031-03-04'), null);
  });

  it('matches a name made of two words', () => {
    assert.equal(briefFor(briefs, 'Prof. Al-Example Khalid', '2031-03-07'), '2031-03-07-al-example-brief');
  });

  it('matches whole words only', () => {
    assert.equal(briefFor([brief('2031-03-04-whit-brief')], 'Prof. Dana Whitfield', '2031-03-04'), null);
    assert.equal(briefFor([brief('2031-03-04-field-brief')], 'Prof. Dana Whitfield', '2031-03-04'), null);
  });

  it('ignores the order and the case of the words in the person', () => {
    assert.equal(briefFor(briefs, 'WHITFIELD, Dana', '2031-03-04'), '2031-03-04-whitfield-brief');
  });

  it(
    'finds the brief of a person whose name is two letters long',
    () => {
      assert.equal(briefFor([brief('2031-03-09-ek-brief')], 'Prof. Jonas Ek', '2031-03-09'), '2031-03-09-ek-brief');
    },
  );
});

describe('parseBookings: the fixture file', () => {
  const briefs = readBriefs();
  const bookings = parseBookings(stage02Text('bookings.csv'), briefs, NOW);
  const call = (person: string) => must(bookings.find((b) => b.call.person === person), person).call;

  it('reads every row that has a person and skips the empty row', () => {
    assert.equal(bookings.length, 10);
  });

  it('sets the status from the time', () => {
    const statuses = Object.fromEntries(bookings.map((b) => [b.call.person, b.call.status]));
    assert.deepEqual(statuses, {
      'Prof. Dana Whitfield': 'upcoming',
      'Dr. Chidi Okafor': 'upcoming',
      'Eng. Lena Brandt': 'unscheduled',
      'Dr. Priya Raman': 'upcoming',
      'Prof. Jonas Ek': 'upcoming',
      'Ms. Amara Nwosu': 'past',
      'Mr. Pavel Horak': 'upcoming',
      'Ms. Ines Duarte': 'upcoming',
      'Dr. Elif Kaya': 'unscheduled',
      'Mr. Ravi Menon': 'unscheduled',
    });
  });

  it('turns Riyadh time into the right instant', () => {
    const w = must(bookings.find((b) => b.call.person === 'Prof. Dana Whitfield'));
    assert.equal(must(w.start).toISOString(), '2031-03-04T07:00:00.000Z');
    assert.equal(new Date(must(w.call.start)).toISOString(), '2031-03-04T07:00:00.000Z');
  });

  it('has no start for a postponed row, an hour of 25 and a 31st of February', () => {
    assert.equal(call('Eng. Lena Brandt').start, null);
    assert.equal(call('Dr. Elif Kaya').start, null);
    assert.equal(call('Mr. Ravi Menon').start, null);
  });

  it('reads a Meet link', () => {
    assert.deepEqual(call('Prof. Dana Whitfield').join, {
      kind: 'link',
      url: 'https://meet.google.com/abc-defg-hij',
      host: 'meet.google.com',
      label: 'Meet',
    });
    assert.deepEqual(call('Prof. Dana Whitfield').backup, { kind: 'none' });
  });

  it('reads a Zoom link followed by text and keeps only the link', () => {
    assert.deepEqual(call('Dr. Chidi Okafor').join, {
      kind: 'link',
      url: 'https://example.zoom.us/j/123',
      host: 'example.zoom.us',
      label: 'Zoom',
    });
  });

  it('reads an in-person row with a Meet backup', () => {
    const raman = call('Dr. Priya Raman');
    assert.deepEqual(raman.join, { kind: 'place', text: 'In person: their office, Building 2' });
    assert.deepEqual(raman.backup, {
      kind: 'link',
      url: 'https://meet.google.com/xyz-abcd-efg',
      host: 'meet.google.com',
      label: 'Meet',
    });
  });

  it('reads an empty link cell as no way to join', () => {
    assert.deepEqual(call('Eng. Lena Brandt').join, { kind: 'none' });
    assert.deepEqual(call('Mr. Ravi Menon').join, { kind: 'none' });
  });

  it('marks a row whose notes start with TENTATIVE and takes the word out of the note', () => {
    const ek = call('Prof. Jonas Ek');
    assert.equal(ek.tentative, true);
    assert.equal(ek.note, 'Waiting for his confirmation.');
    assert.equal(call('Prof. Dana Whitfield').tentative, false);
  });

  it('keeps a comma inside a quoted cell', () => {
    assert.equal(call('Mr. Pavel Horak').organisation, 'Halcyon Greenhouses, Ltd');
  });

  it('keeps a line break inside a quoted cell and uses the first sentence as the note', () => {
    assert.equal(call('Ms. Ines Duarte').note, 'First line of the note.');
  });

  it('keeps the segment and their time as written', () => {
    const okafor = call('Dr. Chidi Okafor');
    assert.equal(okafor.segment, 'B');
    assert.equal(okafor.theirTime, '13:30 Lagos (UTC+1)');
  });

  it('finds the brief of the same day, then the one brief with the name', () => {
    assert.equal(call('Prof. Dana Whitfield').briefId, '2031-03-04-whitfield-brief');
    assert.equal(call('Dr. Chidi Okafor').briefId, '2031-03-05-okafor-brief');
    assert.equal(call('Mr. Pavel Horak').briefId, null);
  });

  it(
    'finds the brief of the same day for a person with a two-letter name',
    () => {
      assert.equal(call('Prof. Jonas Ek').briefId, '2031-03-09-ek-brief');
    },
  );

  it('gives each call its own id, and the same id when read again', () => {
    const ids = bookings.map((b) => b.call.id);
    assert.equal(new Set(ids).size, ids.length);
    const again = parseBookings(stage02Text('bookings.csv'), briefs, NOW);
    assert.deepEqual(
      again.map((b) => b.call.id),
      ids,
    );
  });

  it('gives a second call with the same person an id of its own, and so a row written twice', () => {
    const header = 'person,organisation,segment,date_riyadh,time_riyadh,their_timezone,meeting_link,official_email,booked_on,notes';
    const rows = [
      'Dr. Lina Marsh,Meadow Wells,B,2031-03-09,10:00,,,,2031-03-01,first call',
      'Dr. Lina Marsh,Meadow Wells,B,2031-03-16,10:00,,,,2031-03-01,follow-up a week later',
      'Dr. Lina Marsh,Meadow Wells,B,2031-03-16,15:00,,,,2031-03-01,and one more that afternoon',
      'Dr. Lina Marsh,Meadow Wells,B,2031-03-16,15:00,,,,2031-03-01,the same row written twice',
      'Dr. Lina Marsh,Meadow Wells,B,,,,,,2031-03-01,no time yet',
      'Dr. Lina Marsh,Meadow Wells,B,,,,,,2031-03-01,no time yet either',
    ];
    const read = () => parseBookings([header, ...rows].join('\n'), [], NOW).map((b) => b.call.id);
    assert.equal(new Set(read()).size, rows.length);
    assert.deepEqual(read(), read());
    // A row added below changes no id above it.
    const before = read();
    rows.push('Dr. Lina Marsh,Meadow Wells,B,2031-03-23,10:00,,,,2031-03-01,later still');
    assert.deepEqual(read().slice(0, before.length), before);
  });

  it('keeps the row order in `row`', () => {
    assert.deepEqual(
      bookings.map((b) => b.row),
      [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
    );
  });
});

describe('parseBookings: a call nobody came to', () => {
  // Tue 4 Mar 2031, 10:00 in Riyadh.
  const START = new Date('2031-03-04T07:00:00Z');
  const DURING = new Date('2031-03-04T07:08:00Z');
  const NOTE = 'The call did not happen: Dr. Test Person did not join on Tue 4 Mar 10:00 Riyadh (Sara, 4 Mar 2031). New times sent by email 4 Mar 10:25: Wed 5 Mar 11:00.';

  it('is over at once, also while its half hour still runs', () => {
    const call = oneRow({ notes: NOTE }, DURING);
    assert.deepEqual([call.status, call.missed], ['past', true]);
    const other = oneRow({ notes: 'Booked by email.' }, DURING);
    assert.deepEqual([other.status, other.missed, 'missed' in other], ['upcoming', undefined, false]);
  });

  it('is only the call of that day and time: a new time in the same row is a new call', () => {
    const before = `Booked again by email 4 Mar 12:02, she picked Wed 5 Mar 11:00. ${NOTE}`;
    for (const cells of [{ date: '2031-03-05', time: '11:00' }, { time: '16:00' }, { date: '2031-04-04' }]) {
      for (const now of [DURING, new Date('2031-05-01T09:00:00Z')]) {
        assert.equal(oneRow({ ...cells, notes: before }, now).missed, undefined, JSON.stringify(cells));
      }
    }
    assert.equal(oneRow({ notes: before }, DURING).missed, true);
    // Missed a second time.
    const twice = `The call did not happen: she did not join on Wed 5 Mar 11:00 Riyadh. ${NOTE}`;
    assert.equal(oneRow({ date: '2031-03-05', time: '11:00', notes: twice }, new Date('2031-03-05T08:10:00Z')).missed, true);
  });

  it('is never one that is still to come, or that has no time', () => {
    assert.deepEqual([oneRow({ notes: NOTE }, new Date('2031-03-04T06:59:00Z')).status, oneRow({ notes: NOTE }, new Date('2031-03-04T06:59:00Z')).missed], ['upcoming', undefined]);
    assert.deepEqual([oneRow({ time: '', notes: NOTE }, DURING).status, oneRow({ time: '', notes: NOTE }, DURING).missed], ['unscheduled', undefined]);
  });

  it('is read from the sentence the autopilot writes, and from nothing looser', () => {
    for (const says of [
      'the call did not happen: Dr. A. Person (KSU) did not join on Tue 4 Mar 10:00 Riyadh and no new time could be agreed',
      'Questions sent instead. The call did not happen: he did not join on Tuesday 4 March 2031, 10:00',
      'The call did not happen: she did not come on Tue 4 Mar 10:00 Riyadh',
      'THE CALL DID NOT HAPPEN: they did not show up on 4 Mar 10:00',
      NOTE.replace(/ (\d{1,2}:\d{2})/, ' at $1'),
    ]) assert.equal(saysMissed(says, START), true, says);
    for (const says of [
      '',
      'The call did not happen. New times sent by email 4 Mar 10:00',
      'The call did not happen: moved by them; new time Tue 4 Mar 10:00',
      'He did not join on Tue 4 Mar 10:00',
      'The call did not happen: he did not join on Tue 4 Mar 10:00'.replace('2031', '').replace('4 Mar', '4 Mar 2030'),
      'The call did not happen: he did not join on Tue 4 Mar 11:00',
      'The call did not happen: he did not join',
      'Did the call happen? She did not join on Tue 4 Mar 10:00',
    ]) assert.equal(saysMissed(says, START), false, says);
  });

  it('is read from the very words the autopilot is told to write', () => {
    // The example in the instructions, with a name where the renderer puts the founder's.
    const rules = fs.readFileSync(new URL('../../../outreach/no-show.template.md', import.meta.url), 'utf8').replace(/\{\{[^{}]+\}\}/g, 'Sara');
    const said = [...rules.matchAll(/`(The call did not happen: [^`]+)`/g)].map((m) => m[1] as string);
    assert.ok(said.length > 0, 'the instructions quote the sentence');
    for (const sentence of said) {
      const [, day, month, clock, year] = must(/ (\d{1,2}) ([A-Z][a-z]{2}) (\d{2}:\d{2}) Riyadh \(Sara, \d{1,2} [A-Z][a-z]{2} (\d{4})\)/.exec(sentence), sentence);
      const start = new Date(`${day} ${month} ${year} ${clock} GMT+0300`);
      assert.equal(saysMissed(sentence, start), true, sentence);
      assert.equal(saysMissed(`${sentence} New times sent by email 9 Mar 11:52: Wed 10 Mar 10:00, Thu 11 Mar 10:00 Riyadh.`, start), true, sentence);
      assert.equal(saysMissed(sentence, new Date(start.getTime() + 86_400_000)), false, sentence);
    }
  });

  it('is read in one pass, however long the notes are', () => {
    const long = `${'call did not happen: did not join on '.repeat(4000)}${NOTE}`;
    const from = performance.now();
    assert.equal(saysMissed(long, START), true);
    assert.ok(performance.now() - from < 500);
  });
});

describe('parseBookings: status and links', () => {
  it('calls a call over 30 minutes after its start', () => {
    // 2031-03-04 10:00 Riyadh is 07:00 UTC.
    assert.equal(oneRow({}, new Date('2031-03-04T07:29:00Z')).status, 'upcoming');
    assert.equal(oneRow({}, new Date('2031-03-04T07:31:00Z')).status, 'past');
    assert.equal(oneRow({}, new Date('2031-03-04T06:00:00Z')).status, 'upcoming');
  });

  it('calls a row with a date but no time, or a time but no date, unscheduled', () => {
    assert.equal(oneRow({ time: '' }).status, 'unscheduled');
    assert.equal(oneRow({ date: '' }).status, 'unscheduled');
  });

  it('shows text that is not a web link as a place and never as a link', () => {
    assert.deepEqual(oneRow({ link: 'javascript:alert(1)' }).join, { kind: 'place', text: 'javascript:alert(1)' });
    assert.deepEqual(oneRow({ link: 'Teams link in his invite email' }).join, {
      kind: 'place',
      text: 'Teams link in his invite email',
    });
  });

  it('reads "IN PERSON" alone', () => {
    assert.deepEqual(oneRow({ link: 'IN PERSON' }).join, { kind: 'place', text: 'In person' });
  });

  it('reads a place with a link in it as a place with a backup', () => {
    const c = oneRow({ link: 'Their office https://meet.google.com/aaa-bbbb-ccc' });
    assert.deepEqual(c.join, { kind: 'place', text: 'Their office' });
    assert.equal(c.backup.kind, 'link');
  });

  it('reads an http link as a link', () => {
    const c = oneRow({ link: 'http://meet.example.org/room' });
    assert.equal(c.join.kind, 'link');
  });

  it('marks a row tentative from the link cell or from the word TENTATIVE in the notes', () => {
    assert.equal(oneRow({ link: 'tentative: https://meet.google.com/a' }).tentative, true);
    assert.equal(oneRow({ notes: 'TENTATIVE: waiting' }).tentative, true);
    assert.equal(oneRow({ notes: 'tentative. waiting' }).tentative, true);
    assert.equal(oneRow({ notes: 'Confirmed.' }).tentative, false);
  });

  it('cuts a long note to a sentence of at most 160 characters', () => {
    const note = oneRow({ notes: `${'word '.repeat(60)}end.` }).note;
    assert.ok(note.length <= 160);
    assert.ok(note.endsWith('…'));
  });
});

describe('parseBookings: a file that cannot be read', () => {
  it('names the missing columns in plain words', () => {
    const text = 'person,organisation,segment\nDr. X,Org,A\n';
    assert.throws(
      () => parseBookings(text, [], NOW),
      (error: unknown) => {
        assert.ok(error instanceof SourceError);
        assert.match(error.plain, /^bookings\.csv has no "date_riyadh", "time_riyadh", "meeting_link", "notes" column\./);
        assert.match(error.plain, /HQ expects: person, organisation, date_riyadh, time_riyadh, meeting_link, notes/);
        return true;
      },
    );
  });

  it('names every column for an empty file', () => {
    assert.throws(
      () => parseBookings('', [], NOW),
      (error: unknown) => error instanceof SourceError && /"person"/.test(error.plain),
    );
  });

  it('reads a header-only file as no calls', () => {
    assert.deepEqual(parseBookings(`${HEADER}\n`, [], NOW), []);
  });
});

describe('readBookings and orderCalls', () => {
  it('reads the fixture file', () => {
    assert.equal(readBookings(NOW).length, 10);
  });

  it('puts upcoming soonest first, then calls without a time, then past calls newest first', () => {
    assert.deepEqual(
      orderCalls(readBookings(NOW)).map((c) => c.person),
      [
        'Prof. Dana Whitfield',
        'Dr. Chidi Okafor',
        'Dr. Priya Raman',
        'Prof. Jonas Ek',
        'Mr. Pavel Horak',
        'Ms. Ines Duarte',
        'Eng. Lena Brandt',
        'Dr. Elif Kaya',
        'Mr. Ravi Menon',
        'Ms. Amara Nwosu',
      ],
    );
  });

  it('puts several past calls newest first', () => {
    const text = `${HEADER}\nA,O,A,2025-01-01,10:00,,,,,\nB,O,A,2025-03-01,10:00,,,,,\nC,O,A,2025-02-01,10:00,,,,,\n`;
    assert.deepEqual(
      orderCalls(parseBookings(text, [], NOW)).map((c) => c.person),
      ['B', 'C', 'A'],
    );
  });
});
