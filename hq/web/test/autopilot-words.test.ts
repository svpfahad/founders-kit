import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AutopilotSummary } from '../../shared/types.ts';
import { apDot, apRow, apState, apSteer, autopilotNote, pauseChoices, pauseNote, stateSentence } from '../src/lib/autopilot.ts';
import { needsLook } from '../src/lib/sources.ts';

const NOW = Date.parse('2026-12-20T12:00:00+03:00');
const paused = { until: null, askedAt: '2026-12-20T11:00:00+03:00', confirmedAt: null };
const full: AutopilotSummary = {
  enabled: true,
  paused: null,
  timetable: 'Every 30 min',
  lastRunAt: '2026-12-20T11:30:00+03:00',
  nextRunAt: '2026-12-20T12:00:00+03:00',
  lastRunText: 'Sent two.',
  late: false,
  missedRuns: 0,
  controllable: true,
  today: { due: 8, ran: 8 },
};
/** A new Mac: no task, and HQ still holds it as paused from the setup. */
const empty: AutopilotSummary = { ...full, enabled: false, task: 'none', paused, timetable: 'Not in the timetable', lastRunAt: null, nextRunAt: null, lastRunText: '', controllable: false, today: null };

test('no task yet: "not set up yet", a pointer to Home, no Pause and no "Asked"', () => {
  assert.equal(apState(empty), 'none');
  assert.equal(stateSentence(empty, NOW), 'The autopilot is not set up yet.');
  assert.equal(autopilotNote(empty, NOW), 'not set up yet');
  assert.equal(apSteer(empty), 'first-steps');
  assert.equal(pauseNote(empty), '');
  assert.deepEqual(apRow(empty, NOW), { tone: 'idle', main: 'Not set up yet', sub: '' });
});

test('a timetable HQ cannot read is neither "off" nor "not set up"', () => {
  const unread: AutopilotSummary = { ...empty, task: 'unread' };
  assert.equal(stateSentence(unread, NOW), 'HQ cannot read the autopilot’s timetable.');
  assert.equal(autopilotNote(unread, NOW), 'not known');
  assert.equal(apSteer(unread), 'why');
  assert.equal(pauseNote(unread), '');
});

test('a task that exists and is off stays "switched off", with nothing about a next run', () => {
  const off: AutopilotSummary = { ...full, enabled: false, controllable: false, paused, nextRunAt: null };
  assert.equal(stateSentence(off, NOW), 'The autopilot is off. It is switched off in the Claude app.');
  assert.equal(autopilotNote(off, NOW), 'off');
  assert.equal(apSteer(off), 'nothing');
  assert.equal(pauseNote(off), '');
  assert.equal(apRow(off, NOW).sub, 'Switched off in the Claude app.');
});

test('a task that is on and lacks the step gets the message that adds it', () => {
  assert.equal(apSteer({ ...full, controllable: false, stepMissing: true }), 'step-missing');
  assert.equal(apSteer({ ...full, controllable: false }), 'instructions-unread');
});

test('everything there: Pause, Resume and the confirmation as before', () => {
  assert.equal(apSteer(full), 'pause');
  assert.match(stateSentence(full, NOW), /^The autopilot is on\. Next run at \d\d:\d\d\.$/);
  assert.equal(apRow(full, NOW).tone, 'ok');
  const held: AutopilotSummary = { ...full, paused };
  assert.equal(apSteer(held), 'resume');
  assert.match(pauseNote(held), /^Asked \d\d:\d\d\. It confirms at its next run, \d\d:\d\d\.$/);
});

test('"Nothing yet" is no source that needs a look', () => {
  const source = { id: 'x', label: 'X', readFrom: 'x', found: '–', message: '', readAt: '' };
  assert.deepEqual((['ok', 'warn', 'error', 'none'] as const).map((state) => needsLook({ ...source, state })), [false, true, true, false]);
});

/* What a pause from HQ may not stop is never called paused, nor running as usual ---------------------- */

const alert = (text: string): AutopilotSummary['notice'] => ({ text, alert: true });
const NOT_HELD: [string, AutopilotSummary][] = [
  ['the task reads another folder', { ...full, controllable: false, stepMissing: true, notice: alert('HQ cannot pause the autopilot. Its task does not read the file in which HQ pauses it.') }],
  ['the instructions cannot be read', { ...full, controllable: false, notice: alert('HQ cannot tell if a pause works.') }],
  ['the pause file cannot be written', { ...full, notice: alert('HQ cannot write its pause file.') }],
  ['macOS closes the folder to HQ', { ...full, unread: true, notice: alert('HQ cannot read your outreach folder.') }],
];

test('a pause that may not hold: no screen says "paused", "on" or "next run", and each says what is wrong', () => {
  for (const [name, a] of NOT_HELD) {
    assert.equal(apState(a), 'unsafe', name);
    assert.equal(stateSentence(a, NOW), a.notice?.text, name);
    assert.equal(autopilotNote(a, NOW), a.unread ? 'not known' : 'HQ cannot pause it', name);
    const row = apRow(a, NOW);
    assert.deepEqual([row.tone, row.sub], ['error', a.notice?.text], name);
    for (const said of [row.main, autopilotNote(a, NOW)]) assert.doesNotMatch(said, /paused|next run|\bOn\b|as usual/i, name);
    assert.equal(apDot('unsafe'), 'state-dot is-red');
  }
  assert.deepEqual(NOT_HELD.map(([, a]) => apSteer(a)), ['step-missing', 'instructions-unread', 'pause', 'pause']);
});

test('a pause that holds is called one, whoever made it, and an autopilot that is off stays off', () => {
  const outside: AutopilotSummary = { ...full, paused: { ...paused, by: 'outside' }, notice: { text: 'The autopilot was paused outside HQ. Press Resume to go on. If the pause comes back by itself, HQ may be open on a second Mac: use only one.', alert: false } };
  assert.equal(apState(outside), 'paused');
  assert.equal(apSteer(outside), 'resume');
  assert.equal(apState({ ...full, paused, notice: alert('x') }), 'paused');
  assert.equal(apState({ ...full, enabled: false, notice: alert('x') }), 'off');
});

test('without settings the menu bar says what HQ did, not "not set up yet"', () => {
  assert.equal(autopilotNote({ ...empty, paused: null, notice: { text: 'HQ cannot read your settings, so it paused the autopilot.', alert: false } }, NOW), 'paused');
  assert.equal(autopilotNote({ ...empty, paused: null, notice: alert('HQ could not pause the autopilot. Switch its task off in the Claude app.') }, NOW), 'HQ cannot pause it');
});

test('the choice "until 07:00" names the day it really ends on, by the time in Riyadh', () => {
  const label = (at: string) => pauseChoices(Date.parse(at)).map((choice) => choice.label);
  assert.deepEqual(label('2026-12-22T23:30:00+03:00'), ['For 1 hour', 'Until 07:00, Wed 23 Dec', 'Until I resume']);
  assert.equal(label('2026-12-23T00:30:00+03:00')[1], 'Until 07:00, Wed 23 Dec', 'after midnight it is today');
  assert.equal(label('2026-12-23T06:59:59+03:00')[1], 'Until 07:00, Wed 23 Dec');
  assert.equal(label('2026-12-23T07:00:00+03:00')[1], 'Until 07:00, Thu 24 Dec');
});
