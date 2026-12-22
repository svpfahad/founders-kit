// HQ's own transcript reader, on made-up transcripts. The expected messages are the ones the
// Claude Agent SDK's getSessionMessages gave for the same lines, before HQ stopped using it.
import { HOME_COPY } from './helpers/env-copy.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const { conversation, readEntries } = await import('../src/readers/transcript.ts');

let clock = 0;
const at = (second = clock++): string => new Date(Date.UTC(2026, 11, 20, 10, 0, second)).toISOString();
type Line = Record<string, unknown>;
const user = (uuid: string, parentUuid: string | null, content: unknown = `q ${uuid}`, more: Line = {}): Line => ({ type: 'user', uuid, parentUuid, timestamp: at(), message: { role: 'user', content }, ...more });
const reply = (uuid: string, parentUuid: string | null, content: unknown = [{ type: 'text', text: `r ${uuid}` }], more: Line = {}, id = `msg-${uuid}`): Line => ({ type: 'assistant', uuid, parentUuid, timestamp: at(), message: { id, role: 'assistant', content }, ...more });
const step = (id: string): unknown => [{ type: 'tool_use', id, name: 'Read', input: {} }];
const result = (uuid: string, parentUuid: string, id: string): Line => user(uuid, parentUuid, [{ type: 'tool_result', tool_use_id: id, content: 'ok' }]);
const queued = (uuid: string, parentUuid: string, prompt: string, more: Line = {}): Line => ({ type: 'attachment', uuid, parentUuid, timestamp: at(), attachment: { type: 'queued_command', prompt, ...more } });
const boundary = (uuid: string, logical: string, meta: Line = {}): Line => ({ type: 'system', subtype: 'compact_boundary', uuid, parentUuid: null, logicalParentUuid: logical, timestamp: at(), compactMetadata: { trigger: 'auto', ...meta } });
const summary = (uuid: string, parent: string): Line => user(uuid, parent, 'This session is being continued from a previous conversation.', { isCompactSummary: true });

async function messages(lines: Array<Line | string>): Promise<Array<{ uuid: string; message: unknown }>> {
  const file = path.join(HOME_COPY, 'made-up.jsonl');
  fs.writeFileSync(file, `${lines.map((line) => (typeof line === 'string' ? line : JSON.stringify(line))).join('\n')}`);
  const handle = await fs.promises.open(file, 'r');
  try {
    return conversation(await readEntries(handle, (await handle.stat()).size));
  } finally {
    await handle.close();
  }
}
const ids = async (lines: Array<Line | string>): Promise<string> => (await messages(lines)).map((m) => m.uuid).join(' ');

describe('the conversation of a transcript', () => {
  it('goes back from the newest message, so a branch left by a rewind is not part of it', async () => {
    const start = [user('1', null), reply('2', '1')];
    assert.equal(await ids([...start, user('3', '2'), reply('4', '3'), user('5', '2'), reply('6', '5')]), '1 2 5 6');
    assert.equal(await ids([...start, user('3', null), reply('4', '3')]), '3 4');
  });

  it("leaves out a helper's lines and the app's hidden notes, and shows a note from another chat", async () => {
    const helper = [user('s1', null, 'helper', { isSidechain: true }), reply('s2', 's1', [], { isSidechain: true })];
    assert.equal(await ids([user('1', null), reply('2', '1'), ...helper, user('3', '2'), reply('4', '3'), reply('s3', 's2', [], { isSidechain: true })]), '1 2 3 4');
    assert.equal(await ids([user('1', null), user('m', '1', 'note', { isMeta: true }), reply('2', 'm'), user('m2', '2', 'note', { isMeta: true })]), '1 2');
    assert.equal(await ids([user('1', null), user('p', '1', 'hello', { isMeta: true, origin: { kind: 'peer' } }), reply('2', 'p')]), '1 p 2');
    assert.equal(await ids([user('1', null, 'x', { isSidechain: true }), reply('2', '1', [], { isSidechain: true })]), '');
  });

  it('starts again at a compaction, without following its logicalParentUuid', async () => {
    assert.equal(await ids([user('1', null), reply('2', '1'), boundary('b', '2'), summary('s', 'b'), user('3', 's'), reply('4', '3')]), 's 3 4');
  });

  it('keeps the messages a compaction kept, behind its summary', async () => {
    const before = [user('1', null), reply('2', '1'), user('3', '2'), reply('4', '3')];
    const after = [summary('s', 'b'), user('5', 's'), reply('6', '5')];
    assert.equal(await ids([...before, boundary('b', '4', { preservedMessages: { anchorUuid: 's', uuids: ['3', '4'] } }), ...after]), 's 3 4 5 6');
    assert.equal(await ids([...before, boundary('b', '4', { preservedSegment: { headUuid: '3', anchorUuid: 's', tailUuid: '4' } }), ...after]), 's 3 4 5 6');
  });

  it('keeps them in a large transcript too, where what came before a plain compaction is not held', async () => {
    const big = { type: 'progress', uuid: 'big', parentUuid: null, data: 'x'.repeat(6 * 1024 * 1024) };
    const before = [big, user('1', null), reply('2', '1')];
    const after = [summary('s', 'b'), user('3', 's')];
    assert.equal(await ids([...before, boundary('b', '2'), ...after]), 's 3');
    assert.equal(await ids([...before, boundary('b', '2', { preservedMessages: { anchorUuid: 's', uuids: ['1', '2'] } }), ...after]), 's 1 2 3');
  });

  it('skips a line that is damaged or only half written', async () => {
    const lines = [user('1', null), '{"type":"assistant","uuid":"x"', reply('2', '1'), 'not json', '', 'null', '[1]', '"text"', user('3', '2'), '{"type":"assistant","uuid":"4","parentUuid":"3","mess'];
    assert.equal(await ids(lines), '1 2 3');
  });

  it('ends a line at a line feed only, however long it is', async () => {
    const long = `before\u2028after \u2029 ${'é'.repeat(1_500_000)}`;
    const [first, second] = await messages([user('1', null, long), reply('2', '1')]);
    assert.equal((first?.message as { content: string }).content, long);
    assert.equal(second?.uuid, '2');
  });

  it('puts back the steps of tools that ran at the same time', async () => {
    const run = [user('1', null), reply('a', '1', step('t1'), {}, 'm'), reply('b', 'a', step('t2'), {}, 'm'), reply('c', 'b', step('t3'), {}, 'm')];
    assert.equal(await ids([...run, result('rc', 'c', 't3'), result('ra', 'a', 't1'), result('rb', 'b', 't2'), reply('2', 'rb')]), '1 a b c rc ra rb 2');
  });

  it('shows a message typed while Claude worked, once Claude took it or while it waits', async () => {
    const taken = await messages([user('1', null), reply('a', '1', step('t1')), result('r', 'a', 't1'), queued('q', 'r', 'also this'), reply('2', 'q')]);
    assert.deepEqual(taken.map((m) => m.uuid), ['1', 'a', 'r', 'q', '2']);
    assert.deepEqual(taken[3]?.message, { role: 'user', content: 'also this' });
    assert.equal(await ids([user('1', null), reply('2', '1'), queued('q', '2', 'waiting')]), '1 2 q');
    assert.equal(await ids([user('1', null), queued('q', '1', 'added by the app'), user('2', 'q'), reply('3', '2')]), '1 2 3');
    assert.equal(await ids([user('1', null), queued('q', '1', 'system note', { isMeta: true }), reply('2', 'q')]), '1 2');
  });

  it('is empty for an empty transcript, and ends even when the lines name each other in a circle', async () => {
    assert.equal(await ids([]), '');
    assert.equal(await ids([user('1', '2'), reply('2', '1'), user('3', '2')]), '1 2 3');
  });
});
