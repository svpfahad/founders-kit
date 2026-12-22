// The reader's safety rule, with a fake browser: Relay reads and clicks on Outlook pages only, and shuts its
// whole browser the moment the page is anywhere else (a sign-in page above all).
import './env.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import * as browser from '../src/browser.ts';
import { FILES, HOME_DIR } from '../src/config.ts';
import { seams as net } from '../src/network.ts';
import { RelayError } from '../src/errors.ts';
import { loop, watchForever } from '../src/gmail/watch.ts';
import { limits, listWait, markWait, pollOnce, seams, signInWait, tabWait } from '../src/outlook/watch.ts';
import { scrollList, type RowKey } from '../src/outlook/page.ts';

fs.mkdirSync(FILES.chromeProfile, { recursive: true });
net.lookup = async () => ({}); // no test asks the real network
tabWait.everyMs = 5;
Object.assign(listWait, { tries: 4, everyMs: 5 });
Object.assign(signInWait, { tries: 4, everyMs: 5 });
markWait.ms = 5;
fs.writeFileSync(path.join(FILES.chromeProfile, 'Local State'), '{}');

interface FakePage {
  where: string;
  evaluated: number;
  closed: boolean;
}

function fakeBrowser(start: string, afterGoto: string | null, list = true) {
  const state = { closed: false, launches: 0, pages: [] as FakePage[] };
  const makePage = (where: string): FakePage & Record<string, unknown> => {
    const p = {
      where,
      evaluated: 0,
      closed: false,
      url: () => p.where,
      goto: async () => {
        if (afterGoto) p.where = afterGoto;
      },
      evaluate: async (fn: { name: string }) => {
        p.evaluated++;
        if (fn.name === 'hasList') return list;
        if (fn.name === 'hasInboxTabs') return true;
        return { host: 'outlook.cloud.microsoft', path: '/mail/', list: true, tab: null, tabs: [], rows: [] };
      },
      close: async () => {
        p.closed = true;
      },
    };
    state.pages.push(p);
    return p;
  };
  const first = makePage(start);
  const listeners: (() => void)[] = [];
  const context = {
    pages: () => state.pages.filter((p) => !p.closed),
    newPage: async () => makePage('about:blank'),
    on: (_: string, fn: () => void) => listeners.push(fn),
    close: async () => {
      state.closed = true;
      for (const fn of listeners) fn();
    },
  };
  browser.seams.launch = async () => {
    state.launches++;
    return context as never;
  };
  return { state, first };
}

test.afterEach(() => browser.closeReader());

test('an Outlook page is read; the reader stays open for the next look', async () => {
  const { state, first } = fakeBrowser('about:blank', 'https://outlook.cloud.microsoft/mail/inbox');
  const driver = await seams.open();
  assert.deepEqual(await driver.read(), []);
  assert.equal(first.evaluated, 3); // is the list there, are the tabs there, and the rows
  await driver.close();
  assert.equal(state.closed, false);
  await seams.open();
  assert.equal(state.launches, 1);
});

test('a redirect to the sign-in page shuts the whole reader and nothing is evaluated on it', async () => {
  const { state, first } = fakeBrowser('about:blank', 'https://login.microsoftonline.com/common/oauth2/authorize');
  await assert.rejects(seams.open(), { code: 'outlook_sign_in' });
  assert.equal(first.evaluated, 0);
  assert.equal(state.closed, true);
});

test('a page that leaves Outlook between two steps is not read again', async () => {
  const { state, first } = fakeBrowser('https://outlook.cloud.microsoft/mail/inbox', null);
  const driver = await seams.open();
  await driver.read();
  const before = first.evaluated;
  first.where = 'https://login.microsoftonline.com/kmsi'; // the session ran out
  await assert.rejects(driver.read(), { code: 'outlook_sign_in' });
  await assert.rejects(driver.capture({ convId: 'c', unread: true, from: 'a@b-co.example.com', name: '', subject: '', timeText: '', time: null, preview: '', tab: null }), { code: 'outlook_sign_in' });
  assert.equal(first.evaluated, before);
  assert.equal(state.closed, true);
});

test('a page on another site (a university sign-in page, a look-alike host) is treated the same way', async () => {
  for (const url of ['https://login.uni.example/', 'https://outlook.cloud.microsoft.evil.example/mail/']) {
    const { state, first } = fakeBrowser(url, null);
    await assert.rejects(seams.open(), { code: 'outlook_sign_in' });
    assert.equal(first.evaluated, 0);
    assert.equal(state.closed, true);
  }
});

test('extra tabs are closed unread, and a list that never shows is an error, not a sign-in', async () => {
  const { state, first } = fakeBrowser('https://outlook.cloud.microsoft/mail/inbox', null, false);
  const extra = { where: 'https://example.com/', evaluated: 0, closed: false, url: () => 'https://example.com/', close: async () => { extra.closed = true; } };
  state.pages.push(extra);
  await assert.rejects(seams.open(), { code: 'outlook_unreadable' });
  assert.equal(extra.closed, true);
  assert.equal(extra.evaluated, 0);
  assert.equal(first.evaluated, 4); // looked for the list, nothing else
});

test("Chrome's own error page (no connection) is an outage, not a missing sign-in", async () => {
  const { state, first } = fakeBrowser('about:blank', 'chrome-error://chromewebdata/');
  await assert.rejects(seams.open(), { code: 'outlook_unreachable' });
  assert.equal(first.evaluated, 0);
  assert.equal(state.closed, true);
});

test('an inbox whose Focused and Other tabs are not drawn yet is not taken for the whole inbox', async () => {
  const { first } = fakeBrowser('https://outlook.cloud.microsoft/mail/inbox', null);
  const rowsOf: Record<string, unknown[]> = {
    Focused: [{ convId: 'f1', unread: true, from: 'a@b-co.example.com', name: 'A', subject: 's', timeText: 'Tue 12/22/2026 4:10 AM', time: null, preview: '' }],
    Other: [{ convId: 'o1', unread: true, from: 'c@d-co.example.com', name: 'C', subject: 's', timeText: 'Tue 12/22/2026 4:20 AM', time: null, preview: '' }],
  };
  let tab: string | null = 'Focused';
  let tabs = ['Focused', 'Other'];
  Object.assign(first, {
    evaluate: async (fn: { name: string }, arg?: string) => {
      if (fn.name === 'hasInboxTabs') return true;
      if (fn.name === 'chooseTab') {
        tab = arg as string;
        return tabs.includes(tab);
      }
      return { host: 'outlook.cloud.microsoft', path: '/mail/', list: true, tab, tabs, rows: rowsOf[tab ?? 'Focused'] };
    },
  });
  const driver = await seams.open();
  const both = await driver.read();
  assert.deepEqual(both.map((r) => [r.convId, r.tab, r.time]), [['f1', 'Focused', '2026-12-22T04:10'], ['o1', 'Other', '2026-12-22T04:20']]);
  // The page is loading again and shows the list without its tabs: four looks are given up, none is half an inbox.
  tab = null;
  tabs = [];
  for (let i = 0; i < 4; i++) await assert.rejects(driver.read(), { code: 'outlook_unreadable' });
  // Five in a row: the two tabs were switched off in Outlook, and the one list is the inbox.
  assert.deepEqual((await driver.read()).map((r) => [r.convId, r.tab]), [['f1', null]]);
});

// ---- More cases ----

const HOLD = path.join(HOME_DIR, 'browser-hold');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

test('only Chrome\'s main program on exactly Relay\'s profile counts as Relay\'s', () => {
  const profile = '/Users/x/.relay/chrome-profile';
  const is = (exe: string, args: string) => browser.profileChrome(exe, `${exe} ${args}`, profile);
  assert.equal(is(CHROME, `--user-data-dir=${profile} --no-first-run https://outlook.cloud.microsoft/`), 'window');
  assert.equal(is(CHROME, `--headless --remote-debugging-pipe --user-data-dir=${profile} about:blank`), 'reader');
  assert.equal(is(CHROME, `--no-first-run --user-data-dir=${profile}`), 'window');
  // The founder's own Chrome, another profile that starts the same way, a helper, and other programs.
  assert.equal(is(CHROME, '--restore-last-session'), null);
  assert.equal(is(CHROME, `--user-data-dir=${profile}-backup`), null);
  assert.equal(is(CHROME, `--user-data-dir=${profile}/sub`), null);
  assert.equal(is('/Applications/Google Chrome.app/Contents/Frameworks/Google Chrome Framework.framework/Helpers/Google Chrome Helper.app/Contents/MacOS/Google Chrome Helper', `--type=renderer --user-data-dir=${profile}`), null);
  assert.equal(is(CHROME, `--type=gpu-process --user-data-dir=${profile}`), null);
  assert.equal(is('/bin/zsh', `-c echo ${CHROME} --user-data-dir=${profile}`), null);
  assert.equal(is('/usr/bin/grep', `-- --user-data-dir=${profile}`), null);
  assert.equal(is('/opt/homebrew/bin/node', `script.js --user-data-dir=${profile}`), null);
});

test('a fresh hold keeps the reader shut even before the sign-in window is up; an old one clears itself', async () => {
  fakeBrowser('about:blank', 'https://outlook.cloud.microsoft/mail/inbox');
  fs.writeFileSync(HOLD, 'now');
  assert.equal(browser.stillHeld(), true);
  await assert.rejects(seams.open(), { code: 'outlook_sign_in' });
  assert.equal(fs.existsSync(HOLD), true);
  const old = new Date(Date.now() - 3 * 60_000);
  fs.utimesSync(HOLD, old, old);
  assert.equal(browser.stillHeld(), false);
  assert.equal(fs.existsSync(HOLD), false);
  // A hold dated in the future (the Mac's clock was set back) is not a fresh hold either.
  fs.writeFileSync(HOLD, 'now');
  const later = new Date(Date.now() + 3600_000);
  fs.utimesSync(HOLD, later, later);
  assert.equal(browser.stillHeld(), false);
});

test('a reader that was starting when the sign-in window was asked for shuts itself at once', async () => {
  const { state } = fakeBrowser('about:blank', 'https://outlook.cloud.microsoft/mail/inbox');
  const launch = browser.seams.launch;
  browser.seams.launch = async () => {
    fs.writeFileSync(HOLD, 'now'); // "relay browser open" runs while Chrome is starting
    return launch();
  };
  try {
    await assert.rejects(browser.readerContext(), { code: 'outlook_sign_in' });
    assert.equal(state.closed, true);
  } finally {
    fs.rmSync(HOLD, { force: true });
  }
});

test('a page that never loads is an outage: the founder is not asked to sign in, and an old list is not read as a new look', async () => {
  // The first load times out: the page is still blank.
  const blank = fakeBrowser('about:blank', null);
  Object.assign(blank.first, { goto: async () => { throw new Error('Timeout 45000ms exceeded'); } });
  await assert.rejects(seams.open(), { code: 'outlook_unreachable' });
  assert.equal(blank.first.evaluated, 0);
  // The ten-minute reload times out: Outlook's old page is still there.
  const stale = fakeBrowser('https://outlook.cloud.microsoft/mail/inbox', null);
  Object.assign(stale.first, { goto: async () => { throw new Error('Timeout 45000ms exceeded'); } });
  await seams.open();
  const real = Date.now;
  Date.now = () => real() + 11 * 60_000;
  try {
    await assert.rejects(seams.open(), { code: 'outlook_unreachable' });
  } finally {
    Date.now = real;
  }
});

test('an open page is not read while this Mac is offline', async () => {
  const { first } = fakeBrowser('https://outlook.cloud.microsoft/mail/inbox', null);
  net.lookup = async () => { throw new Error('ENOTFOUND'); };
  try {
    await assert.rejects(seams.open(), { code: 'outlook_unreachable' });
    assert.equal(first.evaluated, 0);
  } finally {
    net.lookup = async () => ({});
  }
});

test('after loading the page the tabs get a few seconds, and a sign-in page that comes instead is left alone', async () => {
  const { first } = fakeBrowser('about:blank', 'https://outlook.cloud.microsoft/mail/inbox');
  let asked = 0;
  const list = { host: 'outlook.cloud.microsoft', path: '/mail/', list: true, tab: null, tabs: [], rows: [] };
  Object.assign(first, { evaluate: async (fn: { name: string }) => (fn.name === 'hasInboxTabs' ? ++asked >= 3 : list) });
  await seams.open();
  assert.equal(asked, 3);
  await browser.closeReader();
  const gone = fakeBrowser('about:blank', 'https://outlook.cloud.microsoft/mail/inbox');
  let evaluated = 0;
  Object.assign(gone.first, { evaluate: async () => { evaluated++; gone.first.where = 'https://login.microsoftonline.com/kmsi'; return false; } });
  await assert.rejects(seams.open(), { code: 'outlook_sign_in' });
  assert.equal(evaluated, 1);
});

/** Outlook's list as it is drawn: thirty rows at a time, more as it is scrolled. */
function longInbox(count: number) {
  const { first } = fakeBrowser('https://outlook.cloud.microsoft/mail/inbox', null);
  const row = (n: number) => ({ convId: `c${n}`, unread: true, from: 'a@b-co.example.com', name: 'A', subject: 's', timeText: `Tue 12/${22 - Math.floor(n / 600)}/2026 ${String(9 - Math.floor((n % 600) / 60)).padStart(2, '0')}:${String(59 - (n % 60)).padStart(2, '0')}`, time: null, preview: '' });
  let top = 0;
  const asked: string[] = [];
  Object.assign(first, {
    evaluate: async (fn: { name: string }, arg?: string | RowKey) => {
      asked.push(`${fn.name}${typeof arg === 'string' ? ` ${arg}` : ''}`);
      if (fn.name === 'hasInboxTabs' || fn.name === 'markUnread') return true;
      if (fn.name === 'hasRow') return Array.from({ length: 30 }, (_, i) => row(top + i)).some((r) => r.convId === (arg as RowKey).convId && r.timeText === (arg as RowKey).timeText && r.from === (arg as RowKey).from);
      if (fn.name === 'openMessage') return { ok: true, subject: 's', from: '', to: '', cc: '', times: [], bodies: [`at ${top}`] };
      if (fn.name === 'scrollList') {
        const was = top;
        top = arg === 'top' ? 0 : Math.min(top + 24, Math.max(0, count - 30));
        return top !== was;
      }
      return { host: 'outlook.cloud.microsoft', path: '/mail/', list: true, tab: null, tabs: [], rows: Array.from({ length: Math.min(30, count - top) }, (_, i) => row(top + i)) };
    },
  });
  return { asked, top: () => top };
}

test('after a long gap the list is read down to the first row already known, and a message further down is still opened', async () => {
  const inbox = longInbox(400);
  const driver = await seams.open();
  // Everyday look: a known row is among the thirty drawn, so nothing is scrolled.
  assert.equal((await driver.read((r) => Number(r.convId.slice(1)) >= 5)).length, 30);
  assert.equal(inbox.asked.some((a) => a.startsWith('scrollList')), false);
  // A hundred new emails: read on until known ones come into view, each row once, then back to the top.
  const rows = await driver.read((r) => Number(r.convId.slice(1)) >= 100);
  assert.deepEqual(rows.map((r) => r.convId), Array.from({ length: rows.length }, (_, i) => `c${i}`));
  assert.ok(rows.length >= 100 && rows.length <= 130, String(rows.length));
  assert.equal(driver.cut?.(), false);
  assert.equal(inbox.top(), 0);
  const pane = await driver.capture(rows[80] as never);
  assert.match(pane.bodies[0] ?? '', /^at (48|72)$/);
  assert.equal(inbox.top(), 0);
  // More than it scrolls through: said, not hidden.
  assert.ok((await driver.read(() => false)).length > 300);
  assert.equal(driver.cut?.(), true);
  // A short inbox simply ends.
  await browser.closeReader();
  longInbox(40);
  const short = await seams.open();
  assert.equal((await short.read((r) => r.convId === 'c39')).length, 40);
  assert.equal(short.cut?.(), false);
  // A long list that stops before any known row: Outlook did not load the rest, and that is said.
  assert.equal((await short.read(() => false)).length, 40);
  assert.equal(short.cut?.(), true);
  // An inbox of a few emails, all of them new, is no gap.
  await browser.closeReader();
  longInbox(6);
  const few = await seams.open();
  assert.equal((await few.read(() => false)).length, 6);
  assert.equal(few.cut?.(), false);
});

test("the other tab's list gets a moment to be drawn after the tab was chosen", async () => {
  const { first } = fakeBrowser('https://outlook.cloud.microsoft/mail/inbox', null);
  let tab = 'Focused';
  let looks = 0;
  Object.assign(first, {
    evaluate: async (fn: { name: string }, arg?: string) => {
      if (fn.name === 'hasInboxTabs') return true;
      if (fn.name === 'chooseTab') {
        tab = arg as string;
        looks = 0;
        return true;
      }
      return { host: 'outlook.cloud.microsoft', path: '/mail/', list: ++looks > 2, tab, tabs: ['Focused', 'Other'], rows: [{ convId: tab, unread: true, from: 'a@b-co.example.com', name: '', subject: '', timeText: 'Tue 12/22/2026 4:10 AM', time: null, preview: '' }] };
    },
  });
  looks = 2; // the page as it was opened shows its list
  assert.deepEqual((await (await seams.open()).read()).map((r) => r.convId), ['Focused', 'Other']);
});

test('the Gmail watcher tries an unreachable Gmail every minute, a refused password every ten, and reconnects at once after an outage', async () => {
  const saved = { ...loop };
  const waits: number[] = [];
  const codes = ['x', 'x', 'x', 'x', 'x', 'gmail_unreachable', 'gmail_unreachable', 'gmail_login_failed', 'outage', 'x'];
  let sessions = 0;
  let down = false;
  net.lookup = async () => {
    if (!down) return {};
    down = false;
    throw new Error('ENOTFOUND');
  };
  loop.session = async () => {
    const code = codes[sessions++];
    if (code === undefined) throw new Error('more sessions than expected');
    if (code === 'outage') down = true;
    throw new RelayError(code, 'no');
  };
  loop.sleep = async (ms) => {
    waits.push(ms);
    if (sessions === codes.length) throw new Error('enough');
  };
  const timer = globalThis.setTimeout;
  globalThis.setTimeout = ((fn: () => void, ms?: number) => timer(fn, ms === 10_000 ? 1 : ms)) as never;
  try {
    await assert.rejects(watchForever(), /enough/);
  } finally {
    globalThis.setTimeout = timer;
    Object.assign(loop, saved);
    net.lookup = async () => ({});
  }
  // 5 s doubling; a minute at most while unreachable; ten minutes for the password; no pause after the outage itself.
  assert.deepEqual(waits, [5_000, 10_000, 20_000, 40_000, 80_000, 60_000, 60_000, 600_000, 5_000]);
});

test('a load that fails half way to the sign-in page is an outage, and nothing is evaluated once the page left Outlook', async () => {
  const half = fakeBrowser('about:blank', null);
  Object.assign(half.first, { goto: async () => { half.first.where = 'https://login.microsoftonline.com/common'; throw new Error('net::ERR_INTERNET_DISCONNECTED'); } });
  await assert.rejects(seams.open(), { code: 'outlook_unreachable' });
  assert.equal(half.first.evaluated, 0);
  assert.equal(half.state.closed, true);
  // The session ends while a message is open: what was read is kept, and the sign-in page is not touched.
  const { first } = fakeBrowser('https://outlook.cloud.microsoft/mail/inbox', null);
  const elsewhere: string[] = [];
  Object.assign(first, {
    evaluate: async (fn: { name: string }) => {
      if (!first.where.includes('outlook')) elsewhere.push(fn.name);
      if (fn.name === 'openMessage') {
        first.where = 'https://login.microsoftonline.com/kmsi';
        return { ok: true, subject: 's', from: '', to: '', cc: '', times: [], bodies: ['the text'] };
      }
      return fn.name === 'readInbox' ? { host: '', path: '', list: true, tab: null, tabs: [], rows: [] } : true;
    },
  });
  const driver = await seams.open();
  const pane = await driver.capture({ convId: 'c', unread: true, from: 'a@b-co.example.com', name: '', subject: '', timeText: '', time: null, preview: '', tab: 'Other' });
  assert.deepEqual([pane.bodies, elsewhere], [['the text'], []]);
  await assert.rejects(driver.unreadAgain([]), { code: 'outlook_sign_in' });
  assert.deepEqual(elsewhere, []);
});

test('a list that fills the pane exactly is not taken for the end: the scroller waits until Outlook has fetched more', async () => {
  const g = globalThis as Record<string, unknown>;
  const saved = { document: g.document, location: g.location, getComputedStyle: g.getComputedStyle };
  let looks = 0;
  const box = {
    clientHeight: 2211,
    scrollTop: 0,
    get scrollHeight() {
      return ++looks > 3 ? 9049 : 2211; // the next rows arrive a moment later
    },
  };
  const list = { scrollHeight: 2211, clientHeight: 2211, querySelectorAll: () => [box] };
  try {
    Object.assign(g, { location: { host: 'outlook.cloud.microsoft' }, document: { querySelector: () => list }, getComputedStyle: () => ({ overflowY: 'auto' }) });
    assert.equal(await scrollList('down'), true);
    assert.equal(Math.round(box.scrollTop), Math.round(2211 * 0.8));
    assert.equal(await scrollList('top'), true);
    assert.equal(box.scrollTop, 0);
    Object.assign(g, { location: { host: 'login.microsoftonline.com' } });
    assert.equal(await scrollList('down'), false);
  } finally {
    Object.assign(g, saved);
  }
});

test('a page that stops answering is closed after its time, the lock is released, and the next look starts afresh', async () => {
  const saved = { ...limits };
  const close = browser.limits.closeMs;
  const frozen = fakeBrowser('https://outlook.cloud.microsoft/mail/inbox', null);
  Object.assign(frozen.first, { evaluate: (fn: { name: string }) => (fn.name === 'readInbox' ? new Promise(() => undefined) : Promise.resolve(true)) });
  try {
    limits.readMs = 60;
    browser.limits.closeMs = 30;
    await assert.rejects(pollOnce(), { code: 'outlook_unreadable', message: /stopped answering/ });
    assert.equal(fs.existsSync(path.join(HOME_DIR, 'locks', 'outlook-page.lock')), false);
    const next = fakeBrowser('https://outlook.cloud.microsoft/mail/inbox', null);
    await seams.open();
    assert.equal(next.state.launches, 1, 'the frozen browser is not used again');
  } finally {
    Object.assign(limits, saved);
    browser.limits.closeMs = close;
    await browser.closeReader();
  }
});

test('a load that passes through the sign-in address and comes back by itself asks nobody to sign in', async () => {
  const { first, state } = fakeBrowser('about:blank', null);
  let asked = 0;
  Object.assign(first, {
    goto: async () => {
      first.where = 'https://login.microsoftonline.com/common/oauth2';
    },
    url: () => {
      if (first.where.includes('login') && ++asked > 4) first.where = 'https://outlook.cloud.microsoft/mail/inbox';
      return first.where;
    },
  });
  await seams.open();
  assert.equal(state.closed, false);
  await browser.closeReader();
});

test('work left over from an earlier look never closes the browser of the next one', async () => {
  const old = fakeBrowser('https://outlook.cloud.microsoft/mail/inbox', null);
  const first = await browser.readerContext();
  await browser.closeReader();
  assert.equal(old.state.closed, true);
  const next = fakeBrowser('https://outlook.cloud.microsoft/mail/inbox', null);
  const second = await browser.readerContext();
  await browser.closeReader(first);
  assert.equal(next.state.closed, false);
  await browser.closeReader(second);
  assert.equal(next.state.closed, true);
});

test('an opened message is marked unread only after the view changed, and nothing stays selected', async () => {
  const { first } = fakeBrowser('https://outlook.cloud.microsoft/mail/inbox', null);
  // Outlook as it behaves: the open message becomes read when the view changes, and a fresh load selects nothing.
  let tab = 'Focused';
  let selected = '';
  let unread = true;
  let loads = 0;
  const leaveIt = () => {
    if (selected) unread = false;
  };
  Object.assign(first, {
    goto: async () => {
      loads++; // loading the page does not mark the message read, changing the tab does
      selected = '';
      tab = 'Focused';
    },
    evaluate: async (fn: { name: string }, arg?: string | RowKey) => {
      if (fn.name === 'chooseTab') {
        if (arg !== tab) leaveIt();
        tab = arg as string;
        return true;
      }
      if (fn.name === 'openMessage') {
        selected = (arg as RowKey).convId;
        return { ok: true, subject: 's', from: '', to: '', cc: '', times: [], bodies: ['the text'] };
      }
      if (fn.name === 'markUnread') {
        unread = true;
        return true;
      }
      if (fn.name === 'readInbox') return { host: 'outlook.cloud.microsoft', path: '/mail/', list: true, tab, tabs: ['Focused', 'Other'], rows: [] };
      return true;
    },
  });
  const driver = await seams.open();
  const row = { convId: 'c', unread: true, from: 'a@b-co.example.com', name: '', subject: '', timeText: '', time: null, preview: '', tab: 'Focused' };
  assert.deepEqual((await driver.capture(row)).bodies, ['the text']);
  assert.deepEqual(await driver.unreadAgain([row]), []);
  assert.equal(selected, '');
  await driver.read(); // the next look changes the tabs
  assert.equal(unread, true);
  assert.equal(loads, 1);
  await browser.closeReader();
});
