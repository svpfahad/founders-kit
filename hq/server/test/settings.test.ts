import './helpers/env.ts';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { cleanSettings, DEFAULT_SETTINGS, dismiss, dismissedIds, getSettings, recentAudit, audit, saveSettings } from '../src/db.ts';

describe('cleanSettings', () => {
  it('keeps known settings of the right kind', () => {
    assert.deepEqual(
      cleanSettings({ bannerNeedsYou: false, bannerBeforeCall: false, openAtLogin: false, shortcut: 'cmd+shift+h' }),
      { bannerNeedsYou: false, bannerBeforeCall: false, openAtLogin: false, shortcut: 'cmd+shift+h' },
    );
  });

  it('accepts each shortcut on the list', () => {
    for (const shortcut of ['ctrl+alt+space', 'ctrl+alt+h', 'cmd+shift+h', 'none']) {
      assert.deepEqual(cleanSettings({ shortcut }), { shortcut });
    }
  });

  it('accepts each appearance on the list, and the default is auto', () => {
    for (const appearance of ['auto', 'light', 'dark']) assert.deepEqual(cleanSettings({ appearance }), { appearance });
    assert.equal(DEFAULT_SETTINGS.appearance, 'auto');
    assert.equal(getSettings().appearance, 'auto');
  });

  it('drops an appearance that is not on the list', () => {
    for (const appearance of ['Dark', 'sepia', '', 1, null, true, ['dark']]) assert.deepEqual(cleanSettings({ appearance }), {}, String(appearance));
  });

  it('saves the appearance with the other settings', () => {
    assert.equal(saveSettings({ appearance: 'dark' }).appearance, 'dark');
    assert.equal(getSettings().appearance, 'dark');
    assert.equal(getSettings().shortcut, DEFAULT_SETTINGS.shortcut);
    saveSettings({ appearance: 'auto' });
  });

  it('drops a shortcut that is not on the list, unknown keys and values of the wrong kind', () => {
    assert.deepEqual(cleanSettings({ shortcut: 'rm -rf' }), {});
    assert.deepEqual(cleanSettings({ shortcut: 1 }), {});
    assert.deepEqual(cleanSettings({ openAtLogin: 'yes', bannerNeedsYou: 1, bannerBeforeCall: null }), {});
    assert.deepEqual(cleanSettings({ evil: true }), {});
    assert.deepEqual(cleanSettings(JSON.parse('{"__proto__":{"shortcut":"none"}}')), {});
  });

  it('gives nothing for input that is not an object', () => {
    for (const input of [null, undefined, 'none', 5, true]) assert.deepEqual(cleanSettings(input), {});
  });
});

describe('the small database', () => {
  it('starts with the default settings and saves a change over them', () => {
    assert.deepEqual(getSettings(), DEFAULT_SETTINGS);
    assert.deepEqual(saveSettings({ openAtLogin: false }), { ...DEFAULT_SETTINGS, openAtLogin: false });
    assert.equal(getSettings().openAtLogin, false);
    assert.equal(getSettings().shortcut, DEFAULT_SETTINGS.shortcut);
  });

  it('remembers what was ticked off', () => {
    assert.equal(dismissedIds().has('abc'), false);
    dismiss('abc', 'A title');
    dismiss('abc', 'A title again');
    assert.deepEqual([...dismissedIds()], ['abc']);
  });

  it('keeps an audit log, newest first, and cuts a long detail', () => {
    audit('first');
    audit('second', 'x'.repeat(900));
    const log = recentAudit(5);
    assert.deepEqual(
      log.map((l) => l.action),
      ['second', 'first'],
    );
    assert.equal(log[0]?.detail.length, 500);
  });
});
