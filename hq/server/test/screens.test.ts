import './helpers/env.ts';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { VERSION } from '../src/config.ts';
import { DEFAULT_SETTINGS } from '../src/db.ts';
import { nextRun, parseCron } from '../src/lib/cron.ts';
import { riyadhClock, toIso } from '../src/lib/time.ts';
import {
  allNeeds,
  buildBadge,
  buildChats,
  buildHealth,
  buildHome,
  buildOutreach,
  buildTasks,
  engineSummary,
  gather,
} from '../src/screens.ts';
import { local, must } from './helpers/util.ts';

const NOW = new Date('2026-12-20T16:45:00Z'); // 19:45 in Riyadh
const bundle = gather(NOW);
const instant = (iso: string | null) => new Date(must(iso)).toISOString();
const clock = riyadhClock;

describe('buildHome', () => {
  const home = buildHome(bundle);

  it('carries the time it was built', () => {
    assert.equal(home.now, toIso(NOW));
  });

  it('names the next call that has not ended', () => {
    assert.equal(home.nextUp?.person, 'Prof. Dana Whitfield');
    assert.equal(home.nextUp?.status, 'upcoming');
  });

  it('lists the calls that have not ended, soonest first', () => {
    assert.deepEqual(
      home.calls.map((c) => c.person),
      ['Prof. Dana Whitfield', 'Dr. Chidi Okafor', 'Dr. Priya Raman', 'Prof. Jonas Ek', 'Mr. Pavel Horak', 'Ms. Ines Duarte'],
    );
    for (const call of home.calls) assert.equal(call.status, 'upcoming');
  });

  it('counts the interviews', () => {
    const p = home.interviews;
    assert.equal(p.target, 15);
    assert.equal(p.submitted, 1);
    assert.equal(p.held, 2);
    assert.equal(p.booked, 5);
    assert.equal(p.toBook, 7);
    assert.equal(p.daysLeft, 28);
    assert.equal(p.perDay, 0.4);
    assert.equal(p.slots.length, 15);
  });

  it('says first that HQ cannot pause a task that does not read its file, then what the autopilot asks, then the portal reminders', () => {
    // With no feed, the notes of 20 Dec are read as the autopilot's own words. The one request in them is a
    // chore even though it says "say yes": a Yes or No button is offered only for a question of the feed.
    assert.deepEqual(
      home.needs.map((n) => n.kind),
      ['engine', 'do', 'portal', 'portal'],
    );
    const pause = must(home.needs[0]);
    assert.deepEqual(
      [pause.id, pause.title, pause.canTick, pause.action],
      ['pause-not-read', 'HQ cannot pause the autopilot', false, { label: 'Open Outreach', kind: 'screen', target: 'outreach' }],
    );
    assert.equal(pause.detail, 'Its task does not read the file in which HQ pauses it. Update its instructions, or switch the task off in the Claude app.');
    assert.deepEqual(home.engine.autopilot.notice, { text: `${pause.title}. ${pause.detail}`, alert: true });
    assert.deepEqual(
      home.needs.slice(2).map((n) => n.id),
      ['portal-02', 'portal-07'],
    );
  });

  it('asks only for what the founder has to do personally: every need asks for attention', () => {
    for (const need of home.needs) assert.equal(need.attention, true);
    assert.ok(!home.needs.some((n) => /Booked|Changed|Brief ready|Warm lead/.test(n.title)));
  });

  it('does not make a need of an old entry: a 10 Dec note, or the entries below it that have no date', () => {
    assert.ok(!home.needs.some((n) => /list of questions|Old leftover|LinkedIn search/.test(n.title)));
    assert.ok(!home.updates.some((n) => /list of questions|Old leftover|LinkedIn search/.test(n.title)));
  });

  it('leaves out the "(done …)" entry', () => {
    assert.ok(!home.needs.some((n) => /Tomas Varga was messaged on WhatsApp/.test(n.title)));
    assert.ok(!home.updates.some((n) => /Tomas Varga was messaged on WhatsApp/.test(n.title)));
  });

  it('shows a request to say yes without answer buttons while there is no feed: the founder ticks it off or sends a note', () => {
    const okafor = must(home.needs.find((n) => n.kind === 'do'));
    assert.match(okafor.title, /^Dr\. Okafor messaged on LinkedIn about a different time/);
    assert.ok(okafor.title.length <= 80);
    assert.match(okafor.detail, /say yes or no\.$/);
    assert.deepEqual(okafor.answers, []);
    assert.equal(okafor.action, null);
    assert.equal(okafor.source, 'Autopilot');
    assert.equal(okafor.canTick, true);
    assert.equal(okafor.due, null);
    assert.equal(okafor.second, null);
  });

  it('describes the portal reminders from the tracker', () => {
    const p2 = must(home.needs.find((n) => n.id === 'portal-02'));
    assert.equal(p2.title, 'Submit the Ms. Amara Nwosu interview in the portal');
    assert.equal(p2.source, 'Portal');
    assert.equal(p2.canTick, true);
    assert.equal(p2.at, null);
    assert.equal(p2.detail, 'Interviewed Wed 5 Nov. The autopilot has not managed to submit it, and the portal does not show it as submitted.');
    assert.deepEqual(p2.action, { label: 'Open portal', kind: 'url', target: 'https://portal.example.com/interviews' });
    assert.deepEqual(p2.answers, []);
    const p7 = must(home.needs.find((n) => n.id === 'portal-07'));
    assert.equal(p7.title, 'Submit the Dr. Samir Haddad interview in the portal');
    assert.equal(p7.detail, 'Interviewed Wed 12 Nov. The autopilot has not managed to submit it, and the portal does not show it as submitted.');
  });

  it('turns the other recent entries into updates, newest first, with the right kinds', () => {
    assert.deepEqual(
      home.updates.map((u) => u.kind),
      ['booked', 'changed', 'reply', 'info', 'info', 'brief'],
    );
    assert.ok(home.updates.every((u) => u.at === null || new Date(u.at).getTime() <= NOW.getTime()));
    assert.equal(home.updatesNew, 6, 'nothing was marked as read');
    assert.ok(home.updates.every((u) => u.unread));
  });

  it('gives an update a button only when it has a brief or a link', () => {
    const byKind = (kind: string) => must(home.updates.find((u) => u.kind === kind));
    assert.deepEqual(byKind('booked').action, { label: 'Open Meet', kind: 'url', target: 'https://meet.google.com/abc-defg-hij' });
    assert.deepEqual(byKind('brief').action, { label: 'Open brief', kind: 'brief', target: '2026-12-22-whitfield-brief' });
    assert.equal(byKind('changed').action, null);
    assert.equal(byKind('reply').action, null);
  });

  it('says the lists come from the notes, because there is no feed', () => {
    assert.deepEqual(home.feed, {
      source: 'notes',
      updatedAt: null,
      problem: "No feed yet. Needs and updates are worked out from the autopilot's notes.",
    });
  });

  it('has the calendar status and no events of the day when there is no calendar', () => {
    assert.deepEqual(home.today, []);
    assert.equal(home.calendar.events, 0);
    assert.ok(['waiting', 'off'].includes(home.calendar.state));
  });

  it('lets the founder tick off autopilot entries and carries the autopilot as the source', () => {
    for (const need of home.needs.filter((n) => n.source === 'Autopilot')) assert.equal(need.canTick, true);
    assert.equal(home.needs.filter((n) => n.source === 'Autopilot').length, 1);
  });

  it('gives every need a distinct id', () => {
    const ids = home.needs.map((n) => n.id);
    assert.equal(new Set(ids).size, ids.length);
  });

  it('has nothing running when no session is open', () => {
    assert.deepEqual(home.running, []);
  });

  it('says the engine is running', () => {
    assert.equal(home.engine.state, 'running');
    assert.equal(home.engine.claudeApp.running, true);
    assert.equal(home.engine.chrome.connected, true);
    assert.deepEqual(home.engine.usage, { fiveHour: 42, sevenDay: 36, at: home.engine.usage.at });
    assert.ok(home.engine.usage.at && !Number.isNaN(new Date(home.engine.usage.at).getTime()));
  });

  it('describes the autopilot', () => {
    const a = home.engine.autopilot;
    assert.equal(a.enabled, true);
    assert.equal(a.paused, null);
    assert.equal(a.timetable, 'Every 15 min, 07:00 to 22:45');
    assert.equal(instant(a.lastRunAt), '2026-12-20T16:30:00.000Z');
    assert.equal(a.late, false);
    assert.equal(a.missedRuns, 0);
    assert.equal(a.controllable, false);
    const expectedNext = must(nextRun(must(parseCron('*/15 7-22 * * *')), NOW));
    assert.equal(a.nextRunAt, toIso(expectedNext));
  });

  it('says in the last-run line that the newest log entry is older than the last run', () => {
    const entryTime = clock(new Date('2026-12-20T15:45:00Z'));
    assert.equal(
      home.engine.autopilot.lastRunText,
      `Nothing new logged. Latest entry, ${entryTime}: LinkedIn: Dr. Okafor agreed to a call.`,
    );
  });
});

describe('buildHome: an autopilot that is late', () => {
  // Two days after the last run, ten minutes after a quarter hour: many runs were missed.
  const lateNow = local(2026, 12, 22, 12, 8);
  const late = gather(lateNow);
  const home = buildHome(late);

  it('puts "the autopilot missed N runs" first', () => {
    const first = must(home.needs[0]);
    assert.equal(first.id, 'engine-late');
    assert.equal(first.kind, 'engine');
    assert.match(first.title, /^The autopilot missed \d+ runs$/);
    assert.equal(first.attention, true);
    assert.equal(first.canTick, false);
    assert.deepEqual(first.action, { label: 'Open Health', kind: 'screen', target: 'health' });
  });

  it('sets the engine to late, with the number of missed runs', () => {
    assert.equal(home.engine.state, 'late');
    assert.equal(home.engine.autopilot.late, true);
    assert.ok(home.engine.autopilot.missedRuns >= 3);
    assert.equal(first(home).title, `The autopilot missed ${home.engine.autopilot.missedRuns} runs`);
  });

  it('is not late soon after a run was due', () => {
    // 12:03 is within five minutes of the 12:00 slot, so the autopilot is not called late yet.
    const soon = engineSummary(gather(local(2026, 12, 22, 12, 3)));
    assert.equal(soon.autopilot.late, false);
    assert.equal(soon.state, 'running');
  });
});

function first(home: ReturnType<typeof buildHome>) {
  return must(home.needs[0]);
}

describe('buildOutreach', () => {
  const out = buildOutreach(bundle);

  it('has the three channels in order', () => {
    assert.deepEqual(
      out.channels.map((c) => [c.id, c.label]),
      [
        ['linkedin', 'LinkedIn'],
        ['email', 'Email'],
        ['whatsapp', 'WhatsApp'],
      ],
    );
  });

  it('carries the counts of each channel', () => {
    const [li, em, wa] = out.channels.map((c) => [c.sent, c.answered, c.bounced, c.queued]);
    assert.deepEqual(li, [12, 7, 0, 3]);
    assert.deepEqual(em, [5, 2, 3, 3]);
    assert.deepEqual(wa, [7, 2, 0, 0]);
  });

  it('shows the time of the last send, with an offset', () => {
    assert.equal(instant(must(out.channels[0]).lastSentAt), '2026-11-10T09:30:00.000Z');
    assert.equal(instant(must(out.channels[1]).lastSentAt), '2026-11-10T11:30:00.000Z');
    assert.equal(instant(must(out.channels[2]).lastSentAt), '2026-11-10T10:00:00.000Z');
  });

  it('shows the sending switches as on and not waiting for the autopilot', () => {
    for (const channel of out.channels) assert.deepEqual(channel.sending, { on: true, pending: false });
  });

  it('says what is waiting to send, and warns on the channel the newest run says is blocked', () => {
    const [li, em, wa] = out.channels;
    assert.equal(must(li).note, '3 waiting to send');
    assert.equal(must(li).warn, false);
    assert.equal(must(em).note, 'Gmail was signed out at 18:50.');
    assert.equal(must(em).warn, true);
    assert.equal(must(wa).note, 'Nothing waiting to send');
    assert.equal(must(wa).warn, false);
  });

  it('lists what the founder has to do (asks), oldest first, and the updates', () => {
    assert.deepEqual(
      out.asks.map((n) => n.kind),
      ['do', 'portal', 'portal'],
    );
    assert.equal(out.updates.length, 6);
    assert.equal(out.updatesNew, 6);
    assert.equal(out.feed.source, 'notes');
  });

  it('keeps every note of the autopilot that is not done, newest first, as written', () => {
    assert.equal(out.notes.length, 10);
    assert.equal(instant(must(out.notes[0]).at), '2026-12-20T16:00:00.000Z');
    assert.match(must(out.notes[0]).text, /^20 Dec 19:00: BOOKED Prof\. Dana Whitfield/);
    assert.ok(out.notes.some((n) => n.at === null && /Old leftover/.test(n.text)), 'old and undated entries are here too');
    assert.ok(!out.notes.some((n) => /Tomas Varga was messaged/.test(n.text)));
  });

  it('lists the first things to do', () => {
    assert.deepEqual(
      out.doFirst.map((d) => [d.done, d.text]),
      [
        [true, 'Reply to Prof. Whitfield about the call time'],
        [false, "Check the new Meet link for Dr. Okafor's call"],
      ],
    );
  });

  it('lists the run log, newest first, without the internal time field', () => {
    assert.equal(out.runCount, 7);
    assert.equal(out.runs.length, 7);
    assert.equal(instant(must(out.runs[0]).at), '2026-12-20T15:45:00.000Z');
    for (const run of out.runs) assert.ok(!('when' in run));
    assert.deepEqual(Object.keys(must(out.runs[0])).sort(), ['at', 'details', 'flag', 'id', 'kind', 'text']);
  });

  it('lists every booking and the standing facts', () => {
    assert.equal(out.calls.length, 10);
    assert.deepEqual(
      out.calls.map((c) => c.status),
      ['upcoming', 'upcoming', 'upcoming', 'upcoming', 'upcoming', 'upcoming', 'unscheduled', 'unscheduled', 'unscheduled', 'past'],
    );
    assert.equal(out.rules.length, 4);
    assert.deepEqual(out.pendingNotes, []);
  });

  it('has the interview progress and the autopilot', () => {
    assert.equal(out.interviews.submitted, 1);
    assert.equal(out.autopilot.enabled, true);
    assert.equal(out.now, toIso(NOW));
  });

  it('caps the run log at 40 lines and counts all', () => {
    // The cap is in buildOutreach, which slices the parsed runs: give it a bundle with 45 runs.
    const big = { ...bundle, state: { ...bundle.state, runs: Array.from({ length: 45 }, (_, i) => ({ ...must(bundle.state.runs[0]), id: `r${i}` })) } };
    const o = buildOutreach(big);
    assert.equal(o.runs.length, 40);
    assert.equal(o.runCount, 45);
  });
});

describe('buildTasks', () => {
  const tasks = buildTasks(bundle);

  it('puts switched-on tasks first, then the most recent run, then the name', () => {
    assert.deepEqual(
      tasks.tasks.map((t) => t.id),
      ['stage02-autopilot', 'manual-only', 'morning-list', 'march-reminder', 'sunthu-checks'],
    );
  });

  it('describes a task as the contract says', () => {
    const t = must(tasks.tasks.find((x) => x.id === 'stage02-autopilot'));
    assert.deepEqual(Object.keys(t).sort(), [
      'cron',
      'enabled',
      'folder',
      'id',
      'lastRunAt',
      'mode',
      'model',
      'name',
      'nextRunAt',
      'pausable',
      'paused',
      'summary',
      'timetable',
    ]);
    assert.equal(t.summary, 'Runs the customer-discovery outreach on a timetable.');
    assert.equal(t.pausable, false, 'the fixture instructions do not have the control step');
    assert.equal(t.paused, null);
  });

});

describe('buildHealth', () => {
  const health = buildHealth(bundle);
  const expected = [
    'state',
    'briefs',
    'bookings',
    'tracker',
    'outreach-log',
    'linkedin-daily',
    'send-queue',
    'sent-log',
    'email-daily',
    'whatsapp-log',
    'prospects',
    'tasks',
    'chats',
    'live',
    'usage',
  ];

  it('lists a source for each file HQ reads, and every one but the feed and the calendar is ok for the intact fixture', () => {
    const ids = health.sources.map((s) => s.id);
    for (const id of [...expected, 'feed', 'calendar']) assert.ok(ids.includes(id), `missing source ${id}`);
    for (const source of health.sources.filter((s) => s.id !== 'feed' && s.id !== 'calendar')) {
      assert.equal(source.state, 'ok', `${source.id}: ${source.message}`);
    }
  });

  it('warns about the feed and the calendar, which the fixture does not have', () => {
    const feed = must(health.sources.find((s) => s.id === 'feed'));
    assert.equal(feed.state, 'warn');
    assert.equal(feed.label, 'Autopilot feed');
    assert.equal(feed.readFrom, 'dashboard-feed.json');
    assert.equal(feed.message, "No feed yet. Needs and updates are worked out from the autopilot's notes.");
    const calendar = must(health.sources.find((s) => s.id === 'calendar'));
    assert.equal(calendar.state, 'warn');
    assert.equal(calendar.readFrom, 'Calendar on this Mac');
    assert.deepEqual(health.calendar, { state: calendar.message.startsWith('HQ') ? 'waiting' : 'off', message: calendar.message, events: 0, readAt: null });
  });

  it('says what each source found, in plain words', () => {
    const byId = Object.fromEntries(health.sources.map((s) => [s.id, s]));
    assert.equal(must(byId.state).found, '10 waiting items, 7 runs');
    assert.equal(must(byId.briefs).found, '4 briefs');
    assert.equal(must(byId.bookings).found, '10 calls, 6 to come');
    assert.equal(must(byId.tracker).found, '15 slots, 1 submitted');
    assert.equal(must(byId.tasks).found, '5 tasks, 2 on');
    assert.equal(must(byId.chats).found, '3 chats, 3 task runs and archived chats');
    assert.equal(must(byId.live).found, '0 open, 0 working');
    assert.equal(must(byId.usage).found, '5-hour 42%, 7-day 36%');
  });

  it('says when each source was read', () => {
    for (const source of health.sources.filter((s) => s.id !== 'feed' && s.id !== 'calendar')) {
      assert.equal(source.message, `Read at ${clock(NOW)}`);
      assert.equal(source.readAt, toIso(NOW));
    }
  });

  it('has the engine, the default settings and the version', () => {
    assert.equal(health.engine.state, 'running');
    assert.deepEqual(health.settings, DEFAULT_SETTINGS);
    assert.equal(health.version, VERSION);
    assert.equal(VERSION, '0.2.0');
    assert.equal(health.now, toIso(NOW));
  });
});

describe('buildChats', () => {
  const chats = buildChats(bundle, { run: false, reason: 'because' });

  it('lists chats a person started, newest first, and leaves out task runs and archived chats', () => {
    assert.deepEqual(
      chats.chats.map((c) => c.title),
      ['Plan the interview schedule', 'Throwaway experiment', 'Fix the CSV importer'],
    );
  });

  it('describes a chat as the contract says', () => {
    const c = must(chats.chats[0]);
    assert.equal(c.id, 'local_11111111-aaaa-4bbb-8ccc-000000000001');
    assert.equal(c.folder, '/usr');
    assert.equal(c.project, 'usr');
    assert.equal(c.state, 'idle');
    assert.equal(c.origin, 'app');
    assert.equal(c.model, 'Opus');
    assert.equal(c.effort, 'high');
    assert.equal(c.mode, 'default');
    assert.equal(c.archived, false);
    assert.equal(instant(c.lastActivityAt), new Date(1797836000000).toISOString());
    assert.equal(must(chats.chats[2]).model, 'Sonnet');
  });

  it('passes on whether chats can be run', () => {
    assert.deepEqual(chats.can, { run: false, reason: 'because' });
  });

  it('offers folders that exist, newest first, and not throwaway or archived or task-run folders', () => {
    assert.deepEqual(
      chats.folders.map((f) => f.path),
      ['/usr', '/etc'],
    );
    assert.deepEqual(chats.folders[0], { path: '/usr', label: 'usr', mode: 'ask', model: 'sonnet', effort: 'high' });
  });
});

describe('buildBadge', () => {
  const badge = buildBadge(bundle);

  it('counts every need and gives the first four', () => {
    assert.equal(badge.needs, 4);
    assert.deepEqual(
      badge.topNeeds.map((n) => n.id),
      ['pause-not-read', must(bundle.state.waiting.find((w) => w.kind === 'ask' && w.at)).id, 'portal-02', 'portal-07'],
    );
  });

  it('has the next call, the autopilot, the engine and the settings', () => {
    assert.equal(badge.nextCall?.person, 'Prof. Dana Whitfield');
    assert.equal(badge.engine, 'running');
    assert.equal(badge.autopilot.enabled, true);
    assert.deepEqual(badge.settings, DEFAULT_SETTINGS);
    assert.equal(badge.now, toIso(NOW));
  });
});

describe('allNeeds', () => {
  it('has no word about the engine while it runs', () => {
    const needs = allNeeds(bundle, engineSummary(bundle));
    assert.ok(!needs.some((n) => n.id.startsWith('engine-')));
  });
});
