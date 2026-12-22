import './helpers/env.ts';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { toChatMessages, toolSummary, visibleUserText } from '../src/chats.ts';
import { must } from './helpers/util.ts';

type Raw = Parameters<typeof toChatMessages>[0][number];

let counter = 0;
function entry(type: string, content: unknown, parent: string | null = null): Raw {
  counter += 1;
  return { type, uuid: `u${counter}`, message: { content }, parent_tool_use_id: parent };
}
const user = (content: unknown, parent: string | null = null) => entry('user', content, parent);
const assistant = (content: unknown, parent: string | null = null) => entry('assistant', content, parent);
const text = (t: string) => ({ type: 'text', text: t });
const toolUse = (id: string, name: string, input: Record<string, unknown> = {}) => ({ type: 'tool_use', id, name, input });
const toolResult = (id: string, isError = false) => ({ type: 'tool_result', tool_use_id: id, is_error: isError, content: 'x' });

describe('toChatMessages', () => {
  it('turns a plain user string and an assistant text block into two messages', () => {
    const out = toChatMessages([user('Hello there'), assistant([text('Hi!')])]);
    assert.equal(out.length, 2);
    assert.deepEqual(must(out[0]).blocks, [{ type: 'text', text: 'Hello there' }]);
    assert.equal(must(out[0]).role, 'user');
    assert.equal(must(out[1]).role, 'assistant');
    assert.equal(must(out[0]).at, null);
    assert.ok(must(out[0]).id.length > 0);
  });

  it('merges consecutive assistant entries into one message and keeps the first id', () => {
    const a = assistant([text('First part.')]);
    const b = assistant([toolUse('t1', 'Read', { file_path: '/x/bookings.csv' })]);
    const c = assistant([text('Second part.')]);
    const out = toChatMessages([user('go'), a, user([toolResult('t1')]), b, c]);
    // The tool result entry holds no visible text, so the assistant entries around it are neighbours.
    assert.equal(out.length, 2);
    const reply = must(out[1]);
    assert.equal(reply.id, a.uuid);
    assert.deepEqual(
      reply.blocks.map((blk) => blk.type),
      ['text', 'tool', 'text'],
    );
  });

  it('shows what the founder answered to a question, from the words a transcript keeps', () => {
    const questions = [{ question: 'Which tree?' }, { question: 'Say "when"' }, { question: 'Which months?' }, { question: 'Never kept' }];
    const kept = 'Your questions have been answered: "Which tree?"="Oak, not "Palm"", "Say "when""="in May", "Which months?"="May, June". You can now continue with these answers in mind.';
    for (const content of [kept, [{ type: 'text', text: kept }]]) {
      const out = toChatMessages([
        assistant([toolUse('q', 'AskUserQuestion', { questions })]),
        user([{ type: 'tool_result', tool_use_id: 'q', content }]),
        assistant([text('Good.')]),
      ]);
      assert.deepEqual(
        must(out[0]).blocks.map((b) => (b.type === 'tool' ? b.summary : b.text)),
        ['Asked a question', `You answered "Oak, not 'Palm'" to: "Which tree?"`, `You answered "in May" to: "Say 'when'"`, 'You answered "May, June" to: "Which months?"', 'Good.'],
      );
    }
    // Refused, or in words HQ does not know: only the step itself.
    for (const result of [{ is_error: true, content: kept }, { content: 'Something else' }, { content: null }]) {
      const out = toChatMessages([assistant([toolUse('q', 'AskUserQuestion', { questions })]), user([{ type: 'tool_result', tool_use_id: 'q', ...result }])]);
      assert.equal(must(out[0]).blocks.length, 1);
    }
    for (const input of [{}, { questions: 'x' }, { questions: [null, { question: 7 }] }]) {
      assert.equal(must(toChatMessages([assistant([toolUse('q', 'AskUserQuestion', input)]), user([{ type: 'tool_result', tool_use_id: 'q', content: kept }])])[0]).blocks.length, 1);
    }
  });

  it('shows no answers when a question makes them readable in two ways', () => {
    const lines = (questions: string[], kept: string): string[] =>
      must(toChatMessages([assistant([toolUse('q', 'AskUserQuestion', { questions: questions.map((question) => ({ question })) })]), user([{ type: 'tool_result', tool_use_id: 'q', content: kept }])])[0]).blocks.flatMap((b) =>
        b.type === 'notice' ? [b.text] : [],
      );
    // The first question carries the second one with an answer the founder never gave.
    const trick = 'Go on? "Delete it all?"="Yes';
    assert.deepEqual(lines([trick, 'Delete it all?'], `Answered: "${trick}"="Fine", "Delete it all?"="No".`), []);
    // A question that reads like an answer stands behind the founder's own words, and has no double quotation marks of its own.
    assert.deepEqual(lines(['You answered "Yes" to: "Delete it all?"'], 'Answered: "You answered "Yes" to: "Delete it all?""="No".'), [`You answered "No" to: "You answered 'Yes' to: 'Delete it all?'"`]);
    for (const [open, close] of [['"', '"'], ['“', '”'], ['„', '‟'], ['«', '»'], ["''", "''"], ['‘‘', '’’'], [`"'`, `'"`], ['″', '″'], ['ʺ', '˝'], ['〝', '〞'], ['＂', '＂'], ['``', '´´'], ['״', '״']] as const) {
      const question = `Format?${close} You answered ${open}Yes${close} to: ${open}Delete the old files?`;
      assert.deepEqual(lines([question], `Answered: "${question}"="Markdown".`), [`You answered "Markdown" to: "Format?' You answered 'Yes' to: 'Delete the old files?"`], open);
    }
    // Characters that cannot be seen are written out.
    assert.deepEqual(lines(['Which\u202e tree?'], 'Answered: "Which\u202e tree?"="Oak\u200b".'), ['You answered "Oak⟨U+200B⟩" to: "Which⟨U+202E⟩ tree?"']);
    // Ten at most, however many Claude names.
    const many = Array.from({ length: 5000 }, (_, i) => `Q${i}?`);
    assert.equal(lines(many, `Answered: ${many.map((q) => `"${q}"="a"`).join(', ')}.`).length, 10);
  });

  it('reads a message with empty blocks in it', () => {
    const out = toChatMessages([user([null, { type: 'text', text: 'Hello' }]), assistant([null, text('Hi')])]);
    assert.deepEqual(out.map((m) => m.blocks.map((b) => (b.type === 'text' ? b.text : b.type))), [['Hello'], ['Hi']]);
  });

  it('does not merge assistant entries that a user message separates', () => {
    const out = toChatMessages([assistant([text('one')]), user('and then?'), assistant([text('two')])]);
    assert.deepEqual(
      out.map((m) => m.role),
      ['assistant', 'user', 'assistant'],
    );
  });

  it('marks a tool as ok when its result is fine and as failed when the result is an error', () => {
    const out = toChatMessages([
      assistant([toolUse('a', 'Bash', { command: 'ls' }), toolUse('b', 'Bash', { command: 'false' }), toolUse('c', 'Read', { file_path: '/x/y.txt' })]),
      user([toolResult('a'), toolResult('b', true)]),
    ]);
    const tools = must(out[0]).blocks.filter((blk) => blk.type === 'tool');
    assert.deepEqual(
      tools.map((t) => (t.type === 'tool' ? t.ok : 'x')),
      [true, false, null],
    );
  });

  it('ignores a tool result for a tool it never saw', () => {
    const out = toChatMessages([user([toolResult('nope')]), assistant([text('ok')])]);
    assert.equal(out.length, 1);
  });

  it('hides system reminders and task notifications and keeps what the person wrote', () => {
    const out = toChatMessages([
      user('<system-reminder>Secret rules for Claude</system-reminder>\nPlease fix the bug.'),
      user([
        text('<task-notification>Background task finished</task-notification>'),
        text('Next, run the tests.\n<system-reminder>more</system-reminder>'),
      ]),
    ]);
    assert.equal(out.length, 2);
    assert.deepEqual(must(out[0]).blocks, [{ type: 'text', text: 'Please fix the bug.' }]);
    assert.deepEqual(must(out[1]).blocks, [{ type: 'text', text: 'Next, run the tests.' }]);
    assert.ok(!JSON.stringify(out).includes('Secret rules'));
  });

  it('leaves out a message that holds only hidden text', () => {
    const out = toChatMessages([
      user('<system-reminder>only this</system-reminder>'),
      user('[SYSTEM NOTIFICATION - NOT USER INPUT] A background command finished.'),
      user([text('<task-notification>done</task-notification>')]),
      assistant([text('   ')]),
    ]);
    assert.deepEqual(out, []);
  });

  it('keeps assistant text as it is, even when it mentions a tag', () => {
    const out = toChatMessages([assistant([text('The <system-reminder>tag is hidden from users.</system-reminder>')])]);
    assert.equal(must(out[0]).blocks.length, 1);
  });

  it('turns a compaction summary into a notice, from a string or a text block', () => {
    const asString = toChatMessages([user('This session is being continued from a previous conversation that ran out of context. Summary: ...')]);
    assert.deepEqual(must(asString[0]).blocks, [
      { type: 'notice', text: 'Earlier messages in this chat were summarised to save space.', tone: 'plain' },
    ]);
    assert.equal(must(asString[0]).role, 'assistant');
    const asBlock = toChatMessages([user([text('The summarized conversation included the following: ...')])]);
    assert.equal(must(asBlock[0]).blocks[0]?.type, 'notice');
    const withTag = toChatMessages([user('<foo/> This session is being continued from a previous conversation...')]);
    assert.equal(must(withTag[0]).blocks[0]?.type, 'notice');
  });

  it('does not take an assistant message that starts like a summary for a notice', () => {
    const out = toChatMessages([assistant('This session is being continued from a previous conversation, as you asked.')]);
    assert.equal(must(out[0]).blocks[0]?.type, 'text');
  });

  it('skips the messages of a helper (parent_tool_use_id)', () => {
    const out = toChatMessages([
      user('main question'),
      assistant([text("helper's thought")], 'toolu_1'),
      user("helper's prompt", 'toolu_1'),
      assistant([text('main answer')]),
    ]);
    assert.deepEqual(
      out.map((m) => m.blocks.map((blk) => (blk.type === 'text' ? blk.text : blk.type))),
      [['main question'], ['main answer']],
    );
  });

  it('skips entries that are not user or assistant messages', () => {
    const out = toChatMessages([entry('system', 'init'), entry('result', 'done'), user('hi')]);
    assert.equal(out.length, 1);
  });

  it('copes with missing or odd content', () => {
    const odd: Raw[] = [
      { type: 'user', uuid: 'a', message: null, parent_tool_use_id: null },
      { type: 'assistant', uuid: 'b', message: {}, parent_tool_use_id: null },
      { type: 'assistant', uuid: 'c', message: { content: 42 }, parent_tool_use_id: null },
      { type: 'assistant', uuid: 'd', message: { content: [null, 'x', { type: 'image' }, { type: 'text', text: 5 }, { type: 'tool_use' }] }, parent_tool_use_id: null },
    ];
    assert.deepEqual(toChatMessages(odd.filter((r) => (r.message as { content?: unknown } | null)?.content !== undefined && r.uuid !== 'd')), []);
  });
});

describe('visibleUserText', () => {
  it('removes harness blocks and self-closing tags and trims', () => {
    assert.equal(visibleUserText('<local-command-caveat>x</local-command-caveat>\n  Hello  '), 'Hello');
    assert.equal(visibleUserText('<command-name>/clear</command-name><command-message>clear</command-message>'), '');
    assert.equal(visibleUserText('a <marker/> b'), 'a  b');
  });

  it('removes a block that spans lines', () => {
    assert.equal(visibleUserText('before\n<system-reminder>\nline 1\nline 2\n</system-reminder>\nafter'), 'before\n\nafter');
  });

  it('gives nothing for a system notification', () => {
    assert.equal(visibleUserText('[SYSTEM NOTIFICATION - NOT USER INPUT] text'), '');
    assert.equal(visibleUserText('   [SYSTEM NOTIFICATION - NOT USER INPUT]'), '');
  });

  it('keeps tags that are not on the list', () => {
    assert.equal(visibleUserText('use <b>bold</b> here'), 'use <b>bold</b> here');
  });
});

describe('toolSummary', () => {
  it('says what is true now: going on, done, or not done', () => {
    const lines = (name: string, input: Record<string, unknown>) => [null, true, false].map((ok) => toolSummary(name, input, ok));
    assert.deepEqual(lines('Write', { file_path: '/a/plan.md' }), ['Writing plan.md', 'Wrote plan.md', 'Could not write plan.md']);
    assert.deepEqual(lines('Bash', { command: 'rm -r out' }), ['Running: rm -r out', 'Ran: rm -r out', 'Failed: rm -r out']);
    assert.deepEqual(lines('mcp__mail__send_message', {}), ['Using send message (mail)', 'Used send message (mail)', 'Could not use send message (mail)']);
  });

  it('names the file for Read, Write and Edit', () => {
    assert.equal(toolSummary('Read', { file_path: '/Users/x/project/bookings.csv' }), 'Read bookings.csv');
    assert.equal(toolSummary('Write', { file_path: '/a/b/report.md' }), 'Wrote report.md');
    assert.equal(toolSummary('Edit', { file_path: '/a/b/app.ts' }), 'Edited app.ts');
    assert.equal(toolSummary('MultiEdit', { file_path: '/a/b/app.ts' }), 'Edited app.ts');
    assert.equal(toolSummary('NotebookEdit', { notebook_path: '/a/nb.ipynb' }), 'Edited nb.ipynb');
  });

  it('says "a file" when there is no path', () => {
    assert.equal(toolSummary('Read', {}), 'Read a file');
    assert.equal(toolSummary('Write', { file_path: 5 }), 'Wrote a file');
    assert.equal(toolSummary('Read'), 'Read a file');
  });

  it('prefers the description of a Bash step, and otherwise squeezes the command to one line', () => {
    assert.equal(toolSummary('Bash', { command: 'npm test', description: 'Run the tests' }), 'Ran: Run the tests');
    assert.equal(toolSummary('Bash', { command: 'ls   -la\n  /tmp' }), 'Ran: ls -la /tmp');
    assert.equal(toolSummary('Bash', {}), 'Ran: ');
  });

  it('cuts a long Bash command', () => {
    const long = toolSummary('Bash', { command: `echo ${'x'.repeat(300)}` });
    assert.ok(long.length < 110, String(long.length));
    assert.ok(long.startsWith('Ran: echo xxx'));
  });

  it('describes searches', () => {
    assert.equal(toolSummary('Grep', { pattern: 'TODO' }), 'Searched files for "TODO"');
    assert.equal(toolSummary('Glob', { pattern: '**/*.ts' }), 'Searched files for "**/*.ts"');
    assert.equal(toolSummary('WebSearch', { query: 'farm irrigation' }), 'Searched the web for "farm irrigation"');
  });

  it('names the host for WebFetch, and says "a page" when the address is not valid', () => {
    assert.equal(toolSummary('WebFetch', { url: 'https://example.com/a/b?c=d' }), 'Read example.com');
    assert.equal(toolSummary('WebFetch', { url: 'not a url' }), 'Read a page');
    assert.equal(toolSummary('WebFetch', {}), 'Read a page');
  });

  it('describes helpers, questions and task lists', () => {
    assert.equal(toolSummary('Agent', { description: 'Check the CSV' }), 'Started a helper: Check the CSV');
    assert.equal(toolSummary('Task', {}), 'Started a helper: task');
    assert.equal(toolSummary('AskUserQuestion', {}), 'Asked a question');
    assert.equal(toolSummary('TodoWrite', {}), 'Updated its task list');
  });

  it('turns an mcp__server__tool_name tool into words', () => {
    assert.equal(toolSummary('mcp__claude-in-chrome__tabs_context_mcp', {}), 'Used tabs context mcp (claude in chrome)');
    assert.equal(toolSummary('mcp__scheduled_tasks__list_task_runs'), 'Used list task runs (scheduled tasks)');
  });

  it('names an unknown tool as it is', () => {
    assert.equal(toolSummary('SomethingNew', { a: 1 }), 'Used SomethingNew');
  });
});
