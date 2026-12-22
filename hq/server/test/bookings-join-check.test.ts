import './helpers/env.ts';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { JoinTarget } from '../../shared/types.ts';
import { joinCheck } from '../src/readers/bookings.ts';

const meet: JoinTarget = { kind: 'link', url: 'https://meet.google.com/abc-defg-hij', host: 'meet.google.com', label: 'Meet' };
const zoom: JoinTarget = { kind: 'link', url: 'https://zoom.us/j/1', host: 'zoom.us', label: 'Zoom' };

describe('joinCheck', () => {
  it('says so when the notes name another call service than the link', () => {
    assert.equal(
      joinCheck(meet, 'She would like to use MS Teams for the call.'),
      'The notes mention Teams, the link is Meet. Check how to join.',
    );
    assert.equal(joinCheck(meet, 'Would rather use Zoom.'), 'The notes mention Zoom, the link is Meet. Check how to join.');
    assert.equal(joinCheck(zoom, 'Sent a Google Meet link as the backup.'), 'The notes mention Meet, the link is Zoom. Check how to join.');
  });

  it('names the service that comes first in the notes', () => {
    assert.equal(joinCheck(meet, 'Skype was offered, then Zoom.'), 'The notes mention Skype, the link is Meet. Check how to join.');
  });

  it('is quiet when the notes agree with the link or name no service', () => {
    assert.equal(joinCheck(meet, 'Meet link sent, confirmed by email.'), null);
    assert.equal(joinCheck(meet, 'Confirmed. We meet at 9, teams of two will join.'.replace('teams', 'groups')), null);
    assert.equal(joinCheck(meet, ''), null);
  });

  it('is quiet about a service the notes set aside', () => {
    assert.equal(joinCheck(meet, 'Sent the Meet link (replaces the earlier Webex link).'), null);
    assert.equal(joinCheck(meet, 'Meet, in place of Webex.'), null);
    assert.equal(joinCheck(meet, 'She will use Meet instead of Zoom.'), null);
    assert.equal(joinCheck(meet, 'Not on Teams: Meet only.'), null);
  });

  it('leaves WhatsApp out: it is a way to write, not to call', () => {
    assert.equal(joinCheck(meet, 'On WhatsApp he agreed to the time.'), null);
  });

  it('does not read the verb as the service', () => {
    assert.equal(joinCheck(zoom, 'We will meet on Tuesday.'), null);
  });

  it('is quiet for a call with a place or no link', () => {
    assert.equal(joinCheck({ kind: 'place', text: 'He calls on Teams' }, 'He calls on Teams.'), null);
    assert.equal(joinCheck({ kind: 'none' }, 'Zoom maybe.'), null);
  });
});
