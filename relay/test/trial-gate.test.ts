// Sending from the university mailbox needs both: the switch in the settings, and the two-message test done once.
import './env.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import * as act from '../src/actions.ts';
import { kfupmNow, kfupmTrialDone } from '../src/config.ts';
import { waiting } from '../src/outlook/post.ts';
import { trial, trialSeams, trialWaits } from '../src/outlook/trial.ts';
import { pollOnce } from '../src/outlook/watch.ts';
import { TEXT, answers, arrives, eventOf, scene } from './answering.ts';
import { KIT, TRIAL_FILE, setKfupm } from './env.ts';
import { GMAIL, ME, refresh, server } from './fake-outlook.ts';

scene();
trialWaits.everyMs = 20;
trialWaits.arriveMs = 3000;

/** Runs the two-message test with the watcher looking whenever an answer waits for it. */
async function runTrial(arrives_: boolean) {
  const said: string[] = [];
  let subject = '';
  trialSeams.arrived = async () => (arrives_ ? { to: [GMAIL.address], cc: [ME.address], subject, text: TEXT } : null);
  let over = false;
  const work = trial({
    send: true,
    say: (line) => {
      said.push(line);
      const sent = /^1 of 2: "([^"]+)" left Gmail/.exec(line);
      if (!sent) return;
      subject = sent[1] as string;
      arrives({ from: GMAIL, to: [ME], cc: [], subject });
    },
  }).finally(() => (over = true));
  while (!over) {
    if (waiting()) {
      await refresh();
      await pollOnce({ serve: true });
    }
    await new Promise((r) => setTimeout(r, 10));
  }
  return { result: await work, said };
}

test('with the switch on and no test done, nothing is sent and the status says why', async () => {
  fs.rmSync(TRIAL_FILE, { force: true });
  assert.equal(kfupmTrialDone(), false);
  assert.equal(kfupmNow().send, false);
  assert.match(act.status().kfupmAnswers, /do the two-message test first/);
  const id = await eventOf(arrives());
  const r = await answers(act.replyToEvent(id, TEXT));
  assert.match(r.message ?? '', /cannot send from the KFUPM mailbox yet/);
  assert.equal(server.pressed, 0);
});

test('a test whose answer is not seen arriving in Gmail does not count', async () => {
  trialWaits.arriveMs = 500;
  try {
    const { said } = await runTrial(false);
    assert.match(said.at(-1) ?? '', /did not finish/);
    assert.equal(kfupmNow().send, false);
    assert.ok(!fs.existsSync(TRIAL_FILE));
  } finally {
    trialWaits.arriveMs = 3000;
  }
});

test('a test that ran to the end lets Relay send, for those two addresses only, and only with the switch on', async () => {
  const { said, result } = await runTrial(true);
  assert.equal(result.outcome.sent, 'yes');
  assert.match(said.at(-1) ?? '', /test is done/);
  assert.equal(kfupmNow().send, true);
  setKfupm({ send: false });
  assert.equal(kfupmNow().send, false, 'the switch still decides');
  setKfupm({ send: true });
  fs.writeFileSync(TRIAL_FILE, JSON.stringify({ gmail: KIT.email.gmail, kfupm: 's111111111@kfupm.edu.sa' }));
  assert.equal(kfupmNow().send, false, 'another address needs its own test');
  fs.writeFileSync(TRIAL_FILE, 'half a fi');
  assert.equal(kfupmNow().send, false);
});
