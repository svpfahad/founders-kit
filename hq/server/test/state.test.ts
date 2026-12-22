import './helpers/env.ts';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseState } from '../src/readers/state.ts';
import { stage02Text } from './helpers/paths.ts';
import { must } from './helpers/util.ts';

const NOW = new Date('2026-12-20T16:45:00Z'); // 19:45 in Riyadh
const fixture = parseState(stage02Text('autopilot-state.md'), NOW);

function iso(value: Date | string | null): string | null {
  return value === null ? null : new Date(value).toISOString();
}

describe('parseState: the fixture file', () => {
  it('finds every section', () => {
    assert.equal(fixture.doFirst.length, 2);
    assert.equal(fixture.rules.length, 4);
    assert.equal(fixture.waiting.length, 11);
    assert.equal(fixture.runs.length, 7);
  });

  it('gives every entry its own id, and the same id when parsed again', () => {
    const again = parseState(stage02Text('autopilot-state.md'), NOW);
    for (const list of [fixture.doFirst, fixture.rules, fixture.waiting, fixture.runs]) {
      const ids = list.map((item) => item.id);
      assert.equal(new Set(ids).size, ids.length);
    }
    assert.deepEqual(
      again.waiting.map((w) => w.id),
      fixture.waiting.map((w) => w.id),
    );
  });
});

describe('parseState: Do first', () => {
  it('reads checked and unchecked items and ignores plain lines and plain bullets', () => {
    assert.deepEqual(
      fixture.doFirst.map((item) => [item.done, item.text]),
      [
        [true, 'Reply to Prof. Whitfield about the call time'],
        [false, "Check the new Meet link for Dr. Okafor's call"],
      ],
    );
  });

  it('does not turn "- Not for the autopilot: …" into an item', () => {
    assert.ok(!fixture.doFirst.some((item) => /Not for the autopilot/.test(item.text)));
  });

  it('reads [X], sub-bullets and wrapped lines', () => {
    const state = parseState('## Do first\n- [X] Done thing\n- [ ] Open thing\n  - with a detail\n  wrapped on\n', NOW);
    assert.deepEqual(
      state.doFirst.map((item) => [item.done, item.text]),
      [
        [true, 'Done thing'],
        [false, 'Open thing with a detail wrapped on'],
      ],
    );
  });
});

describe('parseState: Standing facts', () => {
  it('reads the stamp, a calm headline and the whole text', () => {
    const rule = must(fixture.rules[0]);
    assert.equal(rule.when, '12 Dec 2026 10:00');
    assert.equal(rule.title, 'One reminder per person');
    assert.match(rule.text, /^One reminder per person: from Gmail or from KFUPM Outlook/);
  });

  it('keeps KFUPM in capitals', () => {
    assert.match(must(fixture.rules[0]).text, /KFUPM Outlook, never/);
  });

  it('reads a stamp with a year and a headline ending in "(Sara)."', () => {
    const rule = must(fixture.rules[1]);
    assert.equal(rule.when, '12 Dec 2026 09:00');
    assert.equal(rule.title, 'Short summary after every call');
    assert.match(rule.text, /^Short summary after every call \(Sara\)\. Each held call gets five lines/);
  });

  it('joins wrapped lines and sub-bullets into the text', () => {
    assert.match(must(fixture.rules[0]).text, /Write the day in the log\. Check the log before pressing send\.$/);
    assert.match(must(fixture.rules[2]).text, /The camera\. The microphone\. The shared screen, if Sara wants slides\.$/);
  });

  it('keeps the list going after a blank line and reads a bullet with no stamp', () => {
    const rule = must(fixture.rules[3]);
    assert.equal(rule.when, '');
    assert.equal(rule.title, 'Quiet hours are on');
    assert.equal(rule.text, 'Quiet hours are on: nothing is sent after 20:00.');
  });

  it('is also found under the heading "Rules"', () => {
    const state = parseState('## Rules\n- 3 Dec: NO LATE CALLS: end by 18:00.\n', NOW);
    assert.equal(state.rules.length, 1);
    assert.equal(must(state.rules[0]).title, 'No late calls');
  });

  it(
    'keeps proper names in a shouted headline written with capitals',
    () => {
      assert.equal(must(fixture.rules[2]).title, 'Test calls are on Google Meet only');
    },
  );
});

describe('parseState: Waiting on the founder', () => {
  const waiting = fixture.waiting;
  const byStart = (start: string) => must(waiting.find((w) => w.full.startsWith(start)), start);

  it('takes the brief id from the path of the web page too, and never the list of all calls', () => {
    const state = parseState('## Waiting on the founder\n- Brief ready: Dr. D, interviews/briefs/all-calls.html, interviews/briefs/2026-12-23-test-brief.html\n', NOW);
    assert.equal(must(state.waiting[0]).briefId, '2026-12-23-test-brief');
  });

  it('classifies a "Brief ready" line as a brief and takes the brief id', () => {
    const entry = byStart('Brief ready: Dana Whitfield');
    assert.equal(entry.kind, 'brief');
    assert.equal(entry.briefId, '2026-12-22-whitfield-brief');
    assert.equal(entry.at, null);
    assert.equal(entry.done, false);
  });

  it('classifies BOOKED, and does not stop the title at "Prof."', () => {
    const entry = byStart('20 Dec 19:00: BOOKED');
    assert.equal(entry.kind, 'booked');
    assert.equal(iso(entry.at), '2026-12-20T16:00:00.000Z');
    assert.match(entry.title, /^Booked Prof\. Dana Whitfield \(Palm Grove Farms, D\)/);
    assert.ok(entry.title.length <= 120);
    assert.equal(entry.briefId, null);
  });

  it('keeps the link in the full text', () => {
    assert.match(byStart('20 Dec 19:00: BOOKED').full, /https:\/\/meet\.google\.com\/abc-defg-hij/);
  });

  it('classifies CHANGED, takes out **bold**, and does not stop at "Dr."', () => {
    const entry = byStart('20 Dec 18:00: CHANGED');
    assert.equal(entry.kind, 'changed');
    assert.equal(entry.title, 'Changed: Dr. Okafor is now Wed 30 Dec 10:00 (not 09:30), Room 5.');
    assert.equal(entry.detail, 'Please check the room with the host.');
    assert.ok(!entry.title.includes('*'));
    assert.ok(!entry.detail.includes('*'));
  });

  it('reads a time range as its start and calls it a note', () => {
    const entry = byStart('20 Dec 16:00-16:10');
    assert.equal(entry.kind, 'note');
    assert.equal(iso(entry.at), '2026-12-20T13:00:00.000Z');
    assert.match(entry.title, /^Qno 201-210 ADDED to queue\/send-queue\.csv/);
  });

  it('classifies WARM LEAD', () => {
    const entry = byStart('20 Dec 17:00');
    assert.equal(entry.kind, 'lead');
    assert.match(entry.title, /^Warm lead Prof\. Jonas Ek/);
    assert.equal(entry.detail, 'No action needed yet.');
  });

  it('classifies CALL, and does not stop the title early at the time', () => {
    const entry = byStart('20 Dec 15:00');
    assert.equal(entry.kind, 'call');
    assert.match(entry.title, /^Call tomorrow Mon 21 Dec 11:00 with Dr\. Priya Raman/);
  });

  it('classifies a request as ask and reads "~14:00"', () => {
    const entry = byStart('20 Dec ~14:00');
    assert.equal(entry.kind, 'ask');
    assert.equal(iso(entry.at), '2026-12-20T11:00:00.000Z');
  });

  it('marks "(done …)" entries as done', () => {
    const entry = byStart('(done 20 Dec 13:00');
    assert.equal(entry.done, true);
    assert.equal(entry.kind, 'note');
    assert.equal(fixture.waiting.filter((w) => w.done).length, 1);
  });

  it('reads a stamp with only a date, and puts the year in', () => {
    const entry = byStart('10 Dec: Ms. Amara Nwosu');
    assert.equal(iso(entry.at), '2026-12-09T21:00:00.000Z');
    assert.equal(entry.kind, 'note');
    assert.match(entry.title, /^Ms\. Amara Nwosu messaged on LinkedIn \(12:00\)/);
  });

  it('keeps entries with no stamp, with no time', () => {
    const plainNote = byStart('Old leftover');
    assert.equal(plainNote.at, null);
    assert.equal(plainNote.kind, 'note');
    const approval = byStart('A LinkedIn search');
    assert.equal(approval.at, null);
    assert.equal(approval.kind, 'ask');
  });

  it('keeps the order of the file', () => {
    assert.deepEqual(
      waiting.map((w) => w.kind),
      ['brief', 'booked', 'changed', 'note', 'lead', 'call', 'ask', 'note', 'note', 'note', 'ask'],
    );
  });

  it('puts sub-bullets into the detail and the full text, and finds a brief id in them', () => {
    const state = parseState(
      '## Waiting on the founder\n- 20 Dec 10:00: BOOKED Dr. Test, Tue 22 Dec.\n  - Meet https://meet.google.com/aaa-bbbb-ccc\n  - Brief: interviews/briefs/2026-12-22-test-brief.pdf\n',
      NOW,
    );
    const entry = must(state.waiting[0]);
    assert.equal(entry.kind, 'booked');
    assert.match(entry.detail, /Meet https:\/\/meet\.google\.com\/aaa-bbbb-ccc Brief: interviews\/briefs/);
    assert.equal(entry.briefId, '2026-12-22-test-brief');
  });

  it('classifies "Briefs ready" and several words of asking', () => {
    const state = parseState(
      [
        '## Waiting on the founder',
        '- Briefs ready: two PDFs, interviews/briefs/2026-12-24-ek-brief.pdf',
        '- Please say yes to the new time.',
        '- Gmail is signed out.',
        '- Sara must reply to Dr. Test.',
        '- Nothing special here.',
      ].join('\n'),
      NOW,
    );
    assert.deepEqual(
      state.waiting.map((w) => w.kind),
      ['brief', 'ask', 'ask', 'ask', 'note'],
    );
    assert.equal(must(state.waiting[0]).briefId, '2026-12-24-ek-brief');
  });

  it('does not take a brief id from a path that is not a safe file name', () => {
    const state = parseState('## Waiting on the founder\n- Brief ready: interviews/briefs/../../secret.pdf\n', NOW);
    assert.equal(must(state.waiting[0]).briefId, null);
  });

  it('finds the section whatever the case and extra words in the heading', () => {
    const state = parseState('## WAITING ON THE FOUNDER (newest first)\n- A thing please check.\n', NOW);
    assert.equal(state.waiting.length, 1);
  });
});

describe('parseState: Run log', () => {
  const runs = fixture.runs;

  it('sorts newest first, even when the file is out of order', () => {
    assert.deepEqual(
      runs.map((r) => iso(r.at)),
      [
        '2026-12-20T15:45:00.000Z',
        '2026-12-20T14:30:00.000Z',
        '2026-12-19T17:00:00.000Z',
        '2026-12-01T21:00:00.000Z',
        '2026-12-01T12:00:00.000Z',
        '2026-12-01T07:00:00.000Z',
        '2026-11-30T06:00:00.000Z',
      ],
    );
  });

  it('reads the kind from the first bracket', () => {
    assert.deepEqual(
      runs.map((r) => r.kind),
      ['quick run', 'full run', 'reply watch', 'manual', 'manual', 'scheduled run', 'scheduled run'],
    );
  });

  it('reads "(manual, Sara approved)" as manual and two brackets as the first one', () => {
    const manual = must(runs.find((r) => /^Opened the portal check/.test(r.text)));
    assert.equal(manual.kind, 'manual');
    const full = must(runs.find((r) => /^BOOKED Prof\. Dana Whitfield/.test(r.text)));
    assert.equal(full.kind, 'full run');
  });

  it('reads a date with no time as the start of that day in Riyadh', () => {
    const run = must(runs.find((r) => r.text === 'Reorganised the prospect list.'));
    assert.equal(iso(run.at), '2026-12-01T21:00:00.000Z');
    assert.equal(run.kind, 'manual');
  });

  it('reads "10:00-10:30 Riyadh" as 10:00', () => {
    const run = must(runs.find((r) => /^Sent 5 emails/.test(r.text)));
    assert.equal(iso(run.at), '2026-12-01T07:00:00.000Z');
  });

  it('keeps sub-bullets as details', () => {
    const run = must(runs.find((r) => /^No new prospect replies/.test(r.text)));
    assert.deepEqual(run.details, [
      'Flag: Prof. Ek asked about the topic; Sara should answer.',
      'Blocked: linkedin.com then needed approval for the search page.',
    ]);
  });

  it('flags BOOKED as booked and a Sara request as needs-you', () => {
    assert.equal(must(runs.find((r) => /^BOOKED/.test(r.text))).flag, 'booked');
    assert.equal(must(runs.find((r) => /^No new prospect replies/.test(r.text))).flag, 'needs-you');
    assert.equal(must(runs.find((r) => /^Nothing new in any inbox/.test(r.text))).flag, 'none');
  });

  it('flags BOOKED even when a flag line is also there', () => {
    const state = parseState('## Run log\n- 2026-12-05 09:00 (run): BOOKED Dr. Test.\n  - Flag: please check\n', NOW);
    assert.equal(must(state.runs[0]).flag, 'booked');
  });

  it('flags "needs Sara", "waiting on Sara" and "Sara must" in the text', () => {
    const state = parseState(
      [
        '## Run log',
        '- 2026-12-05 09:00 (run): Reply needs Sara today.',
        '- 2026-12-05 10:00 (run): Booking is waiting on Sara.',
        '- 2026-12-05 11:00 (run): Sara must sign in.',
        '- 2026-12-05 12:00 (run): All quiet.',
      ].join('\n'),
      NOW,
    );
    assert.deepEqual(
      state.runs.map((r) => r.flag),
      ['none', 'needs-you', 'needs-you', 'needs-you'],
    );
  });

  it(
    'flags a "Blocked:" sub-bullet as needs-you',
    () => {
      const state = parseState('## Run log\n- 2026-12-20 18:45 (quick run): LinkedIn fine.\n  - Blocked: Gmail was signed out at 18:50.\n', NOW);
      assert.equal(must(state.runs[0]).flag, 'needs-you');
    },
  );

  it(
    'flags a "Flag:" sub-bullet as needs-you',
    () => {
      const state = parseState('## Run log\n- 2026-12-20 18:45 (quick run): All fine.\n  - Flag: the template changed.\n', NOW);
      assert.equal(must(state.runs[0]).flag, 'needs-you');
    },
  );

  it('keeps a free-text line as a note with no time, at the end', () => {
    const state = parseState(
      '## Run log\n- Some free line the autopilot wrote\n- 2026-12-05 09:00 (run): Dated line.\n',
      NOW,
    );
    assert.deepEqual(
      state.runs.map((r) => [r.kind, r.at === null ? null : 'dated']),
      [
        ['run', 'dated'],
        ['note', null],
      ],
    );
    assert.equal(must(state.runs[1]).text, 'Some free line the autopilot wrote');
  });

  it('uses the kind "run" when there is no bracket', () => {
    const state = parseState('## Run log\n- 2026-12-05 09:00: Did a thing.\n', NOW);
    assert.equal(must(state.runs[0]).kind, 'run');
  });

  it('reads an en dash in a time range', () => {
    const state = parseState('## Run log\n- 2026-12-05 09:00–09:20 Riyadh (full run): Did a thing.\n', NOW);
    assert.equal(iso(must(state.runs[0]).at), '2026-12-05T06:00:00.000Z');
  });

  it('puts the later line first when two lines have the same time', () => {
    const state = parseState(
      '## Run log\n- 2026-12-05 09:00 (run): First line.\n- 2026-12-05 09:00 (run): Second line.\n',
      NOW,
    );
    assert.deepEqual(
      state.runs.map((r) => r.text),
      ['Second line.', 'First line.'],
    );
  });

  it('takes out **bold** and collapses white space', () => {
    const state = parseState('## Run log\n- 2026-12-05 09:00 (run): Sent **12**   emails\n  and more.\n', NOW);
    assert.equal(must(state.runs[0]).text, 'Sent 12 emails and more.');
  });
});

describe('parseState: odd files', () => {
  const none = { doFirst: [], rules: [], waiting: [], runs: [] };

  it('gives empty lists for an empty file', () => {
    assert.deepEqual(parseState('', NOW), none);
    assert.deepEqual(parseState('\n\n', NOW), none);
  });

  it('gives empty lists for a file with only unknown sections', () => {
    const text = '# Title\n\nSome text.\n\n## Random notes\n- [ ] not a task\n- 20 Dec 10:00: BOOKED nobody\n\n## Other\n- x\n';
    assert.deepEqual(parseState(text, NOW), none);
  });

  it('ignores lines before the first heading', () => {
    const text = '- [ ] loose item\n- 20 Dec 10:00: BOOKED nobody\n\n## Do first\n- [ ] real item\n';
    const state = parseState(text, NOW);
    assert.equal(state.doFirst.length, 1);
    assert.equal(state.waiting.length, 0);
  });

  it('reads Windows line endings', () => {
    const text = stage02Text('autopilot-state.md').replace(/\n/g, '\r\n');
    const state = parseState(text, NOW);
    assert.equal(state.waiting.length, fixture.waiting.length);
    assert.equal(state.runs.length, fixture.runs.length);
    assert.equal(state.rules.length, fixture.rules.length);
    assert.equal(must(state.doFirst[1]).text, must(fixture.doFirst[1]).text);
  });

  it('does not throw on odd bullets', () => {
    const text = '## Waiting on the founder\n-\n- \n-no space\n  - orphan sub-bullet\n- ()\n- (done\n## Run log\n- :\n- 2026-99-99: x\n- 2026-12-05 25:99 (run): x\n';
    assert.doesNotThrow(() => parseState(text, NOW));
  });

  it('keeps a run line whose date does not exist, with no time', () => {
    const state = parseState('## Run log\n- 2026-02-31 10:00 (run): Impossible day.\n', NOW);
    assert.equal(must(state.runs[0]).at, null);
    assert.equal(must(state.runs[0]).text, 'Impossible day.');
  });
});
