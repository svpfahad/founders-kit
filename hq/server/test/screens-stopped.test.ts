import './helpers/env.ts';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildBadge, buildHealth, buildHome, gather } from '../src/screens.ts';
import { must } from './helpers/util.ts';

// The engine check reads this when it runs, not when it is imported.
process.env.HQ_FAKE_ENGINE = 'stopped';

const NOW = new Date('2026-12-20T16:45:00Z');
const bundle = gather(NOW);

describe('with the Claude app closed', () => {
  const home = buildHome(bundle);

  it('says the engine is stopped', () => {
    assert.equal(home.engine.state, 'stopped');
    assert.equal(home.engine.claudeApp.running, false);
    assert.match(home.engine.claudeApp.detail, /^Closed\./);
    assert.equal(home.engine.chrome.running, false);
    assert.equal(home.engine.chrome.connected, false);
    assert.match(home.engine.chrome.detail, /^Closed\./);
  });

  it('puts "The engine is not running" first, with a Start engine button that cannot be ticked off', () => {
    const first = must(home.needs[0]);
    assert.equal(first.id, 'engine-stopped');
    assert.equal(first.kind, 'engine');
    assert.equal(first.title, 'The engine is not running');
    assert.equal(first.source, 'Engine');
    assert.equal(first.attention, true);
    assert.equal(first.canTick, false);
    assert.equal(first.at, null);
    assert.deepEqual(first.action, { label: 'Start engine', kind: 'start-engine', target: '' });
  });

  it('keeps what the autopilot asks next, and then the portal reminders', () => {
    assert.deepEqual(
      home.needs.map((n) => n.kind),
      ['engine', 'engine', 'do', 'portal', 'portal'],
    );
    assert.deepEqual(home.needs.slice(3).map((n) => n.id), ['portal-02', 'portal-07']);
  });

  it('does not call the autopilot late when the app that runs it is closed', () => {
    assert.equal(home.engine.autopilot.late, false);
    assert.equal(home.engine.autopilot.missedRuns, 0);
  });

  it('counts the engine need in the badge', () => {
    const badge = buildBadge(bundle);
    assert.equal(badge.engine, 'stopped');
    assert.equal(badge.needs, 5);
    assert.equal(must(badge.topNeeds[0]).id, 'engine-stopped');
  });

  it('still reads every file source without a problem', () => {
    const health = buildHealth(bundle);
    assert.equal(health.engine.state, 'stopped');
    for (const source of health.sources.filter((x) => x.id !== 'feed' && x.id !== 'calendar')) {
      assert.equal(source.state, 'ok', source.id);
    }
  });
});
