import { HOME_COPY } from './helpers/env-copy.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { it } from 'node:test';
import { controlText, idsIn, installControls, STAGE02_DIR } from './helpers/control.ts';
import { writeFeed } from './helpers/feed.ts';

writeFeed(HOME_COPY);
installControls();

const { Hub, startWatching } = await import('../src/events.ts');
const { gather } = await import('../src/screens.ts');
const { askForm, askMissed } = await import('../src/control.ts');
const { formRows } = await import('../src/forms.ts');
const { parseInterviews } = await import('../src/readers/interviews.ts');
const { riyadhDate } = await import('../src/lib/time.ts');
const { must } = await import('./helpers/util.ts');

const TRACKER = path.join(STAGE02_DIR, 'interview-tracker.csv');
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Row 11 of the made-up tracker, as if it had been written some seconds ago. */
function row(name: string, ago: number): void {
  const lines = fs.readFileSync(TRACKER, 'utf8').split('\n').filter((line) => line !== '' && !line.startsWith('11,'));
  fs.writeFileSync(TRACKER, [...lines, `11,${name},,,B,yes,${riyadhDate(new Date(Date.now() - 86_400_000))},,,,,,,,,`, ''].join('\n'));
  const at = new Date(Date.now() - ago * 1000);
  fs.utimesSync(TRACKER, at, at);
}

it('takes a click back when its row gets another person, although no window asks for anything', async () => {
  row('Dr. Ingrid Solberg', 60);
  gather();
  const shown = must([...formRows(parseInterviews(fs.readFileSync(TRACKER, 'utf8'), new Date()).slots).values()].find((r) => r.no === '11'));
  askForm(shown, new Date());
  assert.equal(idsIn(controlText(), 'f').length, 1);

  const stop = startWatching(new Hub(), 50);
  try {
    await wait(400);
    assert.equal(idsIn(controlText(), 'f').length, 1, 'nothing changed yet');
    row('Mr. Zed Otto', 5);
    await wait(900);
    assert.equal(idsIn(controlText(), 'f').length, 0);
  } finally {
    stop();
  }
});

it('takes a click on "Didn\'t come" back the same way', async () => {
  row('Dr. Ingrid Solberg', 60);
  gather();
  const shown = must([...formRows(parseInterviews(fs.readFileSync(TRACKER, 'utf8'), new Date()).slots).values()].find((r) => r.no === '11'));
  askMissed(shown, new Date());
  assert.equal(idsIn(controlText(), 'm').length, 1);

  const stop = startWatching(new Hub(), 50);
  try {
    await wait(400);
    assert.equal(idsIn(controlText(), 'm').length, 1, 'nothing changed yet');
    row('Mr. Zed Otto', 5);
    await wait(900);
    assert.equal(idsIn(controlText(), 'm').length, 0);
  } finally {
    stop();
  }
});
