import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AutopilotSummary } from '../../shared/types.ts';
import { apSteer, autopilotNote, stateSentence } from '../src/lib/autopilot.ts';
import { noScriptYet } from '../src/lib/script.ts';

const NOW = Date.parse('2026-12-20T12:00:00+03:00');
const held: AutopilotSummary = {
  enabled: true,
  paused: { until: null, askedAt: '2026-12-20T11:00:00+03:00', confirmedAt: null },
  startFirst: true,
  timetable: 'Every 30 min',
  lastRunAt: null,
  nextRunAt: null,
  lastRunText: '',
  late: false,
  missedRuns: 0,
  controllable: true,
  today: null,
};

test('never started: a pointer to Home, no "Resume", and no "until you resume"', () => {
  assert.equal(apSteer(held), 'first-steps');
  assert.equal(stateSentence(held, NOW), 'The autopilot is paused until you press “Start sending”.');
  assert.equal(autopilotNote(held, NOW), 'paused until you press “Start sending”');
  assert.equal(apSteer({ ...held, startFirst: false }), 'resume');
});

test('where a call has no script, and more when it is less than a day away', () => {
  const soon = 'No script yet. Send the autopilot a note, or use interview-guide.md.';
  assert.equal(noScriptYet('2026-12-21T11:59:00+03:00', NOW), soon);
  assert.equal(noScriptYet('2026-12-20T11:00:00+03:00', NOW), soon);
  assert.equal(noScriptYet('2026-12-21T12:00:00+03:00', NOW), 'No script yet');
  assert.equal(noScriptYet(null, NOW), 'No script yet');
});
