import { HOME_COPY } from './helpers/env-copy.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { APP_ACCOUNT_REL } from './helpers/paths.ts';

// Chat records and live-session files are read through readText: the private-folder guard,
// the hard-link rule and a size limit apply to them as to every other file.
const ACCOUNT = path.join(HOME_COPY, APP_ACCOUNT_REL);
const PROGRAMME = path.join(HOME_COPY, 'Desktop', 'FounderProject', 'programme');
const SESSIONS = path.join(HOME_COPY, '.claude', 'sessions');
fs.mkdirSync(PROGRAMME, { recursive: true });
fs.mkdirSync(SESSIONS, { recursive: true });

function recordJson(n: number, title: string): string {
  return JSON.stringify({
    sessionId: `local_66666666-aaaa-4bbb-8ccc-00000000000${n}`,
    cliSessionId: `76666666-aaaa-4bbb-8ccc-00000000000${n}`,
    title,
    cwd: '/usr',
    createdAt: 1,
    lastActivityAt: 2,
  });
}

// A record that is a link to a record kept in the programme folder.
fs.writeFileSync(path.join(PROGRAMME, 'secret-record.json'), recordJson(1, 'LINKED SECRET CHAT'));
fs.symlinkSync(path.join(PROGRAMME, 'secret-record.json'), path.join(ACCOUNT, 'local_66666666-aaaa-4bbb-8ccc-000000000001.json'));
// A record that is a second name of a file in the programme folder.
fs.writeFileSync(path.join(PROGRAMME, 'secret-record-2.json'), recordJson(2, 'HARD LINKED SECRET CHAT'));
fs.linkSync(path.join(PROGRAMME, 'secret-record-2.json'), path.join(ACCOUNT, 'local_66666666-aaaa-4bbb-8ccc-000000000002.json'));
// A record that is a second name of an ordinary file.
fs.writeFileSync(path.join(HOME_COPY, 'plain-record.json'), recordJson(3, 'DOUBLE NAME CHAT'));
fs.linkSync(path.join(HOME_COPY, 'plain-record.json'), path.join(ACCOUNT, 'local_66666666-aaaa-4bbb-8ccc-000000000003.json'));
// A record that is a link to an ordinary file outside the private folder is still a link to a normal single file.
fs.writeFileSync(path.join(HOME_COPY, 'plain-record-4.json'), recordJson(4, 'PLAIN LINKED CHAT'));
fs.symlinkSync(path.join(HOME_COPY, 'plain-record-4.json'), path.join(ACCOUNT, 'local_66666666-aaaa-4bbb-8ccc-000000000004.json'));
// A normal new record.
fs.writeFileSync(path.join(ACCOUNT, 'local_66666666-aaaa-4bbb-8ccc-000000000005.json'), recordJson(5, 'NEW NORMAL CHAT'));

// Live sessions: a normal one, one over 256 KB, one that links into the private folder.
fs.writeFileSync(path.join(SESSIONS, `${process.pid}.json`), JSON.stringify({ pid: process.pid, status: 'busy', name: 'Normal live', startedAt: 1 }));
fs.writeFileSync(
  path.join(SESSIONS, 'big.json'),
  JSON.stringify({ pid: process.pid, status: 'busy', name: 'Too big live', startedAt: 1, padding: ' '.repeat(300 * 1024) }),
);
fs.writeFileSync(path.join(PROGRAMME, 'secret-live.json'), JSON.stringify({ pid: process.pid, status: 'busy', name: 'Secret live', startedAt: 1 }));
fs.symlinkSync(path.join(PROGRAMME, 'secret-live.json'), path.join(SESSIONS, 'linked.json'));
fs.linkSync(path.join(PROGRAMME, 'secret-live.json'), path.join(SESSIONS, 'hard.json'));

const { readAppRecords, readLiveSessions } = await import('../src/readers/sessions.ts');

describe('chat records', () => {
  const titles = readAppRecords().map((r) => r.title);

  it('leave out a record that is a link into the private programme folder', () => {
    assert.ok(!titles.includes('LINKED SECRET CHAT'));
  });

  it('leave out a record that is a second name of a file in the private programme folder', () => {
    assert.ok(!titles.includes('HARD LINKED SECRET CHAT'));
  });

  it('leave out a record with a second name, wherever the other name is', () => {
    assert.ok(!titles.includes('DOUBLE NAME CHAT'));
  });

  it('still read a record that is a link to an ordinary single file, and a normal record', () => {
    assert.ok(titles.includes('PLAIN LINKED CHAT'));
    assert.ok(titles.includes('NEW NORMAL CHAT'));
  });

  it('still read the six records of the fixture', () => {
    assert.ok(titles.includes('Plan the interview schedule'));
    assert.equal(titles.length, 8);
  });

  it('never put the private names into any field', () => {
    assert.ok(!JSON.stringify(readAppRecords()).includes('SECRET'));
  });
});

describe('live sessions', () => {
  const live = readLiveSessions();
  const names = live.map((s) => s.name);

  it('read a normal file', () => {
    assert.ok(names.includes('Normal live'));
  });

  it('skip a file over 256 KB', () => {
    assert.ok(!names.includes('Too big live'));
  });

  it('skip a link into the private folder and a second name of a file in it', () => {
    assert.ok(!names.includes('Secret live'));
    assert.equal(live.length, 1);
  });
});
