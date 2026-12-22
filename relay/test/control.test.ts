import './env.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { parseControls, readMode, sendBlock, writeMode } from '../src/control.ts';
import { RUNNING, STAGE, setControl } from './env.ts';

const now = new Date('2026-12-21T09:00:00Z'); // 12:00 in Riyadh

test('running with all channels on', () => {
  const c = parseControls(RUNNING, now);
  assert.equal(c.paused, false);
  assert.deepEqual(c.channels, { email: true, linkedin: true, whatsapp: true });
});

test('paused until the founder resumes', () => {
  assert.equal(parseControls('Autopilot: PAUSED until the founder resumes\n', now).paused, true);
});

test('a timed pause ends when its time has passed (Riyadh time)', () => {
  assert.equal(parseControls('Autopilot: PAUSED until 2026-12-21 13:00 Riyadh\n', now).paused, true);
  assert.equal(parseControls('Autopilot: PAUSED until 2026-12-21 11:59 Riyadh\n', now).paused, false);
});

test('a channel switched off is read', () => {
  const c = parseControls(RUNNING.replace('- Email: ON', '- Email: OFF'), now);
  assert.equal(c.channels.email, false);
  assert.equal(c.channels.linkedin, true);
});

test('sendBlock gives the reason, or null when sending is allowed', () => {
  setControl(RUNNING);
  assert.equal(sendBlock('email'), null);
  setControl(RUNNING.replace('- Email: ON', '- Email: OFF'));
  assert.match(sendBlock('email') ?? '', /switched off/);
  setControl('Autopilot: PAUSED until the founder resumes\n');
  assert.match(sendBlock('email') ?? '', /paused/);
  setControl(RUNNING);
});

test('when the dashboard file is missing or a line cannot be understood, sending is held', () => {
  fs.rmSync(path.join(STAGE, 'dashboard-control.md'));
  assert.match(sendBlock('email') ?? '', /cannot be read/);
  setControl('## Channels\n- Email: ON\n');
  assert.match(sendBlock('email') ?? '', /no readable "Autopilot:" line/);
  setControl(RUNNING.replace('- Email: ON', '- Email: OFF until Monday'));
  assert.match(sendBlock('email') ?? '', /no readable line for the email channel/);
  setControl(RUNNING);
  assert.equal(sendBlock('email'), null);
});

test('the mode is watch until it is set to live', () => {
  assert.equal(readMode(), 'watch');
  writeMode('live');
  assert.equal(readMode(), 'live');
  writeMode('watch');
  assert.equal(readMode(), 'watch');
});
