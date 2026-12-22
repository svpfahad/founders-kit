import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';

/** Just enough of a window for the route: an address, and who listens to its changes. */
const main = { scrollTop: 0 };
const listeners: Array<(e: { oldURL: string; newURL: string }) => void> = [];
let hash = '';
const location = {
  get hash() {
    return hash;
  },
  set hash(next: string) {
    const url = (h: string) => `http://127.0.0.1:47821/${h}`;
    const event = { oldURL: url(hash), newURL: url(next) };
    if (event.oldURL === event.newURL) return;
    hash = next;
    for (const listener of listeners) listener(event);
    main.scrollTop = 0; // The new screen starts at its top.
  },
};
Object.assign(globalThis, {
  window: { location, addEventListener: (_: string, fn: (typeof listeners)[number]) => listeners.push(fn), removeEventListener: () => {} },
  document: { querySelector: (what: string) => (what === '.main' ? main : null) },
});
const { behindBrief, closeBrief, go, href, parseHash, placeToRestore } = await import('../src/lib/route.ts');

describe('parseHash', () => {
  it('reads the screen, and the chat or the brief it shows', () => {
    assert.deepEqual(parseHash('#/tasks'), { name: 'tasks', chatId: null, briefId: null });
    assert.deepEqual(parseHash('#/chats/abc'), { name: 'chats', chatId: 'abc', briefId: null });
    assert.deepEqual(parseHash('#/brief/2031-03-04-example-brief'), { name: 'brief', chatId: null, briefId: '2031-03-04-example-brief' });
    assert.deepEqual(parseHash(href('brief', 'a b/ç')), { name: 'brief', chatId: null, briefId: 'a b/ç' });
  });

  it('is Home for anything it does not know, and for a brief without a name', () => {
    for (const odd of ['', '#', '#/', '#/nothing', '#/brief', '#/brief/', '#/brief/%E0%A4%A']) assert.equal(parseHash(odd).name, 'home', odd);
  });
});

describe('Back from a brief', () => {
  beforeEach(() => {
    location.hash = '#/home';
    placeToRestore();
  });

  it('goes to the screen it was opened from, as far down as it was', () => {
    location.hash = '#/outreach';
    main.scrollTop = 840;
    go('brief', 'one');
    assert.equal(behindBrief(), 'outreach');
    assert.equal(placeToRestore(), 0);
    closeBrief();
    assert.equal(location.hash, '#/outreach');
    assert.equal(placeToRestore(), 840);
    // Once only: the next change of screen starts at the top.
    assert.equal(placeToRestore(), 0);
  });

  it('goes to the open chat, not to the list', () => {
    location.hash = '#/chats/abc';
    go('brief', 'one');
    closeBrief();
    assert.equal(location.hash, '#/chats/abc');
  });

  it('goes past a second brief to the screen before the first', () => {
    location.hash = '#/outreach';
    go('brief', 'one');
    go('brief', 'two');
    assert.equal(behindBrief(), 'outreach');
    closeBrief();
    assert.equal(location.hash, '#/outreach');
  });

  it('goes to Home when the window opened on a brief', () => {
    hash = '';
    go('brief', 'one');
    assert.equal(behindBrief(), 'home');
    closeBrief();
    assert.equal(location.hash, '#/home');
  });

  it('does not put another screen down the page', () => {
    main.scrollTop = 300;
    go('brief', 'one');
    closeBrief();
    location.hash = '#/tasks';
    assert.equal(placeToRestore(), 0);
  });
});
