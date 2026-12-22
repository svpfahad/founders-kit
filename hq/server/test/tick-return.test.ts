import './helpers/env.ts';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { NeedItem } from '../../shared/types.ts';
import { backAfterTick } from '../src/screens.ts';

function need(kind: NeedItem['kind'], at: string | null, version = ''): NeedItem {
  return {
    id: kind === 'portal' ? 'portal-05' : 'forms-three',
    kind,
    title: 'Send the confirmation form',
    detail: 'The form is still missing.',
    cautions: [],
    source: kind === 'portal' ? 'Portal' : 'Autopilot',
    at,
    due: null,
    attention: true,
    action: null,
    second: null,
    answers: [],
    version,
    canTick: true,
  };
}

const TICK = new Date('2026-12-21T10:40:00+03:00');

describe('a ticked need comes back only when it is still true', () => {
  it('keeps a need from the autopilot hidden while the autopilot has not raised it again', () => {
    assert.equal(backAfterTick(need('do', '2026-12-17T18:00:00+03:00'), TICK, null), null);
    assert.equal(backAfterTick(need('decide', '2026-12-21T10:39:00+03:00'), TICK, null), null);
  });

  it('ignores a time that is only a little ahead of the click (the autopilot writes to the minute, sometimes early)', () => {
    assert.equal(backAfterTick(need('do', '2026-12-21T10:55:00+03:00'), TICK, null), null);
    assert.equal(backAfterTick(need('do', '2026-12-21T11:40:00+03:00'), TICK, null), null);
  });

  it('shows a need the autopilot raised again more than an hour after the click', () => {
    const again = need('do', '2026-12-21T11:41:00+03:00');
    assert.equal(backAfterTick(again, TICK, null), again);
  });

  it('keeps a need with no time hidden', () => {
    assert.equal(backAfterTick(need('do', null), TICK, null), null);
  });

  it('keeps a portal need hidden until the portal is looked at again', () => {
    assert.equal(backAfterTick(need('portal', null), TICK, null), null);
    assert.equal(backAfterTick(need('portal', null), TICK, new Date('2026-12-21T09:15:00+03:00')), null);
    assert.equal(backAfterTick(need('portal', null), TICK, new Date('2026-12-21T10:55:00+03:00')), null);
  });

  it('brings a portal need back, and says why, when a later look still does not show the interview', () => {
    const back = backAfterTick(need('portal', null), TICK, new Date('2026-12-21T11:15:00+03:00'));
    assert.ok(back);
    assert.equal(back.id, 'portal-05');
    assert.match(back.detail, /^You marked this done at \d\d:\d\d\. The portal, looked at again at \d\d:\d\d, still does not show it as submitted\.$/);
  });

  it('shows the need when the stored click time cannot be read', () => {
    const item = need('do', '2026-12-17T18:00:00+03:00');
    assert.equal(backAfterTick(item, new Date('nonsense'), null), item);
  });

  it('shows a question again at once when its words changed since the founder answered, whatever its id and time say', () => {
    const same = need('decide', '2026-12-21T10:30:00+03:00', 'aaaaaaaaaaaa');
    assert.equal(backAfterTick(same, TICK, null, 'aaaaaaaaaaaa'), null, 'the question the founder answered stays hidden');
    const other = need('decide', '2026-12-21T10:30:00+03:00', 'bbbbbbbbbbbb');
    assert.equal(backAfterTick(other, TICK, null, 'aaaaaaaaaaaa'), other, 'another question under the same id is shown');
  });

  it('keeps an answered question hidden while its words and time are the same, however much later its time looks', () => {
    const same = need('decide', '2026-12-21T19:00:00+03:00', 'aaaaaaaaaaaa');
    assert.equal(backAfterTick(same, TICK, null, 'aaaaaaaaaaaa'), null);
  });

  it('keeps the old rule when the click was stored before versions existed, and for a chore', () => {
    assert.equal(backAfterTick(need('decide', '2026-12-21T10:30:00+03:00', 'bbbbbbbbbbbb'), TICK, null, ''), null);
    assert.equal(backAfterTick(need('do', '2026-12-21T10:30:00+03:00', 'bbbbbbbbbbbb'), TICK, null, 'aaaaaaaaaaaa'), null, 'a reworded chore the founder did stays done');
  });
});
