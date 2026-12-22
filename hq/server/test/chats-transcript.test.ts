import { HOME_COPY } from './helpers/env-copy.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const { readChat } = await import('../src/chats.ts');
type Record = Parameters<typeof readChat>[0];

const PROJECTS = path.join(HOME_COPY, '.claude', 'projects');
const PROGRAMME = path.join(HOME_COPY, 'Desktop', 'FounderProject', 'programme');
const COULD_NOT = 'The messages of this chat could not be read from its transcript.';
const VIEW_ONLY = 'View only. Chats run in the Claude app.';

fs.mkdirSync(PROGRAMME, { recursive: true });

function transcriptText(id: string, word: string): string {
  const lines = [
    { type: 'user', uuid: `u-${id}`, parentUuid: null, sessionId: id, timestamp: '2026-12-20T10:00:00.000Z', cwd: '/usr', message: { role: 'user', content: `Question ${word}` } },
    { type: 'assistant', uuid: `a-${id}`, parentUuid: `u-${id}`, sessionId: id, timestamp: '2026-12-20T10:00:05.000Z', cwd: '/usr', message: { role: 'assistant', content: [{ type: 'text', text: `Answer ${word}` }] } },
  ];
  return `${lines.map((l) => JSON.stringify(l)).join('\n')}\n`;
}

function record(n: number, cwd = '/usr'): { rec: Record; id: string } {
  const id = `3${n}111111-aaaa-4bbb-8ccc-00000000000${n}`;
  return { id, rec: { id: `local_${id}`, transcriptId: id, title: `Chat ${n}`, cwd, model: '', effort: '', mode: '', createdAt: 1, lastActivityAt: 2, archived: false, taskId: '' } };
}

function plain(project: string, id: string, word: string): string {
  const dir = path.join(PROJECTS, project);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${id}.jsonl`);
  fs.writeFileSync(file, transcriptText(id, word));
  return file;
}

const texts = (detail: Awaited<ReturnType<typeof readChat>>) =>
  detail.messages.flatMap((m) => m.blocks.flatMap((b) => (b.type === 'text' ? [b.text] : [])));

describe('where HQ looks for transcripts', () => {
  it('is the fixture home, never the real one, whatever CLAUDE_CONFIG_DIR says', async () => {
    const { rec, id } = record(0);
    const decoy = path.join(HOME_COPY, 'decoy', 'projects', '-usr');
    fs.mkdirSync(decoy, { recursive: true });
    fs.writeFileSync(path.join(decoy, `${id}.jsonl`), transcriptText(id, 'DECOY'));
    process.env.CLAUDE_CONFIG_DIR = path.join(HOME_COPY, 'decoy');
    try {
      assert.deepEqual((await readChat(rec, new Map(), false)).messages, []);
      plain('-usr', id, 'zero');
      assert.deepEqual(texts(await readChat({ ...rec, id: `local_again_${id}` }, new Map(), false)), ['Question zero', 'Answer zero']);
    } finally {
      delete process.env.CLAUDE_CONFIG_DIR;
    }
  });
});

describe('readChat with a plain transcript', () => {
  it('reads the messages from the fixture home', async () => {
    const { rec, id } = record(1);
    plain('-usr', id, 'one');
    const detail = await readChat(rec, new Map(), false);
    assert.deepEqual(texts(detail), ['Question one', 'Answer one']);
    assert.equal(detail.readOnlyReason, VIEW_ONLY);
    assert.equal(detail.canWrite, false);
    assert.equal(detail.hasOlder, false);
  });

  it('says the chat can be continued when HQ can run chats', async () => {
    const { rec, id } = record(2);
    plain('-usr', id, 'two');
    const detail = await readChat(rec, new Map(), true);
    assert.equal(detail.readOnlyReason, 'This chat was started in the Claude app. Continue it here to write in it.');
    assert.equal(detail.canWrite, false);
  });

  it('reads it even when the chat is recorded in a folder that does not exist (the folder is not needed to find it)', async () => {
    const { rec, id } = record(3, '/nonexistent/folder/for/this/chat');
    plain('-usr', id, 'three');
    const detail = await readChat(rec, new Map(), false);
    assert.deepEqual(texts(detail), ['Question three', 'Answer three']);
  });

  it('gives no messages, and no complaint, for a transcript that is not there', async () => {
    const { rec } = record(4);
    const detail = await readChat(rec, new Map(), false);
    assert.deepEqual(detail.messages, []);
    assert.equal(detail.readOnlyReason, VIEW_ONLY);
  });

  it('says there is no transcript yet when the chat has no transcript id', async () => {
    const { rec } = record(5);
    const detail = await readChat({ ...rec, transcriptId: '' }, new Map(), false);
    assert.equal(detail.readOnlyReason, 'This chat has no transcript on this Mac yet.');
  });
});

describe('readChat refuses a transcript that is not a plain single file', () => {
  it('refuses a transcript that is a link', async () => {
    const { rec, id } = record(6);
    const real = path.join(HOME_COPY, 'elsewhere', `${id}.jsonl`);
    fs.mkdirSync(path.dirname(real), { recursive: true });
    fs.writeFileSync(real, transcriptText(id, 'LINKED-SECRET'));
    fs.mkdirSync(path.join(PROJECTS, '-usr'), { recursive: true });
    fs.symlinkSync(real, path.join(PROJECTS, '-usr', `${id}.jsonl`));
    const detail = await readChat(rec, new Map(), false);
    assert.deepEqual(detail.messages, []);
    assert.equal(detail.readOnlyReason, COULD_NOT);
    assert.ok(!JSON.stringify(detail).includes('LINKED-SECRET'));
  });

  it('refuses a transcript with a second name', async () => {
    const { rec, id } = record(7);
    const file = plain('-usr', id, 'HARD-SECRET');
    fs.mkdirSync(path.join(PROJECTS, '-other'), { recursive: true });
    fs.linkSync(file, path.join(PROJECTS, '-other', `${id}.jsonl`));
    const detail = await readChat(rec, new Map(), false);
    assert.deepEqual(detail.messages, []);
    assert.equal(detail.readOnlyReason, COULD_NOT);
    assert.ok(!JSON.stringify(detail).includes('HARD-SECRET'));
  });

  it('refuses a transcript that is a folder or something else that is not a file', async () => {
    const { rec, id } = record(8);
    fs.mkdirSync(path.join(PROJECTS, '-usr', `${id}.jsonl`), { recursive: true });
    const detail = await readChat(rec, new Map(), false);
    assert.equal(detail.readOnlyReason, COULD_NOT);
    assert.deepEqual(detail.messages, []);
  });

  it('refuses a transcript that resolves into the private programme folder, through a linked project folder', async () => {
    const { rec, id } = record(9);
    fs.writeFileSync(path.join(PROGRAMME, `${id}.jsonl`), transcriptText(id, 'PROGRAMME-SECRET'));
    fs.symlinkSync(PROGRAMME, path.join(PROJECTS, '-evil'));
    const detail = await readChat(rec, new Map(), false);
    assert.deepEqual(detail.messages, []);
    assert.equal(detail.readOnlyReason, COULD_NOT);
    assert.ok(!JSON.stringify(detail).includes('PROGRAMME-SECRET'));
  });

  it('refuses when any one of several places holds a bad copy, though another is fine', async () => {
    const { rec, id } = record(1);
    const id2 = id.replace(/^3/, '4');
    plain('-good', id2, 'fine');
    fs.mkdirSync(path.join(PROJECTS, '-bad'), { recursive: true });
    fs.symlinkSync(path.join(PROJECTS, '-good', `${id2}.jsonl`), path.join(PROJECTS, '-bad', `${id2}.jsonl`));
    const detail = await readChat({ ...rec, id: `local_${id2}`, transcriptId: id2 }, new Map(), false);
    assert.deepEqual(detail.messages, []);
    assert.equal(detail.readOnlyReason, COULD_NOT);
  });

  it('refuses a transcript reached through a project folder that links out of the projects folder', async () => {
    const { rec, id } = record(3);
    const id2 = id.replace(/^3/, '5');
    const outside = path.join(HOME_COPY, 'outside-projects');
    fs.mkdirSync(outside, { recursive: true });
    fs.writeFileSync(path.join(outside, `${id2}.jsonl`), transcriptText(id2, 'OUTSIDE-SECRET'));
    fs.symlinkSync(outside, path.join(PROJECTS, '-out'));
    const detail = await readChat({ ...rec, id: `local_${id2}`, transcriptId: id2 }, new Map(), false);
    assert.deepEqual(detail.messages, []);
    assert.equal(detail.readOnlyReason, COULD_NOT);
    assert.ok(!JSON.stringify(detail).includes('OUTSIDE-SECRET'));
  });

  it('reads nothing for an id that is not a UUID, though a file is named so', async () => {
    const { rec } = record(4);
    plain('-usr', 'not-a-session-id', 'NAMED-SECRET');
    const detail = await readChat({ ...rec, id: 'local_not_uuid', transcriptId: 'not-a-session-id' }, new Map(), false);
    assert.deepEqual(detail.messages, []);
  });

  it('is not fooled by a transcript id that names a path', async () => {
    const { rec } = record(2);
    for (const transcriptId of ['../../etc/passwd', '..', 'a/b', '%2e%2e%2f', 'short']) {
      const detail = await readChat({ ...rec, id: `local_x${transcriptId.length}`, transcriptId }, new Map(), false);
      assert.deepEqual(detail.messages, []);
      assert.ok(/no transcript|could not be read/.test(detail.readOnlyReason), transcriptId);
    }
  });
});
