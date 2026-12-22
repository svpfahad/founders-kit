import { HOME_COPY } from './helpers/env-copy.ts';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { chatList, readAppRecords, readLiveSessions, runningNow } from '../src/readers/sessions.ts';
import { autopilotSummary, buildHome, gather } from '../src/screens.ts';
import { local, must } from './helpers/util.ts';

const sessionsDir = path.join(HOME_COPY, '.claude', 'sessions');
const CHAT_1 = 'local_11111111-aaaa-4bbb-8ccc-000000000001';
const CHAT_2 = 'local_11111111-aaaa-4bbb-8ccc-000000000002';
const TASK_RUN = 'local_11111111-aaaa-4bbb-8ccc-000000000005';

function session(file: string, fields: Record<string, unknown>): void {
  fs.mkdirSync(sessionsDir, { recursive: true });
  fs.writeFileSync(path.join(sessionsDir, file), JSON.stringify(fields));
}

describe('readLiveSessions: no folder yet', () => {
  it('gives an empty list when ~/.claude/sessions is not there', () => {
    assert.deepEqual(readLiveSessions(), []);
  });
});

describe('readLiveSessions', () => {
  let child: ChildProcess;

  before(() => {
    child = spawn('sleep', ['60'], { stdio: 'ignore' });
    const childPid = must(child.pid);
    session(`${process.pid}.json`, {
      pid: process.pid,
      status: 'busy',
      name: 'Fix the importer',
      sessionId: '21111111-aaaa-4bbb-8ccc-000000000001',
      hostSessionId: CHAT_1,
      cwd: '/usr',
      startedAt: 1797000000000,
      statusUpdatedAt: 1797830000000,
    });
    session(`${childPid}.json`, {
      pid: childPid,
      status: 'waiting_for_approval',
      name: 'Needs an answer',
      sessionId: 'x-1',
      hostSessionId: CHAT_2,
      cwd: '/etc',
      startedAt: 1797000000000,
      statusUpdatedAt: 1797820000000,
    });
    // A session that is not alive, and pids that must never count.
    session('99999999.json', { pid: 99999999, status: 'busy', name: 'Gone', hostSessionId: CHAT_1, startedAt: 1 });
    session('one.json', { pid: 1, status: 'busy', name: 'Init', startedAt: 1 });
    session('zero.json', { pid: 0, status: 'busy', name: 'Zero', startedAt: 1 });
    session('negative.json', { pid: -5, status: 'busy', name: 'Negative', startedAt: 1 });
    session('text-pid.json', { pid: String(process.pid), status: 'busy', name: 'Text', startedAt: 1 });
    session('fraction.json', { pid: 12.5, status: 'busy', name: 'Fraction', startedAt: 1 });
    fs.writeFileSync(path.join(sessionsDir, 'broken.json'), '{ not json');
    fs.writeFileSync(path.join(sessionsDir, 'notes.txt'), JSON.stringify({ pid: process.pid, status: 'busy' }));
    fs.mkdirSync(path.join(sessionsDir, 'folder.json'));
  });

  after(() => {
    child.kill();
  });

  it('lists the sessions whose process is alive and nothing else', () => {
    const live = readLiveSessions();
    assert.deepEqual(live.map((s) => s.pid).sort(), [process.pid, must(child.pid)].sort());
  });

  it('reads the fields of a session', () => {
    const s = must(readLiveSessions().find((x) => x.pid === process.pid));
    assert.equal(s.hostId, CHAT_1);
    assert.equal(s.transcriptId, '21111111-aaaa-4bbb-8ccc-000000000001');
    assert.equal(s.name, 'Fix the importer');
    assert.equal(s.cwd, '/usr');
    assert.equal(s.state, 'working');
    assert.equal(s.since, 1797830000000);
  });

  it('reads "waiting_for_approval" as waiting', () => {
    assert.equal(must(readLiveSessions().find((x) => x.pid === child.pid)).state, 'waiting');
  });

  it('maps each status word to a state', () => {
    const words: Array<[string, string]> = [
      ['busy', 'working'],
      ['working', 'working'],
      ['running', 'working'],
      ['BUSY', 'working'],
      ['waiting', 'waiting'],
      ['needs_permission', 'waiting'],
      ['awaiting input', 'waiting'],
      ['blocked', 'waiting'],
      ['idle', 'idle'],
      ['', 'idle'],
      ['something new', 'idle'],
    ];
    // Several files may carry the same pid, so one living process can stand for each word.
    words.forEach(([status], i) => session(`word-${i}.json`, { pid: process.pid, status, name: `w${i}`, startedAt: 1 }));
    const live = readLiveSessions();
    words.forEach(([, state], i) => {
      assert.equal(must(live.find((s) => s.name === `w${i}`), `w${i}`).state, state, words[i]?.[0]);
    });
  });

  it('uses the time of the last status change, or the start time when there is none', () => {
    session('since-a.json', { pid: process.pid, status: 'idle', name: 'since-a', statusUpdatedAt: 5, startedAt: 9 });
    session('since-b.json', { pid: process.pid, status: 'idle', name: 'since-b', updatedAt: 7, startedAt: 9 });
    session('since-c.json', { pid: process.pid, status: 'idle', name: 'since-c', startedAt: 9 });
    const live = readLiveSessions();
    assert.equal(must(live.find((s) => s.name === 'since-a')).since, 5);
    assert.equal(must(live.find((s) => s.name === 'since-b')).since, 7);
    assert.equal(must(live.find((s) => s.name === 'since-c')).since, 9);
  });
});

describe('readAppRecords', () => {
  const records = readAppRecords();
  const record = (n: number) => must(records.find((r) => r.id.endsWith(`00000000000${n}`)), `chat ${n}`);

  it('reads the chat records and skips broken JSON and a session id that does not start with local_', () => {
    assert.equal(records.length, 6);
    assert.ok(!records.some((r) => r.title === 'Wrong id'));
  });

  it('reads the fields', () => {
    const r = record(1);
    assert.equal(r.id, CHAT_1);
    assert.equal(r.transcriptId, '21111111-aaaa-4bbb-8ccc-000000000001');
    assert.equal(r.title, 'Plan the interview schedule');
    assert.equal(r.cwd, '/usr');
    assert.equal(r.model, 'claude-opus-5');
    assert.equal(r.effort, 'high');
    assert.equal(r.mode, 'default');
    assert.equal(r.createdAt, 1797000000000);
    assert.equal(r.lastActivityAt, 1797836000000);
    assert.equal(r.archived, false);
    assert.equal(r.taskId, '');
  });

  it('reads the archived flag and the scheduled task of a run', () => {
    assert.equal(record(4).archived, true);
    assert.equal(record(5).taskId, 'stage02-autopilot');
    assert.equal(record(6).taskId, 'stage02-autopilot');
  });

  it('squeezes white space in a title', () => {
    assert.equal(record(2).title, 'Fix the CSV importer');
  });
});

describe('chatList and runningNow with open sessions', () => {
  const records = readAppRecords();
  const live = [
    { pid: 111, hostId: CHAT_2, transcriptId: 't2', name: 'Fix the importer', cwd: '/etc', state: 'working' as const, since: 1797830000000 },
    { pid: 222, hostId: CHAT_1, transcriptId: 't1', name: '', cwd: '/usr', state: 'waiting' as const, since: 1797820000000 },
    { pid: 333, hostId: '', transcriptId: 't3', name: 'Session from a terminal', cwd: '/usr/local/src', state: 'idle' as const, since: 1797810000000 },
  ];

  it('puts waiting chats first, then working, then idle, and the newest first among equals', () => {
    const list = chatList(records, live);
    assert.deepEqual(
      list.map((c) => [c.title, c.state]),
      [
        ['Plan the interview schedule', 'waiting'],
        ['Fix the CSV importer', 'working'],
        ['Throwaway experiment', 'idle'],
      ],
    );
  });

  it('does not list task runs or archived chats', () => {
    const titles = chatList(records, live).map((c) => c.title);
    assert.ok(!titles.includes('Old archived chat'));
    assert.ok(!titles.includes('Outreach autopilot run'));
  });

  it('lists what is open: waiting first, then working, then idle', () => {
    const items = runningNow(records, live);
    assert.deepEqual(
      items.map((i) => [i.id, i.state]),
      [
        ['222', 'waiting'],
        ['111', 'working'],
        ['333', 'idle'],
      ],
    );
  });

  it('names an open session by its chat, by its own name, or as untitled, and says what it does', () => {
    const items = runningNow(records, live);
    const byId = Object.fromEntries(items.map((i) => [i.id, i]));
    assert.equal(must(byId['222']).title, 'Plan the interview schedule');
    assert.equal(must(byId['222']).detail, 'Waiting for you · usr');
    assert.equal(must(byId['222']).chatId, CHAT_1);
    assert.equal(must(byId['111']).detail, 'Working · etc');
    assert.equal(must(byId['333']).title, 'Session from a terminal');
    assert.equal(must(byId['333']).chatId, null);
    assert.equal(must(byId['333']).detail, 'Open, idle · src');
    assert.equal(new Date(must(must(byId['222']).since)).getTime(), 1797820000000);
    const untitled = runningNow([], [{ ...must(live[2]), name: '' }]);
    assert.equal(must(untitled[0]).title, 'Untitled chat');
  });
});

describe('the autopilot while a run is open', () => {
  // Two days after the last run: without an open run the autopilot would be late.
  const lateNow = local(2026, 12, 22, 12, 8);

  it('is late when no run is open', () => {
    assert.equal(autopilotSummary(gather(lateNow)).late, true);
  });

  it('is not late, and says it is working, while a run it started is busy', () => {
    session('run.json', { pid: process.pid, status: 'busy', name: 'Autopilot run', hostSessionId: TASK_RUN, startedAt: 1, statusUpdatedAt: 2 });
    const b = gather(lateNow);
    const a = autopilotSummary(b);
    assert.equal(a.late, false);
    assert.equal(a.missedRuns, 0);
    assert.match(a.lastRunText, /^Working now\. Latest entry, \d\d:\d\d: /);
    assert.equal(buildHome(b).engine.state, 'running');
    assert.ok(!buildHome(b).needs.some((n) => n.id === 'engine-late'));
  });

  it('shows the open run in the running list', () => {
    const running = buildHome(gather(lateNow)).running;
    assert.ok(running.some((r) => r.state === 'working'));
  });
});
