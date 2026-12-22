import './helpers/env.ts';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { ServerEvent } from '../../shared/types.ts';

const { EventQueue } = await import('../src/events.ts');
const all = (queue: InstanceType<typeof EventQueue>): ServerEvent[] => {
  const out: ServerEvent[] = [];
  for (let e = queue.shift(); e; e = queue.shift()) out.push(e);
  return out;
};
const text = (chatId: string, words: string): ServerEvent => ({ type: 'chat-text', chatId, messageId: 'm', text: words });

describe('the events that wait for one window', () => {
  it('keep only the newest text of each chat, and the order of the rest', () => {
    const queue = new EventQueue();
    queue.push({ type: 'hello', version: '1' });
    for (let i = 0; i < 1000; i += 1) queue.push(text('a', `a${i}`));
    queue.push(text('b', 'b'));
    queue.push({ type: 'chat', chatId: 'a' });
    assert.deepEqual(all(queue), [{ type: 'hello', version: '1' }, text('a', 'a999'), text('b', 'b'), { type: 'chat', chatId: 'a' }]);
  });

  it('become one "everything changed" when too many wait', () => {
    const queue = new EventQueue();
    queue.push({ type: 'hello', version: '1' });
    for (let i = 0; i < 5000; i += 1) queue.push({ type: 'chat', chatId: `c${i}` });
    assert.ok(queue.length <= 200);
    const [hello, changed] = all(queue);
    assert.equal(hello?.type, 'hello');
    assert.deepEqual(changed, { type: 'changed', screens: ['home', 'outreach', 'chats', 'tasks', 'health'] });
  });
});
