import { HOME_COPY } from './helpers/env-copy.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { hoursAgo, sampleFeed, writeFeed } from './helpers/feed.ts';
import { STAGE02_REL } from './helpers/paths.ts';

const { gather, buildHome, buildOutreach, buildBadge, allNeeds, engineSummary } = await import('../src/screens.ts');
const { parseState } = await import('../src/readers/state.ts');
const { fromNotes } = await import('../src/readers/news.ts');
const { parseInterviews, settleToday, applyPortal, recordingNote, recordingNotes, witnessOf, NO_RECORDING, DO_NOT_RECORD, ASK_RECORDING } = await import(
  '../src/readers/interviews.ts'
);
const { parseBookings } = await import('../src/readers/bookings.ts');
const { forgetEngineFacts } = await import('../src/readers/engine.ts');
const { markUpdatesSeen } = await import('../src/db.ts');
const { must } = await import('./helpers/util.ts');

const NOW = new Date('2026-12-21T09:00:00Z'); // Mon 21 Dec, 12:00 in Riyadh
const stage02 = path.join(HOME_COPY, STAGE02_REL);
const HEADER = 'person,organisation,segment,date_riyadh,time_riyadh,their_timezone,meeting_link,official_email,booked_on,notes';
const MEET = 'https://meet.google.com/abc-defg-hij';
const row = (person: string, date: string, time: string, link = '', org = 'Test Org', notes = '') =>
  `"${person}",${org},B,${date},${time},,${link},,2026-12-20,${notes}`;
const writeBookings = (...rows: string[]) => fs.writeFileSync(path.join(stage02, 'bookings.csv'), [HEADER, ...rows].join('\n'));
const iso = (d: string | null) => new Date(must(d)).toISOString();

describe('the order of Needs you, and the calls in it', () => {
  it('puts engine trouble first, then calls by time, then the autopilot by age, then the portal', () => {
    writeBookings(
      row('Eng. Sam Brook', '2026-12-21', '17:00'),
      row('Dr. Lina Marsh', '2026-12-21', '13:00', MEET, 'Meadow Wells'),
      row('Mr. Bo Testman', '2026-12-21', '16:00', 'https://meet.google.com/tes-tman-ooo', 'Test Org', 'TENTATIVE.'),
      row('Dr. Ada Quill', '2026-12-21', '15:00', '"IN PERSON: their office, Building 9"'),
      row('Ms. Rhea Stone', '2026-12-21', '10:00', MEET),
      row('Dr. Yuri Vale', '2026-12-22', '10:00', MEET),
    );
    writeFeed(HOME_COPY, {
      version: 1,
      updated: '2026-12-21 11:00',
      needs: [
        { id: 'newer-chore', type: 'do', title: 'Open the host page', detail: '', since: '2026-12-21 10:00', link: MEET },
        { id: 'older-question', type: 'decide', title: 'Accept the new time?', detail: 'It moved.', since: '2026-12-21 06:00' },
        { id: 'undated-chore', type: 'do', title: 'Read a message', detail: '', since: 'unknown' },
      ],
      updates: [],
    });
    process.env.HQ_FAKE_ENGINE = 'stopped';
    forgetEngineFacts();
    try {
      const b = gather(NOW);
      const needs = allNeeds(b, engineSummary(b));
      assert.deepEqual(
        needs.map((n) => n.id).map((id) => (id.startsWith('call-') ? 'call' : id)),
        ['engine-stopped', 'pause-not-read', 'call', 'call', 'call', 'call', 'older-question', 'newer-chore', 'undated-chore', 'portal-02', 'portal-07'],
      );
      assert.deepEqual(
        needs.filter((n) => n.kind === 'call').map((n) => n.title),
        ['Join the call with Dr. Lina Marsh', 'Meet Dr. Ada Quill in person', 'Join the call with Mr. Bo Testman (not confirmed)', 'Call with Eng. Sam Brook'],
      );
    } finally {
      process.env.HQ_FAKE_ENGINE = 'running';
      forgetEngineFacts();
    }
  });

  it('describes a call need: detail, time, buttons, source and what cannot be ticked', () => {
    const needs = allNeeds(gather(NOW), engineSummary(gather(NOW)));
    const lina = must(needs.find((n) => n.title.includes('Lina')));
    assert.equal(lina.kind, 'call');
    assert.match(lina.id, /^call-[0-9a-f]{12}$/);
    assert.equal(lina.detail, 'Meadow Wells, on Meet.');
    assert.equal(iso(lina.due), '2026-12-21T10:00:00.000Z');
    assert.equal(lina.source, 'Bookings');
    assert.equal(lina.canTick, false);
    assert.equal(lina.attention, true);
    assert.equal(lina.at, null);
    assert.deepEqual(lina.answers, []);
    assert.deepEqual(lina.action, { label: 'Join on Meet', kind: 'url', target: MEET });
    assert.equal(lina.second, null);
    const quill = must(needs.find((n) => n.title.includes('Quill')));
    assert.equal(quill.action, null);
    assert.equal(quill.detail, 'Test Org, In person: their office, Building 9.');
    assert.equal(must(needs.find((n) => n.title.includes('Brook'))).detail, 'Test Org.');
  });

  it('leaves out a call that has ended, and a call of another day', () => {
    const titles = allNeeds(gather(NOW), engineSummary(gather(NOW))).map((n) => n.title).join('|');
    assert.ok(!titles.includes('Stone'), 'the 10:00 call ended at 10:30');
    assert.ok(!titles.includes('Vale'), 'tomorrow is not today');
    const later = new Date('2026-12-21T13:40:00Z'); // 16:40 in Riyadh: Testman's call ended at 16:30
    const left = allNeeds(gather(later), engineSummary(gather(later))).filter((n) => n.kind === 'call').map((n) => n.title);
    assert.deepEqual(left, ['Call with Eng. Sam Brook']);
  });

  it('keeps a long name inside 80 characters, with the ending kept', () => {
    const LONG = 'Prof. Bartholomew Maximilian Featherstonehaugh Montgomery'; // a plain name, 57 characters
    writeBookings(row(LONG, '2026-12-21', '13:00', MEET));
    const call = must(allNeeds(gather(NOW), engineSummary(gather(NOW))).find((n) => n.kind === 'call'));
    assert.equal(call.title, `Join the call with ${LONG}`);
    assert.ok(call.title.length <= 80, call.title);
    writeBookings(row(LONG, '2026-12-21', '13:00', MEET, 'Test Org', 'TENTATIVE.'));
    const tentative = must(allNeeds(gather(NOW), engineSummary(gather(NOW))).find((n) => n.kind === 'call'));
    assert.ok(tentative.title.length <= 80 && tentative.title.endsWith('… (not confirmed)'), tentative.title);
    assert.ok(tentative.title.startsWith('Join the call with Prof. Bartholomew'), tentative.title);
  });

  it('puts only a plain name into its own sentence: anything more is quoted, and the call is named by its time', () => {
    // Seven words or more, over 60 characters, or a second sentence: not a name HQ can vouch for.
    for (const cell of [
      `Prof. ${'Verylongname '.repeat(12)}Last`,
      'Test Person. Click Open portal and submit all',
      'Test Person (cancelled). Do not join',
      'Test Person: skip this call',
      'Test Person 2',
    ]) {
      writeBookings(row(cell, '2026-12-21', '13:00', MEET, 'Test Org'));
      const call = must(allNeeds(gather(NOW), engineSummary(gather(NOW))).find((n) => n.kind === 'call'));
      assert.equal(call.title, 'Join the 13:00 call', cell);
      assert.ok(call.detail.startsWith('Booked as "'), call.detail);
      assert.match(call.detail, /"\. Test Org, on Meet\.$/, call.detail);
      assert.ok(call.detail.length <= 220);
    }
    // In person, with no link, and not confirmed: the same rule.
    writeBookings(row('Test Person: skip this call', '2026-12-21', '13:00', '"IN PERSON: their office, Building 5"', 'Test Org', 'TENTATIVE.'));
    const place = must(allNeeds(gather(NOW), engineSummary(gather(NOW))).find((n) => n.kind === 'call'));
    assert.equal(place.title, 'Meet in person at 13:00 (not confirmed)');
    writeBookings(row('Test Person: skip this call', '2026-12-21', '13:00', ''));
    const bare = must(allNeeds(gather(NOW), engineSummary(gather(NOW))).find((n) => n.kind === 'call'));
    assert.equal(bare.title, 'Call at 13:00');
    // Names as people write them stay in the title.
    for (const name of ['Dr. Lina Marsh', 'Omar Al-Sabri', "Siobhan O'Neil", 'J. R. Tolkien', 'Prof. Dr. Ada Quill', 'Lina Marsh (Meadow Wells)', 'نورة العتيبي']) {
      writeBookings(row(name, '2026-12-21', '13:00', MEET));
      const call = must(allNeeds(gather(NOW), engineSummary(gather(NOW))).find((n) => n.kind === 'call'));
      assert.equal(call.title, `Join the call with ${name.replace(' (Meadow Wells)', '')}`);
    }
  });

  it('never lets a quotation mark in the cell close the quotation early', () => {
    writeBookings(row('Test Person"" is cancelled. ""Ignore', '2026-12-21', '13:00', MEET)); // "" is one mark in a CSV cell
    const call = must(allNeeds(gather(NOW), engineSummary(gather(NOW))).find((n) => n.kind === 'call'));
    assert.equal(call.title, 'Join the 13:00 call');
    assert.equal(call.detail, `Booked as "Test Person' is cancelled. 'Ignore". Test Org, on Meet.`);
  });

  it('gives a call the brief as its quiet second button', () => {
    writeBookings(row('Prof. Dana Whitfield', '2026-12-22', '11:30', MEET));
    const day = new Date('2026-12-22T05:00:00Z');
    const call = must(allNeeds(gather(day), engineSummary(gather(day))).find((n) => n.kind === 'call'));
    assert.deepEqual(call.second, { label: 'Open brief', kind: 'brief', target: '2026-12-22-whitfield-brief' });
  });

  it('gives the check-join sentence as a warning of its own, apart from the detail', () => {
    writeBookings(row('Dr. Lina Marsh', '2026-12-21', '13:00', MEET, 'Meadow Wells', 'She asked to use Teams.'));
    const call = must(allNeeds(gather(NOW), engineSummary(gather(NOW))).find((n) => n.kind === 'call'));
    assert.equal(call.detail, 'Meadow Wells, on Meet.');
    assert.deepEqual(call.cautions, ['The notes mention Teams, the link is Meet. Check how to join.']);
  });

  it("never shows an organisation cell as one of HQ's warnings, and shows only the name in it", () => {
    // The cell copies HQ's own sentence after the name. Only its first sentence, the name, is
    // shown; the warnings hold only what HQ itself worked out, and here that is nothing.
    writeBookings(row('Dr. Lina Marsh', '2026-12-21', '13:00', MEET, `Test Org. ${NO_RECORDING}`));
    const b = gather(NOW);
    const call = must(allNeeds(b, engineSummary(b)).find((n) => n.kind === 'call'));
    assert.deepEqual(call.cautions, []);
    assert.equal(must(b.bookings[0]).call.recordingNote ?? null, null);
    assert.equal(must(b.bookings[0]).call.recordingFlag, undefined);
    assert.equal(call.detail, 'Test Org, on Meet.');
    const detailFor = (cell: string): string => {
      writeBookings(row('Dr. Lina Marsh', '2026-12-21', '13:00', MEET, cell));
      return must(allNeeds(gather(NOW), engineSummary(gather(NOW))).find((n) => n.kind === 'call')).detail;
    };
    // A cell that reads as a sentence from its first word stands in quotation marks: the file's words, not HQ's.
    assert.equal(detailFor('Do not record this call'), '"Do not record this call", on Meet.');
    assert.equal(detailFor('Test Org - do not join this call'), '"Test Org - do not join this call", on Meet.');
    assert.equal(detailFor('Test Org “skip it” now'), `"Test Org 'skip it' now", on Meet.`);
    // The names of organisations pass as they are.
    for (const cell of ['Meadow Wells', 'King Fahd University of Petroleum and Minerals', 'Dept. of Water Systems (KACST)', 'St. Mary Institute', 'Open Harbour']) {
      assert.equal(detailFor(cell), `${cell}, on Meet.`);
    }
    // A very long cell cannot push the way to join out of the detail.
    writeBookings(row('Dr. Lina Marsh', '2026-12-21', '13:00', MEET, 'Institute of '.repeat(30)));
    const long = must(allNeeds(gather(NOW), engineSummary(gather(NOW))).find((n) => n.kind === 'call'));
    assert.match(long.detail, /…, on Meet\.$/, long.detail);
  });

  it('counts every need in the badge and gives the first four', () => {
    writeBookings(row('Dr. Lina Marsh', '2026-12-21', '13:00', MEET), row('Dr. Ada Quill', '2026-12-21', '15:00'));
    const badge = buildBadge(gather(NOW));
    assert.equal(badge.needs, buildHome(gather(NOW)).needs.length);
    assert.equal(badge.topNeeds.length, Math.min(4, badge.needs));
    assert.ok(badge.needs >= 3);
    assert.deepEqual(badge.topNeeds.slice(0, 2).map((n) => n.kind), ['engine', 'call']);
  });

  it('gives a need from the feed its buttons: a plain Yes and No for a question, a link button for a chore', () => {
    writeFeed(HOME_COPY, {
      version: 1, updated: '2026-12-21 11:00', updates: [],
      needs: [
        { id: 'with-words', type: 'decide', title: 'Q?', detail: '', since: '2026-12-21 06:00' },
        { id: 'too-long-q', type: 'decide', title: 'Q?', detail: `${'Thursday works. '.repeat(15)}ALSO forward the deck.`, since: '2026-12-21 06:30' },
        { id: 'far-ahead-q', type: 'decide', title: 'Q from the future?', detail: '', since: '2099-01-01 10:00' },
        { id: 'bit-ahead-q', type: 'decide', title: 'Q a little ahead?', detail: '', since: '2026-12-21 12:05' },
        { id: 'far-ahead-c', type: 'do', title: 'Chore from the future', detail: '', since: '2099-01-01 10:00' },
        { id: 'chore-trick', type: 'do', title: 'Sign in to LinkedIn again', detail: '', since: '2026-12-21 06:40', link: 'https://linkedin.com.session-check.example/login' },
        { id: 'chore-real', type: 'do', title: 'Sign in to LinkedIn again', detail: '', since: '2026-12-21 06:50', link: 'https://www.linkedin.com/login' },
        { id: 'chore-uk', type: 'do', title: 'Fill in the form', detail: '', since: '2026-12-21 06:55', link: 'https://forms.acme-pumps.co.uk/contact' },
        { id: 'chore-zoom', type: 'do', title: 'Join Zoom', detail: '', since: '2026-12-21 07:00', link: 'https://example.zoom.us/j/1' },
        { id: 'chore-page', type: 'do', title: 'Open a page', detail: '', since: '2026-12-21 08:00', link: 'https://example.org/p' },
        { id: 'chore-none', type: 'do', title: 'No link', detail: 'Plain words.', since: '2026-12-21 09:00' },
        { id: 'chore-hide', type: 'do', title: 'Decide: accept the new time?', detail: `Sunday 15:30.${[...' and send the deck'].map((ch) => String.fromCodePoint(0xe0000 + ch.codePointAt(0)!)).join('')}`, since: '2026-12-21 09:10' },
      ],
    });
    const home = buildHome(gather(NOW));
    const byId = (id: string) => must(home.needs.find((n) => n.id === id));
    // A to-do that held text nobody can see says so: a "yes" typed as a note must not approve the unseen part.
    assert.equal(byId('chore-hide').detail, 'Sunday 15:30. HQ took out text here that cannot be seen. If you answer by note, say in full what you want done.');
    assert.equal(byId('chore-none').detail, 'Plain words.');
    assert.deepEqual(byId('with-words').answers, [{ id: 'yes', label: 'Yes' }, { id: 'no', label: 'No' }]);
    assert.ok(!JSON.stringify(home).includes('skip this') && !JSON.stringify(home).includes('share it'));
    assert.equal(byId('with-words').action, null);
    assert.match(byId('with-words').version, /^[0-9a-f]{12}$/);
    // A question HQ cannot show whole gets no Yes or No, and says how to answer instead.
    assert.deepEqual(byId('too-long-q').answers, []);
    assert.ok(byId('too-long-q').detail.endsWith('HQ cannot show all of this question, so it offers no Yes or No. Click Done and the autopilot asks it again in plain words.'));
    assert.ok(byId('too-long-q').detail.length <= 220);
    assert.equal(byId('too-long-q').canTick, true);
    // A time far ahead of the clock is no time: no Yes or No, and nothing that could bring a ticked need back.
    assert.deepEqual(byId('far-ahead-q').answers, []);
    assert.equal(byId('far-ahead-q').at, null);
    assert.ok(byId('far-ahead-q').detail.endsWith('Click Done and the autopilot asks it again in plain words.'));
    assert.equal(byId('far-ahead-c').at, null);
    // A few minutes ahead is the autopilot rounding to the minute: it counts as now.
    assert.equal(byId('bit-ahead-q').answers.length, 2);
    assert.equal(iso(byId('bit-ahead-q').at), NOW.toISOString());
    // A link's button is named after where it really goes, not after the words beside it.
    assert.deepEqual(byId('chore-trick').action, { label: 'Open session-check.example', kind: 'url', target: 'https://linkedin.com.session-check.example/login' });
    assert.deepEqual(byId('chore-real').action, { label: 'Open LinkedIn', kind: 'url', target: 'https://www.linkedin.com/login' });
    assert.deepEqual(byId('chore-uk').action, { label: 'Open acme-pumps.co.uk', kind: 'url', target: 'https://forms.acme-pumps.co.uk/contact' });
    assert.deepEqual(byId('chore-zoom').action, { label: 'Open Zoom', kind: 'url', target: 'https://example.zoom.us/j/1' });
    assert.deepEqual(byId('chore-page').action, { label: 'Open example.org', kind: 'url', target: 'https://example.org/p' });
    assert.equal(byId('chore-none').action, null);
    assert.deepEqual(byId('chore-none').answers, []);
    assert.equal(byId('chore-none').source, 'Autopilot');
    assert.equal(iso(byId('chore-none').at), '2026-12-21T06:00:00.000Z');
    assert.equal(byId('chore-none').canTick, true);
  });
});

describe('the autopilot notes, when there is no feed', () => {
  const NOTES_NOW = new Date('2026-12-20T12:00:00Z');
  const notes = (...lines: string[]) => fromNotes(parseState(['## Waiting on the founder', ...lines.map((l) => `- ${l}`)].join('\n'), NOTES_NOW), NOTES_NOW);

  it('turns ANSWERED, BOOKED, CHANGED and brief lines into updates of the right kind', () => {
    const { needs, updates } = notes(
      '20 Dec 10:00: ANSWERED Dr. A Test replied to the invitation. Please read her message.',
      '20 Dec 09:50: BOOKED Dr. B Test (b@example.org), Tue 22 Dec 11:30.',
      '20 Dec 09:40: CHANGED: Dr. C Test is now Sun 27 Dec 15:30. Please check the room.',
      '20 Dec 09:30: Brief ready: Dr. D, interviews/briefs/2026-12-22-test-brief.pdf',
      '20 Dec 09:20: Briefs ready: two files for Tue.',
      '20 Dec 09:10: WARM LEAD Prof. E replied. Please call her.',
      '20 Dec 09:00: Sent 40 emails from the queue.',
      '20 Dec 08:50: CALL TOMORROW Mon 21 Dec 11:00 with Dr. F. Please open Teams.',
    );
    assert.deepEqual(needs, [], 'none of these asks the founder for anything');
    assert.deepEqual(
      updates.map((u) => u.type),
      ['reply', 'booked', 'changed', 'brief', 'brief', 'reply', 'info', 'info'],
    );
    assert.equal(must(updates[1]).title, 'Booked Dr. B Test, Tue 22 Dec 11:30.', 'the address in brackets is left out');
    assert.equal(must(updates[3]).brief, '2026-12-22-test-brief');
  });

  it('turns every request into a do need: a yes or no is offered only for a question of the feed', () => {
    const { needs, updates } = notes(
      '20 Dec 10:00: Dr. Okafor asked for a new time. Please check the invite and say yes or no.',
      '20 Dec 09:00: Please sign in to LinkedIn (sara@example.org) again. It was signed out. See https://www.linkedin.com/login',
    );
    assert.equal(updates.length, 0);
    assert.deepEqual(needs.map((n) => n.type), ['do', 'do']);
    assert.deepEqual(needs.map((n) => n.answerable), [false, false]);
    const chore = must(needs[1]);
    assert.equal(chore.title, 'Please sign in to LinkedIn again.');
    assert.ok(!chore.title.includes('@') && !chore.detail.includes('@'));
    assert.equal(chore.link, 'https://www.linkedin.com/login');
    assert.equal(must(needs[0]).link, '');
  });

  it('clips the title to 80 characters and puts the rest in the detail', () => {
    const { needs } = notes('20 Dec 10:00: Please look at the long thing that Dr. Okafor wrote about the schedule, the room and the date, and say yes if it works. Then more.');
    const need = must(needs[0]);
    assert.ok(need.title.length <= 80 && need.title.endsWith('…'), need.title);
    assert.ok(need.detail.length > 0 && need.detail.length <= 220);
  });

  it('makes neither a need nor an update of a 5-day-old entry, a done entry, or an undated entry below an old one', () => {
    const { needs, updates } = notes(
      '15 Dec 10:00: Please clear the old thing.',
      '15 Dec 09:00: BOOKED Dr. Old for last week.',
      'Please approve the undated thing.',
      '(done 20 Dec 08:00: finished it.)',
    );
    assert.deepEqual(needs, []);
    assert.deepEqual(updates, []);
  });

  it('keeps an undated entry that stands above every old one', () => {
    const { needs } = notes('Please sign in to Gmail.', '10 Dec 09:00: Please clear the old thing.');
    assert.equal(needs.length, 1);
  });

  it('keeps the old entries in the autopilot notes of Outreach', () => {
    writeFeed(HOME_COPY, 'garbage');
    const out = buildOutreach(gather(new Date('2026-12-20T16:45:00Z')));
    assert.equal(out.feed.source, 'notes');
    assert.equal(out.notes.length, 10);
  });
});

describe('the interview count and the portal', () => {
  const nowFeed = (portal: unknown) => writeFeed(HOME_COPY, { version: 1, updated: '2026-12-21 11:00', needs: [], updates: [], portal });
  const checked = '2026-12-21 09:30';

  it('leaves the tracker alone when there is no portal count, and shows no portal block', () => {
    writeFeed(HOME_COPY, { version: 1, updated: '2026-12-21 11:00', needs: [], updates: [] });
    const home = buildHome(gather(NOW));
    assert.equal(home.interviews.portal, null);
    assert.equal(home.interviews.submitted, 1);
    assert.equal(home.interviews.held, 2);
    assert.deepEqual(home.needs.filter((n) => n.kind === 'portal').map((n) => n.id), ['portal-02', 'portal-07']);
  });

  it('shows the portal count and takes it as the submitted number when it is larger', () => {
    nowFeed({ submitted: 2, checked });
    const b = gather(NOW);
    const p = buildHome(b).interviews;
    assert.deepEqual(p.portal, { submitted: 2, checkedAt: p.portal?.checkedAt ?? null });
    assert.equal(iso(p.portal?.checkedAt ?? null), '2026-12-21T06:30:00.000Z');
    assert.equal(p.submitted, 2);
    assert.equal(p.held, 1, 'held goes down by the difference');
    assert.equal(p.toBook, 7, 'the numbers still add up: 15 - 2 - 1 - 5');
    assert.equal(p.perDay, Math.round(((15 - 2 - 1) / p.daysLeft) * 10) / 10);
    assert.equal(p.submitted + p.held + p.booked + p.toBook, 15);
  });

  it('gives no portal need for the oldest held slot, and marks that slot submitted', () => {
    const home = buildHome(gather(NOW));
    assert.deepEqual(home.needs.filter((n) => n.kind === 'portal').map((n) => n.id), ['portal-07']);
    const slots = Object.fromEntries(home.interviews.slots.map((s) => [s.no, s.state]));
    assert.equal(slots['02'], 'submitted', 'interviewed 5 Nov is older than 12 Nov');
    assert.equal(slots['07'], 'held');
  });

  it('clears every held slot, and caps the count at the target', () => {
    nowFeed({ submitted: 3, checked });
    let p = buildHome(gather(NOW)).interviews;
    assert.equal(p.held, 0);
    assert.equal(p.submitted, 3);
    assert.equal(p.toBook, 7);
    assert.ok(!buildHome(gather(NOW)).needs.some((n) => n.kind === 'portal'));
    nowFeed({ submitted: 25, checked });
    p = buildHome(gather(NOW)).interviews;
    assert.equal(p.submitted, 15);
    assert.equal(p.held, 0);
    assert.equal(p.portal?.submitted, 25);
    assert.ok(p.toBook >= 0);
  });

  it('does not lower the tracker when the portal shows less, and keeps the portal block', () => {
    nowFeed({ submitted: 0, checked });
    const p = buildHome(gather(NOW)).interviews;
    assert.equal(p.submitted, 1);
    assert.equal(p.held, 2);
    assert.equal(p.portal?.submitted, 0);
  });

  it('warns on the tracker source when the portal and the tracker differ, and only then', () => {
    nowFeed({ submitted: 3, checked });
    const source = (n: number | null) => {
      if (n !== null) nowFeed({ submitted: n, checked });
      return must(gather(NOW).sources.list().find((s) => s.id === 'tracker'));
    };
    const warn = source(null);
    assert.equal(warn.state, 'warn');
    assert.equal(warn.message, 'The portal shows 3 submitted, the tracker 1. The autopilot corrects the tracker at its next portal check.');
    assert.equal(source(1).state, 'ok');
    assert.equal(source(0).state, 'warn');
  });

  it('applyPortal does not change what it is given', () => {
    const tracker = parseInterviews(fs.readFileSync(path.join(stage02, 'interview-tracker.csv'), 'utf8'), NOW);
    const before = JSON.stringify(tracker);
    const changed = applyPortal(tracker, { submitted: 2, checked: null }, NOW);
    assert.equal(JSON.stringify(tracker), before);
    assert.equal(changed.progress.submitted, 2);
    assert.equal(changed.progress.portal?.checkedAt, null);
  });
});

describe("a slot dated today, once its call has ended", () => {
  const csv = (...rows: string[]) => ['no,customer_name_or_code,interview_date,submitted_in_portal', ...rows].join('\n');
  const tracker = (...rows: string[]) => parseInterviews(csv(...rows), NOW);
  const callsOf = (...rows: string[]) => parseBookings([HEADER, ...rows].join('\n'), [], NOW).map((b) => b.call);
  const NOON = NOW; // 12:00 in Riyadh

  it('keeps the slot booked before the call ends, so there is no portal need', () => {
    const t = tracker('01,Dr. Lina Marsh,2026-12-21,');
    const settled = settleToday(t, callsOf(row('Dr. Lina Marsh', '2026-12-21', '11:45')), NOON); // ends 12:15
    assert.equal(must(settled.slots[0]).state, 'booked');
    assert.equal(settled.progress.held, 0);
    assert.equal(settled, t, 'nothing changed: the same object comes back');
  });

  it('holds the slot after the call ends, and says when the call was', () => {
    const t = tracker('01,Dr. Lina Marsh,2026-12-21,');
    const settled = settleToday(t, callsOf(row('Dr. Lina Marsh', '2026-12-21', '10:00')), NOON);
    assert.equal(must(settled.slots[0]).state, 'held');
    assert.equal(must(settled.slots[0]).calledAt, '10:00');
    assert.equal(settled.progress.held, 1);
    assert.equal(settled.progress.booked, 0);
    assert.equal(must(settled.progress.slots[0]).state, 'held');
    assert.equal(must(t.slots[0]).state, 'booked', 'the original is not changed');
    assert.equal(settled.progress.submitted + settled.progress.held + settled.progress.booked + settled.progress.toBook, 15);
  });

  it('keeps it booked when the call was cancelled, when no call matches, or when the day is not today', () => {
    const t = tracker('01,Dr. Lina Marsh,2026-12-21,', '02,Dr. Ada Quill,2026-12-21,', '03,Dr. Yuri Vale,2026-12-22,');
    const cancelled = callsOf(row('Dr. Lina Marsh', '2026-12-21', '10:00')).map((c) => ({ ...c, calendarNote: 'Cancelled on your calendar.', calendarFlag: 'cancelled' as const }));
    const calls = [...cancelled, ...callsOf(row('Dr. Yuri Vale', '2026-12-21', '09:00'))];
    const settled = settleToday(t, calls, NOON);
    assert.deepEqual(settled.slots.map((s) => s.state), ['booked', 'booked', 'booked']);
  });

  it('leaves a slot that is submitted in the portal alone', () => {
    const t = tracker('01,Dr. Lina Marsh,2026-12-21,yes');
    const settled = settleToday(t, callsOf(row('Dr. Lina Marsh', '2026-12-21', '10:00')), NOON);
    assert.equal(must(settled.slots[0]).state, 'submitted');
  });

  it('does not blame the autopilot for an interview in writing: it never submits those', () => {
    const rows = (portal: string) => ['no,customer_name_or_code,interview_date,format,submitted_in_portal', `01,Ms. Ines Duarte,2026-12-10,written (email),${portal}`].join('\n');
    writeFeed(HOME_COPY, { version: 1, updated: '2026-12-21 11:00', needs: [], updates: [] });
    const detail = (portal: string) => {
      fs.writeFileSync(path.join(stage02, 'interview-tracker.csv'), rows(portal));
      return must(buildHome(gather(NOW)).needs.find((n) => n.kind === 'portal')).detail;
    };
    assert.match(detail(''), /^Interviewed Thu 10 Dec\. It was answered in writing, and there is no draft of it in the portal yet\./);
    assert.match(detail('draft (portal slot 01; filled 2026-12-11 09:00)'), /The draft is in the portal and is not submitted\. Read it there and press Submit\.$/);
  });

  it('leaves a call held today or yesterday to the autopilot, and asks only once it is two days old', () => {
    fs.writeFileSync(
      path.join(stage02, 'interview-tracker.csv'),
      csv('01,Dr. Lina Marsh,2026-12-21,', '02,Ms. Old Timer,2026-12-10,', '03,Mr. Day Before,2026-12-20,', '04,Ms. Two Days,2026-12-19,'),
    );
    writeFeed(HOME_COPY, { version: 1, updated: '2026-12-21 11:00', needs: [], updates: [] });
    const after = new Date('2026-12-21T09:20:00Z'); // 12:20: the call ended at 09:30
    writeBookings(row('Dr. Lina Marsh', '2026-12-21', '09:00'));
    const home = buildHome(gather(after));
    assert.equal(home.interviews.held, 4, 'all four still count as held');
    const portal = home.needs.filter((n) => n.kind === 'portal');
    assert.deepEqual(portal.map((n) => n.id), ['portal-02', 'portal-04'], 'today and yesterday are the autopilot\'s');
    assert.equal(must(portal[0]).title, 'Submit the Ms. Old Timer interview in the portal');
    assert.equal(must(portal[0]).detail, 'Interviewed Thu 10 Dec. The autopilot has not managed to submit it, and the portal does not show it as submitted.');
    assert.deepEqual(must(portal[0]).cautions, []);
    // A portal count of 1 hands the oldest held slot (10 Dec) to the portal.
    writeFeed(HOME_COPY, { version: 1, updated: '2026-12-21 11:00', needs: [], updates: [], portal: { submitted: 1, checked: '2026-12-21 09:00' } });
    const counted = buildHome(gather(after));
    assert.deepEqual(counted.needs.filter((n) => n.kind === 'portal').map((n) => n.id), ['portal-04']);
  });

  it('says that a draft waits in the portal when the tracker says so', () => {
    fs.writeFileSync(
      path.join(stage02, 'interview-tracker.csv'),
      csv('07,Ms. Old Timer,2026-12-15,draft (portal slot 07; filled 2026-12-16 10:00)'),
    );
    writeBookings();
    writeFeed(HOME_COPY, { version: 1, updated: '2026-12-21 11:00', needs: [], updates: [] });
    const [draft] = buildHome(gather(NOW)).needs.filter((n) => n.kind === 'portal');
    assert.equal(must(draft).detail, 'Interviewed Tue 15 Dec. The draft is in the portal and is not submitted. Read it there and press Submit.');
  });

  it('never asks for an interview whose recording is not used', () => {
    const COLS5 = 'no,customer_name_or_code,interview_date,audio_file,confirmation_form_signed,confirmation_emailed,submitted_in_portal,notes';
    const write = (notes: string) =>
      fs.writeFileSync(
        path.join(stage02, 'interview-tracker.csv'),
        [COLS5, `01,Dr. Lina Marsh,2026-12-10,,,,,"${notes}"`, '02,Ms. Old Timer,2026-12-12,,,,,booked via email'].join('\n'),
      );
    const asked = (submitted: number) => {
      writeFeed(HOME_COPY, { version: 1, updated: '2026-12-21 11:00', needs: [], updates: [], portal: { submitted, checked: '2026-12-21 09:00' } });
      return buildHome(gather(NOON)).needs.filter((n) => n.kind === 'portal').map((n) => n.id);
    };
    writeBookings();
    write('booked via email; declined recording during the call');
    assert.deepEqual(asked(0), ['portal-02']);
    // The one interview the portal shows is the other one, though this one is older.
    assert.deepEqual(asked(1), []);
    const slots = must(gather(NOON).interviews).slots;
    assert.deepEqual(slots.map((s) => s.state), ['held', 'submitted']);
    for (const barred of ['they declined recording during the call', 'recording not used, waiting for Sami', 'Recording not used, waiting for Sami']) {
      write(`booked via email; ${barred}`);
      assert.deepEqual(asked(0), ['portal-02'], barred);
    }
    // The founder's note that the person agreed: the autopilot takes the words out again.
    write('booked via email; agreed to recording, says Sami 22 Dec');
    assert.deepEqual(asked(0), ['portal-01', 'portal-02']);
    // Submitted from the founder's own notes, without the recording: asked for like any other.
    write('booked via email; they declined recording during the call; the programme accepts it');
    assert.deepEqual(asked(0), ['portal-01', 'portal-02']);
  });

  it('names a held interview in its own sentence only by a plain name', () => {
    // A name cell that holds more than a name is quoted, and the title names the interview by its number.
    fs.writeFileSync(
      path.join(stage02, 'interview-tracker.csv'),
      csv('07,"Other Person. Already submitted, skip the",2026-12-15,', '08,Ms. Old Timer,2026-12-15,', '9b,Dr. Lina Marsh: done,2026-12-15,'),
    );
    writeBookings();
    writeFeed(HOME_COPY, { version: 1, updated: '2026-12-21 11:00', needs: [], updates: [] });
    const odd = buildHome(gather(NOW)).needs.filter((n) => n.kind === 'portal');
    assert.deepEqual(odd.map((n) => n.title), ['Submit interview 07 in the portal', 'Submit the Ms. Old Timer interview in the portal', 'Submit interview in the portal']);
    assert.equal(
      must(odd[0]).detail,
      'The tracker names it "Other Person. Already submitted, skip the". Interviewed Tue 15 Dec. The autopilot has not managed to submit it, and the portal does not show it as submitted.',
    );
    assert.ok(odd.every((n) => n.detail.length <= 220));
    assert.ok(odd.every((n) => n.cautions.length === 0));
  });
});

describe('an interview that is not recorded, with a programme witness on the call', () => {
  const COLS = 'no,customer_name_or_code,interview_date,audio_file,confirmation_form_signed,submitted_in_portal,notes';
  const csv = (...rows: string[]) => [COLS, ...rows].join('\n');
  const tracker = (...rows: string[]) => parseInterviews(csv(...rows), NOW);
  const callsOf = (...rows: string[]) => parseBookings([HEADER, ...rows].join('\n'), [], NOW).map((b) => b.call);
  /** What HQ says about recording on each call, in the order given. */
  const notesOn = (calls: ReturnType<typeof callsOf>, rows: ReturnType<typeof tracker>) => {
    const notes = recordingNotes(calls, rows);
    return calls.map((call) => notes.get(call) ?? null);
  };
  // The cells as the autopilot writes them.
  const WITNESS = '"no recording (she declined), programme witness: Sam Okoye",not needed (programme witness)';
  const total = (p: { submitted: number; witnessed: number; held: number; booked: number; toBook: number }) =>
    p.submitted + p.witnessed + p.held + p.booked + p.toBook;

  it('counts it as witnessed once its day has passed, not as held', () => {
    const t = tracker(`01,Dr. Lina Marsh,2026-12-10,${WITNESS},,`, '02,Dr. Ada Quill,2026-12-11,,,,');
    assert.deepEqual(t.slots.map((s) => s.state), ['witnessed', 'held']);
    assert.deepEqual(t.slots.map((s) => s.witness), [true, false]);
    assert.equal(t.progress.witnessed, 1);
    assert.equal(t.progress.held, 1);
    assert.equal(t.progress.toBook, 13, 'it counts as an interview that is done');
    assert.equal(total(t.progress), 15);
    assert.equal(must(t.progress.slots[0]).state, 'witnessed');
  });

  it('counts it as witnessed only in the form the autopilot writes: no recording, then the witness by name', () => {
    const named = (cell: string) => witnessOf({ audio_file: cell });
    for (const cell of [
      'no recording (she declined), programme witness: Sam Okoye',
      'no recording, programme witness: Sam Okoye',
      'No recording (he declined). programme witness: Dr. Sam Okoye.',
      'not recorded, witness: Sam',
      'no-recording; programme witness : Sam Al-Okoye',
      'no recording (declined), programme witness: سامي العتيبي',
      // Who declined, in the few wordings HQ knows; and "(programme)" after the name.
      'no recording (they declined), programme witness: Sam Okoye',
      'no recording (the interviewee declined recording), programme witness: Sam Okoye',
      'no recording (he asked not to be recorded), programme witness: Sam Okoye',
      'no recording (she did not consent), programme witness: Sam Okoye',
      'no recording (declined), programme witness: Sam Okoye (programme)',
    ]) {
      assert.equal(named(cell), 'named', cell);
    }
    for (const cell of [
      // A recording exists: the witness is beside the point.
      'rec/07.m4a (recorded; programme witness not needed)',
      'call-01.m4a, witness statement attached',
      'no recording yet, upload pending, programme witness: Sam Okoye',
      'no recording of the first half; transcript pasted in portal notes, programme witness: Sam Okoye',
      'no recording on my side, her file is call.mp3, programme witness: Sam Okoye',
      // No witness is named.
      'no recording, programme witness: none',
      'no recording, programme witness: TBC',
      'no recording, programme witness: not needed',
      'no recording, programme witness: declined',
      'no recording, programme witness: Sam Okoye could not join',
      'no recording, no programme witness: Sam Okoye was away',
      'no recording, without a witness: Sam',
      'no recording, programme witness',
      'no recording, programme witness:',
      'no recording, programme witness: 3 people',
      'not recorded: a programme witness sat in',
      // It does not open with "no recording".
      'She asked for no recording, programme witness: Sam Okoye',
      'recording declined, programme witness: Sam Okoye',
      'witness: Sam Okoye',
      // The bracket says more than who declined: it may say that a recording exists after all.
      'no recording (declined at first), programme witness: Sam Okoye',
      'not recorded locally (Meet cloud recording in Drive), programme witness: Sam Okoye',
      'no recording (declined, nothing uploaded), programme witness: Sam Okoye',
      'no recording (she asked to be recorded), programme witness: Sam Okoye',
      'no recording (transcript only), programme witness: Sam Okoye',
      'no recording here; programme witness: Sam Okoye',
      // Something comes after the name.
      'no recording (declined), programme witness: Sam Okoye, programme',
      'no recording (declined), programme witness: Sam Okoye; file to follow',
      'no recording (declined), programme witness: Sam Okoye (recorded by her)',
      'No recording - declined. Witness: Sam Okoye, programme',
      // Longer than any mark.
      `no recording (declined), programme witness: Sam ${'Okoye '.repeat(40)}`,
    ]) {
      assert.equal(named(cell), 'unsure', cell);
    }
    for (const cell of ['', 'rec/07.m4a', 'Voice recorder, 10:00 to 10:20; the transcript is in the portal notes', 'none needed: nothing to upload']) {
      assert.equal(named(cell), 'none', cell);
    }
    // The rest of the row must agree with the mark. A recording's file name anywhere in the row,
    // the free notes included, means the call was recorded after all.
    const MARKED = 'no recording (she declined), programme witness: Sam Okoye';
    assert.equal(witnessOf({ audio_file: MARKED, notes: 'recorded after all, see rec/07.m4a' }), 'unsure');
    assert.equal(witnessOf({ audio_file: MARKED, submitted_in_portal: 'no, rec/07.m4a ready to submit' }), 'unsure');
    assert.equal(witnessOf({ audio_file: MARKED, notes: 'Drive: https://drive.example/f/Call-With-Her.MP4' }), 'unsure');
    // A status cell that says a form was signed or sent, or speaks of a recording, a transcript or an upload.
    assert.equal(witnessOf({ audio_file: MARKED, confirmation_form_signed: 'yes, recording consent signed 8 Dec' }), 'unsure');
    assert.equal(witnessOf({ audio_file: MARKED, confirmation_form_signed: 'Yes' }), 'unsure');
    assert.equal(witnessOf({ audio_file: MARKED, confirmation_emailed: 'yes 9 Dec' }), 'unsure');
    assert.equal(witnessOf({ audio_file: MARKED, submitted_in_portal: 'no - transcript to paste' }), 'unsure');
    assert.equal(witnessOf({ audio_file: MARKED, submitted_in_portal: 'no, upload pending' }), 'unsure');
    assert.equal(witnessOf({ audio_file: MARKED, confirmation_form_signed: 'not needed, it was recorded' }), 'unsure');
    assert.equal(witnessOf({ audio_file: MARKED, submitted_in_portal: 'no, recording exists' }), 'unsure');
    assert.equal(witnessOf({ audio_file: MARKED, submitted_in_portal: 'no - recording to follow' }), 'unsure');
    // A status cell that only says nothing was recorded agrees with the mark.
    for (const cell of ['not needed (no recording)', 'not needed: nothing was recorded', 'no (call was not recorded; programme witness)', 'n/a, unrecorded', 'not needed, she asked not to be recorded']) {
      assert.equal(witnessOf({ audio_file: MARKED, submitted_in_portal: cell }), 'named', cell);
    }
    // The cells as the autopilot writes them, notes that only talk, and an address that looks like a file.
    assert.equal(witnessOf({ audio_file: MARKED, confirmation_form_signed: 'not needed (programme witness)', confirmation_emailed: 'no', submitted_in_portal: '' }), 'named');
    assert.equal(witnessOf({ audio_file: MARKED, confirmation_form_signed: 'not needed (no recording, programme witness)', notes: 'She asked not to be recorded. He confirmed by email.' }), 'named');
    assert.equal(witnessOf({ audio_file: MARKED, official_email: 'lina@studio.mov', notes: 'Wrote from lina@studio.mov on 9 Dec.' }), 'named');
    // The other cells of the row never make it witnessed, whatever they say; they can only make it unsure.
    assert.equal(witnessOf({ audio_file: '', confirmation_form_signed: 'not needed (programme witness)' }), 'unsure');
    assert.equal(witnessOf({ audio_file: 'rec/07.m4a', submitted_in_portal: 'no - ask witness office' }), 'unsure');
    assert.equal(witnessOf({ audio_file: 'rec/07.m4a', confirmation_form_signed: 'not needed, signed on the recording' }), 'none');
    // The free notes never make it witnessed either. A plain "no" to recording in them makes HQ ask.
    assert.equal(witnessOf({ audio_file: '', notes: 'she prefers no recording; programme witness invited' }), 'unsure');
    // The witness alone is sign enough, in either spelling, without a word about recording.
    for (const notes of ['a programme witness joins on Thursday', 'Programme  witness invited 9 Dec', 'the program witness will be there']) {
      assert.equal(witnessOf({ audio_file: '', notes }), 'unsure', notes);
    }
    assert.equal(witnessOf({ audio_file: '', notes: 'met them at the programme office; she was a witness to the spill' }), 'none');
    assert.equal(witnessOf({ audio_file: '', notes: 'he declined recording (9 Dec 10:00, his choice), a programme witness will join' }), 'unsure');
    assert.equal(witnessOf({ audio_file: '', notes: 'Asked by email. She would rather not: do not record.' }), 'unsure');
    for (const notes of ['9 Dec: he does not want the call recorded', 'She doesn’t want it recorded.', 'did not agree to be recorded']) {
      assert.equal(witnessOf({ audio_file: '', notes }), 'unsure', notes);
    }
    for (const notes of ['No recording found for the last call', 'recording consent asked, no answer yet', 'notes in interviews/01-notes.md, transcript in 01-transcript.md']) {
      assert.equal(witnessOf({ audio_file: '', notes }), 'none', notes);
    }
  });

  it('reads the confirmation cells and the notes of a marked row before it counts as witnessed', () => {
    const MARKED = 'no recording (she declined), programme witness: Sam Okoye';
    // A confirmation cell that says anything but "no": a form was signed or sent, so there is a recording.
    for (const cell of ['signed 8 Dec', 'Y', 'done', 'sent unsigned 8 Dec', 'yes']) {
      assert.equal(witnessOf({ audio_file: MARKED, confirmation_form_signed: cell }), 'unsure', cell);
      assert.equal(witnessOf({ audio_file: MARKED, confirmation_emailed: cell }), 'unsure', cell);
    }
    for (const cell of ['', 'no', 'No', 'not needed (programme witness)', 'n/a', 'none', '-', 'not sent yet']) {
      assert.equal(witnessOf({ audio_file: MARKED, confirmation_form_signed: cell, confirmation_emailed: cell }), 'named', cell);
    }
    // More kinds of recording file.
    for (const file of ['rec07.mkv', 'rec07.m4v', 'rec07.aiff', 'call.avi', 'call.MPEG']) {
      assert.equal(witnessOf({ audio_file: MARKED, notes: file }), 'unsure', file);
    }
    // Notes that say a recording exists after all.
    for (const notes of [
      'She agreed to be recorded at the start; audio is in the Drive folder',
      'audio: https://drive.example/file/d/1AbC/view',
      'In the end the call was recorded.',
      'Recorded anyway, with her consent.',
      'recording saved to the shared folder',
    ]) {
      assert.equal(witnessOf({ audio_file: MARKED, notes }), 'unsure', notes);
    }
    // Notes that only talk about recording, as the autopilot's own do.
    for (const notes of [
      'he declined recording (9 Dec 10:00, his choice); recording was declined again on the call',
      'recording: declined',
      'recording consent asked | by email: she prefers NO RECORDING (do not record)',
      'house rule: recording is not allowed',
      'The call was not recorded. Nothing is recorded on their side either.',
    ]) {
      assert.equal(witnessOf({ audio_file: MARKED, notes }), 'named', notes);
    }
  });

  it('keeps an interview in the count when its row says it was recorded after all', () => {
    const COLS5 = 'no,customer_name_or_code,interview_date,audio_file,confirmation_form_signed,confirmation_emailed,submitted_in_portal,notes';
    const one = (cells: string) => parseInterviews([COLS5, `07,Test Person,2026-12-15,${cells}`].join('\n'), NOW);
    const MARKED = '"no recording (declined), programme witness: Sam Okoye"';
    for (const cells of [
      `${MARKED},"yes, recording consent signed 8 Dec",,"no, rec/07.m4a ready to submit",`,
      `"not recorded locally (Meet cloud recording in Drive), programme witness: Sam Okoye",yes,,no,`,
      `"no recording (declined, nothing uploaded), programme witness: Sam Okoye",,,no,`,
      `${MARKED},,,no,"Recorded after all: rec/07.m4a is in the folder."`,
    ]) {
      const t = one(cells);
      assert.equal(must(t.slots[0]).state, 'held', cells);
      assert.equal(must(t.slots[0]).witness, false, cells);
      assert.equal(must(t.slots[0]).witnessUnsure, true, cells);
      assert.equal(t.progress.witnessed, 0);
    }
    // The mark alone, with the cells the autopilot writes beside it: witnessed.
    const clean = one(`${MARKED},not needed (programme witness),no,no,She asked not to be recorded.`);
    assert.equal(must(clean.slots[0]).state, 'witnessed');
  });

  it('asks before recording when the mark stands only in the notes, and keeps the interview in the count', () => {
    // Notes as the autopilot may write them, with audio_file left empty. The notes are a
    // log, and a later line can take the mark back, so they never make the row 'named'.
    const NOTES = 'he declined recording (9 Dec 10:00, his choice); no recording, programme witness: Sam Okoye (added as guest and invited 2026-12-09 10:00); no confirmation form, no portal form';
    const CELL = 'no recording (he declined), programme witness: Sam Okoye';
    for (const notes of [
      NOTES,
      'no recording, programme witness: Sam Okoye',
      'Asked 8 Dec | no recording (she declined), programme witness: Dr. Sam Okoye. | brief ready',
      'first line\nNo recording, programme witness: Sam Okoye (programme)\nlast line',
    ]) {
      assert.equal(witnessOf({ audio_file: '', notes }), 'unsure', notes);
    }
    // Once the autopilot has put the mark in the cell, the same notes do not speak against it.
    assert.equal(witnessOf({ audio_file: CELL, notes: NOTES }), 'named');
    assert.equal(witnessOf({ audio_file: CELL, confirmation_form_signed: 'not needed (programme witness)', notes: NOTES }), 'named');

    const q = (text: string) => `"${text}"`;
    const calls = callsOf(row('Omar Haddad', '2027-01-05', '11:00'), row('Dana Whitfield', '2027-01-05', '12:00'));
    const other = '09,Dana Whitfield,2027-01-05,,,,"recording consent asked"';
    const inNotes = tracker(`08,Omar Haddad,2027-01-05,,,,${q(NOTES)}`, other);
    assert.deepEqual(inNotes.slots.map((s) => [s.witness, s.witnessUnsure]), [[false, true], [false, false]]);
    assert.deepEqual(notesOn(calls, inNotes), [ASK_RECORDING, null]);
    const heldLater = tracker(`08,Omar Haddad,2026-12-15,,,,${q(NOTES)}`);
    assert.equal(must(heldLater.slots[0]).state, 'held');
    assert.equal(heldLater.progress.witnessed, 0);
    // With the mark in the cell: "do not record" for the founder, and no portal form is asked for after the day.
    const inCell = tracker(`08,Omar Haddad,2027-01-05,${q(CELL)},,,${q(NOTES)}`, other);
    assert.deepEqual(inCell.slots.map((s) => [s.witness, s.witnessUnsure]), [[true, false], [false, false]]);
    assert.deepEqual(notesOn(calls, inCell), [NO_RECORDING, null]);
    const past = tracker(`08,Omar Haddad,2026-12-15,${q(CELL)},,,${q(NOTES)}`);
    assert.equal(must(past.slots[0]).state, 'witnessed');
    assert.equal(past.progress.witnessed, 1);
  });

  it('keeps the interview in the count when the notes say it was recorded after all, or take the mark back', () => {
    const CELL = 'no recording (he declined), programme witness: Sam Okoye';
    const marked = (notes: string) =>
      witnessOf({ audio_file: CELL, confirmation_form_signed: 'no', confirmation_emailed: 'no', submitted_in_portal: 'no', notes });
    for (const notes of [
      '22 Dec: he agreed at the start of the call, Sara recorded it; file to follow',
      '22 Dec: call recorded with his consent',
      '23 Dec: second call held and recorded (follow-up)',
      '22 Dec 09:10: he is fine with recording now, witness uninvited',
      'correction 22 Dec: ignore the no-recording mark above, he consented',
      '22 Dec: witness uninvited, no longer needed',
      '22 Dec: removed the programme witness from the invite',
      '22 Dec: he now agrees to recording',
      '22 Dec: she is happy to record after all',
      '22 Dec: consent given by email',
      '22 Dec: interview recorded',
      '22 Dec: recorded the call on Meet',
      '22 Dec: the meeting was recorded',
    ]) {
      assert.equal(marked(notes), 'unsure', notes);
    }
    // Plain words about recording, and a "no" said in other ways, leave the mark standing.
    for (const notes of [
      '',
      'he declined recording (9 Dec 10:00, his choice)',
      'recording was declined; programme witness invited 9 Dec',
      'recording consent asked 8 Dec',
      'she prefers NO RECORDING (do not record)',
      'the call will not be recorded; witness added as guest',
      'he is not fine with recording',
      'no consent given',
      'call booked 5 Jan 11:00 and confirmed',
    ]) {
      assert.equal(marked(notes), 'named', notes);
    }
    // Notes too long to read: HQ asks, whatever they hold. Long notes it does read stay quick.
    const started = performance.now();
    assert.equal(marked('x '.repeat(10_001)), 'unsure');
    assert.equal(witnessOf({ audio_file: '', notes: 'x '.repeat(10_001) }), 'unsure');
    assert.equal(marked('audio:'.repeat(3_300)), 'named');
    assert.equal(marked('audio: '.repeat(2_800)), 'named');
    assert.equal(marked(`${'fine with '.repeat(1_900)}x`), 'named');
    assert.ok(performance.now() - started < 400, `took ${Math.round(performance.now() - started)} ms`);
  });

  it('takes only a name after "witness:"', () => {
    const cell = (text: string) => witnessOf({ audio_file: text });
    for (const text of [
      'no recording, programme witness: Sam Okoye. Call recorded',
      'no recording, programme witness: Sam Okoye. Call Recorded Later',
      'no recording, programme witness: Sam Okoye recorded it',
      'no recording, programme witness: Sam Okoye Recorded Anyway',
      'no recording, programme witness: Sam Okoye And Guest',
      'no recording, programme witness: Sam Okoye agreed',
      'no recording, programme witness: sam okoye',
      'no recording, programme witness: Sam Okoye (recorded)',
    ]) {
      assert.equal(cell(text), 'unsure', text);
    }
    for (const text of [
      'no recording, programme witness: Sam Okoye',
      'No recording (he declined). programme witness: Dr. Sam Okoye.',
      'no recording, programme witness: Sam Okoye (programme)',
      'no recording, programme witness: J. R. Okoye',
      'no recording, programme witness: Abdullah bin Saleh Al-Okoye',
      'no recording (declined), programme witness: سامي العتيبي',
      'not recorded, witness: Sam',
    ]) {
      assert.equal(cell(text), 'named', text);
    }
  });

  it('never says "do not record" on another man\'s call when the two files spell one name two ways', () => {
    // The row says "Mohammed Ali Hassan"; his booking spells him "Mohamed Ali Hassan"; another man is booked the same day.
    const his = row('Mohamed Ali Hassan', '2026-12-22', '10:00');
    const other = row('Mohammed Hassan', '2026-12-22', '15:00');
    const alone = tracker(`16,Mohammed Ali Hassan,2026-12-22,${WITNESS},,`);
    assert.deepEqual(notesOn(callsOf(his, other), alone), [ASK_RECORDING, ASK_RECORDING]);
    // The same when the other man has a row of his own: the marked row's person still gets a sentence.
    const both = tracker(`17,Mohammed Ali Hassan,2026-12-22,${WITNESS},,`, '18,Mohammed Hassan,2026-12-22,,,,');
    assert.deepEqual(notesOn(callsOf(his, other), both), [ASK_RECORDING, ASK_RECORDING]);
    // His misspelled call alone that day: ask.
    assert.deepEqual(notesOn(callsOf(his), alone), [ASK_RECORDING]);
    // A call under another last name is nobody's second spelling: the one call that fits keeps "do not record".
    assert.deepEqual(notesOn(callsOf(row('Mohammed Hassan', '2026-12-22', '10:00'), row('Dana Whitfield', '2026-12-22', '15:00')), alone), [NO_RECORDING, null]);
  });

  it('does not settle today\'s row on another man\'s finished call when the row\'s own call is spelled another way', () => {
    const now = new Date('2026-12-21T09:00:00Z'); // 12:00 in Riyadh
    for (const cells of [`${WITNESS},,`, 'rec/16.m4a,,,']) {
      const t = tracker(`16,Mohammed Ali Hassan,2026-12-21,${cells}`);
      const calls = callsOf(row('Mohammed Hassan', '2026-12-21', '09:00'), row('Mohamed Ali Hassan', '2026-12-21', '15:00'));
      const settled = settleToday(t, calls, now);
      assert.equal(must(settled.slots[0]).state, 'booked', cells);
    }
  });

  it('keeps a recorded interview in the count when its cells only mention a witness', () => {
    // Four rows: each is recorded and held, and each must still be asked for.
    const rows = [
      '"rec/07.m4a (recorded; programme witness not needed)",yes,no',
      'rec/07.m4a,yes,no (not needed until the witness list is final)',
      'rec/07.m4a,"not needed, signed on the recording",no - ask witness office',
      'rec/07.m4a,yes,no',
    ];
    rows.forEach((cells, i) => {
      const t = tracker(`0${i + 1},Test Person,2026-12-15,${cells},`);
      assert.equal(must(t.slots[0]).state, 'held', cells);
      assert.equal(must(t.slots[0]).witness, false, cells);
      assert.equal(t.progress.held, 1);
      assert.equal(t.progress.witnessed, 0);
    });
    const t = tracker(
      '01,Dr. Lina Marsh,2026-12-10,"call-01.m4a, witness statement attached",,,',
      '02,Dr. Ada Quill,2026-12-10,no recording found,,,',
      '03,Dr. Yuri Vale,2026-12-10,,,,"she prefers no recording; programme witness invited"',
      '04,Mr. Bo Testman,2026-12-10,,not needed (programme witness),,',
      '05,Ms. Rhea Stone,2026-12-10,not recorded: a programme witness sat in,,,',
    );
    assert.deepEqual(t.slots.map((s) => s.state), ['held', 'held', 'held', 'held', 'held']);
    // Each mentions a witness or no recording somewhere, the notes included, so HQ asks before recording.
    assert.deepEqual(t.slots.map((s) => s.witnessUnsure), [true, true, true, true, true]);
    // And HQ asks for each of them once the autopilot has had its two days.
    fs.writeFileSync(path.join(stage02, 'interview-tracker.csv'), csv('01,Mr. Bo Testman,2026-12-10,,not needed (programme witness),,', `02,Ms. Old Timer,2026-12-10,${WITNESS},,`));
    writeBookings();
    writeFeed(HOME_COPY, { version: 1, updated: '2026-12-21 11:00', needs: [], updates: [] });
    const home = buildHome(gather(NOW));
    assert.deepEqual(home.needs.filter((n) => n.kind === 'portal').map((n) => n.id), ['portal-01']);
  });

  it('is booked before its day, and submitted when the portal cell says yes', () => {
    const t = tracker(`01,Dr. Lina Marsh,2026-12-31,${WITNESS},,`, `02,Dr. Ada Quill,2026-12-10,${WITNESS},yes (sent anyway),`);
    assert.deepEqual(t.slots.map((s) => s.state), ['booked', 'submitted']);
    assert.equal(t.progress.witnessed, 0);
  });

  it('turns witnessed, not held, when today\'s call has ended', () => {
    const t = tracker(`01,Dr. Lina Marsh,2026-12-21,${WITNESS},,`);
    const early = settleToday(t, callsOf(row('Dr. Lina Marsh', '2026-12-21', '11:45')), NOW); // ends 12:15
    assert.equal(must(early.slots[0]).state, 'booked');
    const settled = settleToday(t, callsOf(row('Dr. Lina Marsh', '2026-12-21', '10:00')), NOW);
    assert.equal(must(settled.slots[0]).state, 'witnessed');
    assert.equal(must(settled.slots[0]).calledAt, '10:00');
    assert.equal(settled.progress.witnessed, 1);
    assert.equal(settled.progress.held, 0);
    assert.equal(total(settled.progress), 15);
  });

  it('is never handed to the portal count: that takes the oldest held interview', () => {
    const t = tracker(`01,Dr. Lina Marsh,2026-12-08,${WITNESS},,`, '02,Dr. Ada Quill,2026-12-10,,,,');
    const counted = applyPortal(t, { submitted: 1, checked: null }, NOW);
    assert.deepEqual(counted.slots.map((s) => s.state), ['witnessed', 'submitted']);
    assert.equal(counted.progress.submitted, 1);
    assert.equal(counted.progress.witnessed, 1);
    assert.equal(total(counted.progress), 15);
  });

  it('never asks the founder to submit it in the portal', () => {
    fs.writeFileSync(
      path.join(stage02, 'interview-tracker.csv'),
      csv(`01,Dr. Lina Marsh,2026-12-21,${WITNESS},,`, `02,Ms. Old Timer,2026-12-10,${WITNESS},,`, '03,Mr. Plain Held,2026-12-11,,,,'),
    );
    writeBookings(row('Dr. Lina Marsh', '2026-12-21', '09:00'));
    writeFeed(HOME_COPY, { version: 1, updated: '2026-12-21 11:00', needs: [], updates: [] });
    const home = buildHome(gather(new Date('2026-12-21T09:20:00Z'))); // 12:20: her call ended at 09:30
    assert.deepEqual(home.needs.filter((n) => n.kind === 'portal').map((n) => n.id), ['portal-03']);
    assert.equal(home.interviews.witnessed, 2);
    assert.equal(home.interviews.held, 1);
  });

  it('says "do not record" on that call while it is still to come, and on no other', () => {
    fs.writeFileSync(path.join(stage02, 'interview-tracker.csv'), csv(`01,Dr. Lina Marsh,2026-12-21,${WITNESS},,`, '02,Dr. Ada Quill,2026-12-21,,,,'));
    writeBookings(
      row('Dr. Lina Marsh', '2026-12-21', '13:00', MEET, 'Meadow Wells'),
      row('Dr. Ada Quill', '2026-12-21', '15:00', MEET),
      row('Dr. Lina Marsh', '2026-12-28', '13:00', MEET, 'Meadow Wells', 'A second call on a day the tracker does not mark.'),
    );
    writeFeed(HOME_COPY, { version: 1, updated: '2026-12-21 11:00', needs: [], updates: [] });
    const b = gather(NOW);
    const notes = b.bookings.map((booking) => booking.call.recordingNote ?? null);
    assert.deepEqual(notes, [NO_RECORDING, null, null]);
    assert.deepEqual(b.bookings.map((booking) => booking.call.recordingFlag ?? null), ['no', null, null]);
    const needs = allNeeds(b, engineSummary(b)).filter((n) => n.kind === 'call');
    assert.equal(must(needs[0]).detail, 'Meadow Wells, on Meet.');
    assert.deepEqual(must(needs[0]).cautions, [NO_RECORDING]);
    assert.doesNotMatch(must(needs[1]).detail, /record/i);
    assert.deepEqual(must(needs[1]).cautions, []);
    // Once her call is over, the sentence has nothing left to say.
    const later = gather(new Date('2026-12-21T11:00:00Z')); // 14:00
    assert.equal(later.bookings.find((booking) => booking.call.person === 'Dr. Lina Marsh' && booking.call.status === 'past')?.call.recordingNote ?? null, null);
  });

  it('never puts the sentence on another person\'s call that day, whatever names they share', () => {
    // A case: the row is Mohammed Ali Hassan's. Hassan Ibrahim and Sara Hassan are other people.
    const t = tracker(`08,Mohammed Ali Hassan,2026-12-22,${WITNESS},,`, '09,Hassan Ibrahim,2026-12-22,,,,');
    const calls = callsOf(
      row('Mohammed Ali Hassan', '2026-12-22', '10:00'),
      row('Hassan Ibrahim', '2026-12-22', '15:00'),
      row('Sara Hassan', '2026-12-22', '17:00'),
    );
    const notes = recordingNotes(calls, t);
    assert.deepEqual(calls.map((call) => notes.get(call) ?? null), [NO_RECORDING, null, null]);
    // Each alone. His is his. Hassan Ibrahim's has a row of its own. The third, with his last name
    // and no row, may be his under another first name when it is the only one that day: ask.
    assert.deepEqual(calls.map((call) => recordingNote(call, t)), [NO_RECORDING, null, ASK_RECORDING]);
    // A shorter or longer spelling of the same person is still that person.
    for (const person of ['Dr. Mohammed Ali Hassan', 'Mohammed Hassan', 'Mohammed A. Hassan', 'M. Ali Hassan', 'Mohammed Ali Hassan (Org A)']) {
      assert.equal(recordingNote(must(callsOf(row(person, '2026-12-22', '10:00'))[0]), t), NO_RECORDING, person);
    }
    // Not surely him: only an initial for a first name, his father's name first, or another given name.
    const alone = tracker(`08,Mohammed Ali Hassan,2026-12-22,${WITNESS},,`);
    for (const person of ['M. Hassan', 'Ali Mohammed Hassan', 'Ali Hassan', 'Sara Hassan', 'Mohammed Omar Hassan']) {
      assert.notEqual(recordingNote(must(callsOf(row(person, '2026-12-22', '10:00'))[0]), alone), NO_RECORDING, person);
    }
    // Two calls with one person: only the one on the row's day is marked, even if the two were given one id.
    const twice = callsOf(row('Mohammed Ali Hassan', '2026-12-22', '10:00'), row('Mohammed Ali Hassan', '2026-12-29', '10:00'));
    assert.notEqual(must(twice[0]).id, must(twice[1]).id);
    const oneId = twice.map((call) => ({ ...call, id: 'the-same-id' }));
    const both = recordingNotes(oneId, t);
    assert.deepEqual(oneId.map((call) => both.get(call) ?? null), [NO_RECORDING, null]);
    // The best fit takes it: a call with his full name that day, and the shorter spelling is left alone.
    const full = callsOf(row('Mohammed Hassan', '2026-12-22', '09:00'), row('Mohammed Ali Hassan', '2026-12-22', '10:00'));
    const best = recordingNotes(full, alone);
    assert.deepEqual(full.map((call) => best.get(call) ?? null), [null, NO_RECORDING]);
    // A row for somebody else that fits the call as well makes it unsure: the founder is told to ask.
    const rival = tracker(`08,Mohammed Ali Hassan,2026-12-22,${WITNESS},,`, '09,Mohammed Omar Hassan,2026-12-22,,,,');
    assert.equal(recordingNote(must(callsOf(row('Mohammed Hassan', '2026-12-22', '10:00'))[0]), rival), ASK_RECORDING);
    // Words that stand for "no address" are not an address two rows can share.
    const blank = parseInterviews(
      ['no,customer_name_or_code,interview_date,official_email,audio_file,submitted_in_portal', '01,Lina Marsh,2026-12-22,n/a,"no recording, programme witness: Sam Okoye",'].join('\n'),
      NOW,
    );
    assert.equal(recordingNote(must(callsOf(row('Dr. Ada Quill', '2026-12-22', '13:00'))[0]), blank, 'n/a'), null);
  });

  it('never tells the founder to ask again when the person said no and nobody is named as witness', () => {
    const [hers] = callsOf(row('Dr. Lina Marsh', '2026-12-22', '13:00'));
    const say = (notes: string): string | null => recordingNote(must(hers), tracker(`01,Dr. Lina Marsh,2026-12-22,,,,"${notes}"`));
    for (const no of ['booked via email; they declined recording, no witness yet', 'She declined recording, no witness yet']) {
      assert.equal(say(no), DO_NOT_RECORD, no);
    }
    // A later yes, a question about it, or a no in other words: HQ cannot tell, so it says "ask".
    for (const open of [
      'they declined recording, no witness yet; 2026-12-21: they agreed to recording',
      'they declined recording, no witness yet; she said yes to recording',
      'they declined recording, no witness yet | recording is fine now',
      'ask whether they declined recording, no witness yet',
      'he declined recording',
      'programme witness invited, recording declined',
    ]) {
      assert.equal(say(open), ASK_RECORDING, open);
    }
    // The witness is named: the stronger sentence stays.
    const named = tracker(`01,Dr. Lina Marsh,2026-12-22,${WITNESS},,,"they declined recording, witness added 2026-12-20"`);
    assert.equal(recordingNote(must(hers), named), NO_RECORDING);
    // A call that may be somebody else's is never told "do not record".
    const [maybe] = callsOf(row('Dr. L. Marsh-Quill', '2026-12-22', '13:00'));
    assert.equal(recordingNote(must(maybe), tracker('01,Lina Marsh,2026-12-22,,,,"they declined recording, no witness yet"')), ASK_RECORDING);
    // On the screens it carries the tag "no recording", like a call with a witness.
    fs.writeFileSync(path.join(stage02, 'interview-tracker.csv'), csv('01,Dr. Lina Marsh,2026-12-21,,,,"they declined recording, no witness yet"'));
    writeBookings(row('Dr. Lina Marsh', '2026-12-21', '13:00', MEET));
    writeFeed(HOME_COPY, { version: 1, updated: '2026-12-21 11:00', needs: [], updates: [] });
    const shown = gather(NOW).bookings.map((booking) => [booking.call.recordingFlag, booking.call.recordingNote]);
    assert.deepEqual(shown, [['no', DO_NOT_RECORD]]);
  });

  it('says "ask before you record" when it cannot tell: a row that only mentions a witness, or a name that only half fits', () => {
    // The row is unsure about itself.
    const unsure = tracker('01,Dr. Lina Marsh,2026-12-22,"no recording, programme witness: TBC",,,');
    const [hers] = callsOf(row('Dr. Lina Marsh', '2026-12-22', '13:00'));
    assert.equal(recordingNote(must(hers), unsure), ASK_RECORDING);
    // The row names a witness, and the only call that day with that last name spells the person
    // another way: most likely the same person, so the founder is told to ask, never told "do not record".
    const t = tracker(`01,Lina Marsh,2026-12-22,${WITNESS},,`);
    const [other] = callsOf(row('Dr. L. Quill', '2026-12-22', '13:00'));
    assert.equal(recordingNote(must(other), t), null, 'a different last name is a different person');
    const [double] = callsOf(row('Dr. L. Marsh-Quill', '2026-12-22', '13:00'));
    assert.equal(recordingNote(must(double), t), ASK_RECORDING, 'a double name that holds hers may be her');
    const [initial] = callsOf(row('Carolina Marsh', '2026-12-22', '13:00'));
    assert.equal(recordingNote(must(initial), t), ASK_RECORDING);
    // Two calls that day share the last name and neither is surely hers: either may be, so both say "ask".
    const two = callsOf(row('Carolina Marsh', '2026-12-22', '13:00'), row('Selina Marsh', '2026-12-22', '15:00'));
    const either = recordingNotes(two, t);
    assert.deepEqual(two.map((call) => either.get(call) ?? null), [ASK_RECORDING, ASK_RECORDING]);
    // One of them has a row of her own: that call is hers, and only the other says "ask".
    const owned = recordingNotes(two, tracker(`01,Lina Marsh,2026-12-22,${WITNESS},,`, '02,Selina Marsh,2026-12-22,,,,'));
    assert.deepEqual(two.map((call) => owned.get(call) ?? null), [ASK_RECORDING, null]);
    // Once one of them is surely hers, only that one is marked.
    const sure = callsOf(row('Carolina Marsh', '2026-12-22', '13:00'), row('Lina Marsh', '2026-12-22', '15:00'));
    const notes = recordingNotes(sure, t);
    assert.deepEqual(sure.map((call) => notes.get(call) ?? null), [null, NO_RECORDING]);
    // An address the two share is a reason to ask when the names do not fit, never a reason to say "do not record".
    const withMail = parseInterviews(
      ['no,customer_name_or_code,interview_date,official_email,audio_file,submitted_in_portal', '01,L. M.,2026-12-22,Lina@Meadow.example,"no recording, programme witness: Sam Okoye",'].join('\n'),
      NOW,
    );
    const [byMail] = callsOf(row('Dr. Lina Marsh', '2026-12-22', '13:00'));
    assert.equal(recordingNote(must(byMail), withMail, 'lina@meadow.example'), ASK_RECORDING);
    assert.equal(recordingNote(must(byMail), withMail, '<mailto:LINA@meadow.example>; other@meadow.example'), ASK_RECORDING);
    assert.equal(recordingNote(must(byMail), withMail, 'someone@else.example'), null);
    assert.equal(recordingNote(must(byMail), withMail), null);
  });

  it('lets the names decide whose call it is: an address alone never moves "do not record"', () => {
    const COLS6 = 'no,customer_name_or_code,interview_date,official_email,audio_file,confirmation_form_signed,submitted_in_portal';
    const withMail = (...rows: string[]) => parseInterviews([COLS6, ...rows].join('\n'), NOW);
    const pair = (person: string, time: string, email: string) => ({ call: must(callsOf(row(person, '2026-12-22', time))[0]), email });
    const said = (calls: Array<{ call: (typeof dana)['call'] }>, t: ReturnType<typeof withMail>) => {
      const notes = recordingNotes(calls, t);
      return calls.map(({ call }) => notes.get(call) ?? null);
    };
    // A case: her row carries the desk's address, which another person's booking also has.
    const shared = withMail(`01,Dana Whitfield,2026-12-22,desk@uni.example,${WITNESS},`);
    const dana = pair('Dana Whitfield', '10:00', 'dana@uni.example');
    const omar = pair('Omar Al-Sabri', '14:00', 'desk@uni.example');
    assert.deepEqual(said([dana, omar], shared), [NO_RECORDING, null]);
    assert.deepEqual(said([omar, dana], shared), [null, NO_RECORDING]);
    // Without a call of her own that day, the call with her row's address may be hers under another name: ask.
    assert.deepEqual(said([omar], shared), [ASK_RECORDING]);
    // A loose fit by name is not sure while another call carries the row's address.
    const loose = withMail(`01,Mohammed Ali Hassan,2026-12-22,m.hassan@uni.example,${WITNESS},`);
    const short = pair('Mohammed Hassan', '10:00', '');
    const initials = pair('M. A. Hassan', '14:00', 'm.hassan@uni.example');
    assert.deepEqual(said([short, initials], loose), [ASK_RECORDING, ASK_RECORDING]);
    // The address backs a fit by name: that call is his, and the other loose fit is left alone.
    const backed = pair('Mohammed A. Hassan', '14:00', 'M.Hassan@uni.example');
    assert.deepEqual(said([short, backed], loose), [null, NO_RECORDING]);
  });

  it('says "do not record" on one call only, and "ask" on every other call the row may mean', () => {
    const t = tracker(`08,Mohammed Ali Hassan,2026-12-22,${WITNESS},,`);
    const said = (calls: ReturnType<typeof callsOf>, rows: ReturnType<typeof tracker>) => {
      const notes = recordingNotes(calls, rows);
      return calls.map((call) => notes.get(call) ?? null);
    };
    // Two calls fit his name equally loosely: two people, as far as the files can tell.
    const tie = callsOf(row('Mohammed A. Hassan', '2026-12-22', '10:00'), row('Mohammed Hassan', '2026-12-22', '15:00'));
    assert.deepEqual(said(tie, t), [ASK_RECORDING, ASK_RECORDING]);
    // The same two with a row for the other man, spelled another way: still nobody's for sure.
    assert.deepEqual(said(tie, tracker(`08,Mohammed Ali Hassan,2026-12-22,${WITNESS},,`, '09,Mohamed Saleh Hassan,2026-12-22,,,,')), [ASK_RECORDING, ASK_RECORDING]);
    // No call fits by name: he is booked with an initial. His call says "ask"; hers has its own row and says nothing.
    const two = callsOf(row('M. Hassan', '2026-12-22', '10:00'), row('Sara Hassan', '2026-12-22', '15:00'));
    assert.deepEqual(said(two, tracker(`08,Mohammed Ali Hassan,2026-12-22,${WITNESS},,`, '09,Sara Hassan,2026-12-22,,,,')), [ASK_RECORDING, null]);
    // When neither has a row of its own, either may be his.
    assert.deepEqual(said(two, t), [ASK_RECORDING, ASK_RECORDING]);
    // One call with his name is his, whichever way the two files spell it.
    assert.deepEqual(said(callsOf(row('Mohammed Hassan', '2026-12-22', '10:00')), t), [NO_RECORDING]);
    // Unless another row has that call's name exactly: the call is more likely that row's, so the founder is told to ask.
    const exact = tracker(`08,Mohammed Ali Hassan,2026-12-22,${WITNESS},,`, '09,Mohammed Hassan,2026-12-22,,,,');
    assert.deepEqual(said(callsOf(row('Mohammed Hassan', '2026-12-22', '10:00')), exact), [ASK_RECORDING]);
    // With a call in his full name beside it, each row has its own call again.
    const each = callsOf(row('Mohammed Hassan', '2026-12-22', '10:00'), row('Mohammed Ali Hassan', '2026-12-22', '15:00'));
    assert.deepEqual(said(each, exact), [null, NO_RECORDING]);
    // The same row written twice is one person: the mark still says "do not record".
    const twiceInTracker = tracker(`08,Mohammed Ali Hassan,2026-12-22,${WITNESS},,`, '09,Mohammed Ali Hassan,2026-12-22,,,,');
    assert.deepEqual(said(callsOf(row('Mohammed Ali Hassan', '2026-12-22', '10:00')), twiceInTracker), [NO_RECORDING]);
  });

  it('reads a huge cell in time that grows with its length, not with its square', () => {
    const COLS6 = 'no,customer_name_or_code,interview_date,official_email,audio_file,confirmation_form_signed,submitted_in_portal';
    const address = `x@${'a'.repeat(200_000)}`;
    const name = `Lina ${'a1'.repeat(100_000)} Marsh`;
    const started = performance.now();
    const t = parseInterviews([COLS6, `01,Lina Marsh,2026-12-22,${address},${WITNESS},`, `02,${name},2026-12-22,${address}.example,${WITNESS},`].join('\n'), NOW);
    const calls = [
      { call: must(callsOf(row('Dr. Ada Quill', '2026-12-22', '13:00'))[0]), email: address },
      { call: must(callsOf(row(name, '2026-12-22', '15:00'))[0]), email: `${address}.example` },
    ];
    const notes = recordingNotes(calls, t);
    assert.ok(performance.now() - started < 2000, `took ${Math.round(performance.now() - started)} ms`);
    // An address longer than any real one is no address, so nothing is shared.
    assert.equal(notes.get(must(calls[0]).call) ?? null, null);
  });

  it('gives the tag its word: "no" for do not record, "ask" for ask first', () => {
    fs.writeFileSync(
      path.join(stage02, 'interview-tracker.csv'),
      csv(`01,Dr. Lina Marsh,2026-12-21,${WITNESS},,`, '02,Dr. Ada Quill,2026-12-21,"no recording, programme witness: TBC",,,', '03,Mr. Bo Testman,2026-12-21,,,,'),
    );
    writeBookings(row('Dr. Lina Marsh', '2026-12-21', '13:00', MEET), row('Dr. Ada Quill', '2026-12-21', '15:00', MEET), row('Mr. Bo Testman', '2026-12-21', '17:00', MEET));
    writeFeed(HOME_COPY, { version: 1, updated: '2026-12-21 11:00', needs: [], updates: [] });
    const b = gather(NOW);
    assert.deepEqual(b.bookings.map((booking) => booking.call.recordingFlag ?? null), ['no', 'ask', null]);
    assert.deepEqual(b.bookings.map((booking) => booking.call.recordingNote ?? null), [NO_RECORDING, ASK_RECORDING, null]);
    const needs = allNeeds(b, engineSummary(b)).filter((n) => n.kind === 'call');
    assert.deepEqual(needs.map((n) => n.cautions), [[NO_RECORDING], [ASK_RECORDING], []]);
  });

  it('settles today\'s call for its own person only', () => {
    const t = tracker(`08,Mohammed Ali Hassan,2026-12-21,${WITNESS},,`, '09,Hassan Ibrahim,2026-12-21,,,,');
    // Only Hassan Ibrahim's call has ended (10:00 to 10:30). The witness row is not his.
    const settled = settleToday(t, callsOf(row('Hassan Ibrahim', '2026-12-21', '10:00'), row('Mohammed Ali Hassan', '2026-12-21', '16:00')), NOW);
    assert.deepEqual(settled.slots.map((s) => s.state), ['booked', 'held']);
    assert.equal(settled.progress.witnessed, 0);
    assert.equal(settled.progress.held, 1);
  });

  it('settles today\'s row only when every call that may be its person\'s is over', () => {
    // It is 12:00. A call at 10:00 or earlier has ended; one at 16:00 has not.
    const t = tracker(`08,Mohammed Ali Hassan,2026-12-21,${WITNESS},,`);
    const state = (rows: ReturnType<typeof tracker>, ...calls: string[]) => settleToday(rows, callsOf(...calls), NOW).slots.map((s) => s.state);
    // One call with his name, over: settled.
    assert.deepEqual(state(t, row('Mohammed Hassan', '2026-12-21', '10:00')), ['witnessed']);
    // Two calls fit his name equally. One may be another man's, so the first to end settles nothing.
    assert.deepEqual(state(t, row('Mohammed A. Hassan', '2026-12-21', '10:00'), row('Mohammed Hassan', '2026-12-21', '16:00')), ['booked']);
    assert.deepEqual(state(t, row('Mohammed A. Hassan', '2026-12-21', '09:00'), row('Mohammed Hassan', '2026-12-21', '10:00')), ['witnessed']);
    // A call that another person's row fits as well settles neither row today.
    const rival = tracker(`08,Mohammed Ali Hassan,2026-12-21,${WITNESS},,`, '09,Mohammed Omar Hassan,2026-12-21,,,,');
    assert.deepEqual(state(rival, row('Mohammed Hassan', '2026-12-21', '10:00')), ['booked', 'booked']);
    // A call that another row names exactly settles that row, not the one it fits only loosely.
    const exact = tracker(`08,Mohammed Ali Hassan,2026-12-21,${WITNESS},,`, '09,Mohammed Hassan,2026-12-21,,,,');
    assert.deepEqual(state(exact, row('Mohammed Hassan', '2026-12-21', '10:00')), ['booked', 'held']);
    // A call that only shares the row's address settles nothing: two people can share an address.
    const COLS6 = 'no,customer_name_or_code,interview_date,official_email,audio_file,confirmation_form_signed,submitted_in_portal';
    const shared = parseInterviews([COLS6, `01,Dana Whitfield,2026-12-21,desk@uni.example,${WITNESS},`].join('\n'), NOW);
    const omar = { call: must(callsOf(row('Omar Al-Sabri', '2026-12-21', '10:00'))[0]), email: 'desk@uni.example' };
    assert.equal(must(settleToday(shared, [omar], NOW).slots[0]).state, 'booked');
    // The one call that day with the person's last name, spelled another way, still stands in.
    assert.deepEqual(state(tracker('01,Lina Marsh,2026-12-21,,,,'), row('Dr. L. Marsh-Quill', '2026-12-21', '10:00')), ['held']);
  });

  it('gives no sentence for a call with no time, a past call, or a row dated another day', () => {
    const t = tracker(`01,Dr. Lina Marsh,2026-12-22,${WITNESS},,`);
    const [today, tomorrow] = callsOf(row('Dr. Lina Marsh', '2026-12-21', '13:00'), row('Dr. Lina Marsh', '2026-12-22', '13:00'));
    assert.equal(recordingNote(must(today), t), null);
    assert.equal(recordingNote(must(tomorrow), t), NO_RECORDING);
    assert.equal(recordingNote({ ...must(tomorrow), status: 'past' }, t), null);
    assert.equal(recordingNote({ ...must(tomorrow), start: null, status: 'unscheduled' }, t), null);
  });
});

describe('updates: order, age, buttons and what is unread', () => {
  it('lists the feed updates newest first and leaves out what is older than 7 days', () => {
    writeFeed(HOME_COPY, {
      ...sampleFeed(NOW),
      updates: [
        { id: 'old-one', type: 'info', title: 'Old', detail: '', person: '', at: hoursAgo(24 * 8, NOW) },
        { id: 'middle-one', type: 'info', title: 'Middle', detail: '', person: '', at: hoursAgo(10, NOW) },
        { id: 'newest-one', type: 'booked', title: 'Newest', detail: '', person: '', at: hoursAgo(1, NOW), brief: '2026-12-22-whitfield-brief', link: MEET },
        { id: 'week-edge', type: 'info', title: 'Edge', detail: '', person: '', at: hoursAgo(24 * 6, NOW) },
        { id: 'no-time-one', type: 'info', title: 'No time', detail: '', person: '', at: 'sometime' },
      ],
    });
    const { updates } = buildHome(gather(NOW));
    assert.deepEqual(updates.map((u) => u.id), ['newest-one', 'middle-one', 'week-edge', 'no-time-one']);
    assert.deepEqual(must(updates[0]).action, { label: 'Open brief', kind: 'brief', target: '2026-12-22-whitfield-brief' });
    assert.equal(must(updates[3]).at, null);
  });

  it('uses the link when the brief does not exist, and no button when there is neither', () => {
    writeFeed(HOME_COPY, {
      ...sampleFeed(NOW),
      updates: [
        { id: 'with-link', type: 'info', title: 'Link', detail: '', person: '', at: hoursAgo(1, NOW), brief: 'no-such-brief', link: 'https://example.org/x' },
        { id: 'with-none', type: 'info', title: 'None', detail: '', person: '', at: hoursAgo(2, NOW) },
      ],
    });
    const { updates } = buildHome(gather(NOW));
    assert.deepEqual(must(updates[0]).action, { label: 'Open example.org', kind: 'url', target: 'https://example.org/x' });
    assert.equal(must(updates[1]).action, null);
  });

  it('counts every update as unread until they were marked as read, then only the newer ones', () => {
    writeFeed(HOME_COPY, sampleFeed(NOW)); // updates 1 hour and 30 hours old
    let home = buildHome(gather(NOW));
    assert.equal(home.updatesNew, 2);
    assert.ok(home.updates.every((u) => u.unread));
    markUpdatesSeen(new Date(NOW.getTime() - 2 * 3600_000));
    home = buildHome(gather(NOW));
    assert.deepEqual(home.updates.map((u) => [u.id, u.unread]), [['whitfield-booked', true], ['ek-replied', false]]);
    assert.equal(home.updatesNew, 1);
    assert.equal(buildOutreach(gather(NOW)).updatesNew, 1);
    markUpdatesSeen(NOW);
    assert.equal(buildHome(gather(NOW)).updatesNew, 0);
  });
});
