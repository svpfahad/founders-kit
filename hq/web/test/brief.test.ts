import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';

const stored = new Map<string, string>();
let broken = false;
const guard = () => {
  if (broken) throw new Error('no storage');
};
Object.assign(globalThis, {
  sessionStorage: {
    getItem: (key: string) => (guard(), stored.get(key) ?? null),
    setItem: (key: string, value: string) => (guard(), stored.set(key, value)),
  },
});
const { briefHash, keepPlace, keyIn, placeIn } = await import('../src/lib/brief.ts');

const PLACE = { at: 4, since: 1_799_157_600_000, only: true };
const LEFT = `#hq=${encodeURIComponent(JSON.stringify(PLACE))}`;

describe('placeIn', () => {
  it('reads the place, and nothing else that came with it', () => {
    assert.deepEqual(placeIn({ place: { ...PLACE, extra: 'x' }, key: 'Escape' }), PLACE);
    assert.deepEqual(placeIn({ place: { at: -1, since: 0, only: 'yes' } }), { at: -1, since: 0, only: false });
  });

  it('refuses everything that is not a place', () => {
    const wrong = [null, undefined, 7, 'place', {}, { place: null }, { place: { at: '4', since: 0 } }, { place: { at: 1.5, since: 0 } }, { place: { at: 1 } }, { place: { at: 1, since: Infinity } }];
    for (const data of wrong) assert.equal(placeIn(data), null, JSON.stringify(data));
  });
});

describe('keyIn', () => {
  it('knows the two keys of HQ and no other', () => {
    assert.deepEqual(keyIn({ key: 'Escape' }), { key: 'Escape', metaKey: false });
    assert.deepEqual(keyIn({ key: 'k' }), { key: 'k', metaKey: true });
    for (const data of [null, 'Escape', {}, { key: 'Enter' }, { key: 'K' }, { key: ['k'] }]) assert.equal(keyIn(data), null);
  });
});

describe('briefHash', () => {
  beforeEach(() => {
    stored.clear();
    broken = false;
  });

  it('starts at the top when nothing was left', () => {
    assert.equal(briefHash('a-brief', 1000), '#hq');
  });

  it('carries the place that was left for five minutes, for that brief only', () => {
    keepPlace('a-brief', PLACE, 1000);
    assert.equal(briefHash('a-brief', 1000), LEFT);
    assert.equal(briefHash('a-brief', 1000 + 5 * 60_000 - 1), LEFT);
    assert.equal(briefHash('a-brief', 1000 + 5 * 60_000), '#hq');
    assert.equal(briefHash('b-brief', 1000), '#hq');
  });

  it('starts at the top when the storage is off, or holds something else', () => {
    for (const text of ['', '{', '[]', '{"id":"a-brief"}', '{"id":"a-brief","place":{"at":1,"since":2}}']) {
      stored.set('hq.brief', text);
      assert.equal(briefHash('a-brief', 1000), '#hq', text);
    }
    broken = true;
    keepPlace('a-brief', PLACE, 1000);
    assert.equal(briefHash('a-brief', 1000), '#hq');
  });
});
