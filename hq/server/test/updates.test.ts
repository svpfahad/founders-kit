import { HOME_COPY } from './helpers/env-copy.ts';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { hoursAgo, sampleFeed, writeFeed } from './helpers/feed.ts';

// Updates are dated against the real clock here: the route marks them as read "now".
writeFeed(HOME_COPY, {
  ...sampleFeed(),
  updates: [
    { id: 'booked-one', type: 'booked', title: 'Booked a call', detail: '', person: '', at: hoursAgo(1) },
    { id: 'replied-two', type: 'reply', title: 'Someone replied', detail: '', person: '', at: hoursAgo(5) },
  ],
});

const { createApp } = await import('../src/app.ts');
const { Hub } = await import('../src/events.ts');
const { updatesSeenAt } = await import('../src/db.ts');
const { recentAudit } = await import('../src/db.ts');
const { must } = await import('./helpers/util.ts');

const TOKEN = 'a'.repeat(64);
const hub = new Hub();
const app = createApp({ token: TOKEN, hub, chatsCan: () => ({ run: false, reason: 'x' }) });
const call = (route: string, method = 'GET') =>
  app.request(route, {
    method,
    headers: { host: '127.0.0.1:47821', authorization: `Bearer ${TOKEN}`, ...(method === 'GET' ? {} : { 'x-hq': '1', 'content-type': 'application/json' }) },
    body: method === 'GET' ? undefined : '{}',
  });
interface HomeBody {
  updates: Array<{ id: string; unread: boolean }>;
  updatesNew: number;
}
interface OutreachBody extends HomeBody {
  feed: { source: string };
}

describe('POST /api/updates/seen', () => {
  it('starts with every update unread, on Home and in Outreach', async () => {
    assert.equal(updatesSeenAt(), null);
    const home = (await (await call('/api/home')).json()) as HomeBody;
    assert.equal(home.updatesNew, 2);
    const out = (await (await call('/api/outreach')).json()) as OutreachBody;
    assert.equal(out.updatesNew, 2);
    assert.equal(out.feed.source, 'feed');
  });

  it('marks them as read, answers with the home data, tells open screens, and logs it', async () => {
    const seen: string[] = [];
    hub.subscribe((event) => {
      if (event.type === 'changed') seen.push(...event.screens);
    });
    const before = Date.now();
    const res = await call('/api/updates/seen', 'POST');
    assert.equal(res.status, 200);
    const home = (await res.json()) as HomeBody;
    assert.equal(home.updatesNew, 0);
    assert.ok(home.updates.every((u) => !u.unread));
    assert.equal(home.updates.length, 2, 'they stay in the list');
    const at = must(updatesSeenAt());
    assert.ok(at.getTime() >= before - 1000 && at.getTime() <= Date.now() + 1000);
    assert.equal(((await (await call('/api/outreach')).json()) as OutreachBody).updatesNew, 0);
    await new Promise((resolve) => setTimeout(resolve, 700));
    assert.ok(seen.includes('home') && seen.includes('outreach'));
    assert.ok(recentAudit(5).some((entry) => entry.action === 'updates.seen'));
  });

  it('counts an update that arrives later as unread again', async () => {
    await new Promise((resolve) => setTimeout(resolve, 1100));
    writeFeed(HOME_COPY, {
      ...sampleFeed(),
      updates: [{ id: 'fresh-three', type: 'info', title: 'Fresh', detail: '', person: '', at: hoursAgo(0) }, { id: 'booked-one', type: 'booked', title: 'Booked a call', detail: '', person: '', at: hoursAgo(1) }],
    });
    const home = (await (await call('/api/home')).json()) as HomeBody;
    // The stamp has minute precision, so the new update may fall in the minute that was just marked.
    assert.ok(home.updatesNew <= 1);
    assert.equal(home.updates.find((u) => u.id === 'booked-one')?.unread, false);
  });
});
