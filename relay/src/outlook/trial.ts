// The test of sending from the KFUPM mailbox, for the command line only.
//
//   relay outlook test                  does everything but Send, on the newest message from your own Gmail address
//   relay outlook test --event <id>     the same on a real reply: shows what would have been sent, and to whom
//   relay outlook test --send           two real emails between your own two addresses: one from Gmail to KFUPM,
//                                       and Relay's answer to it from KFUPM Outlook
//
// All three go the same way as a real answer: through the background watcher, with the same checks.
import { config, kfupmUser, recordKfupmTrial, riyadhStamp } from '../config.ts';
import { RelayError, describe } from '../errors.ts';
import { findEvent } from '../events.ts';
import { findFolders, withImap } from '../gmail/imap.ts';
import { sendOwnTest } from '../gmail/send.ts';
import { readThread } from '../gmail/thread.ts';
import { askWatcher, type Outcome } from './post.ts';
import { loadSnapshot } from './thread.ts';

/** The test answer. It ends the way the founder's own emails end. */
const testText = (): string => `Hi,

This is Relay's test answer. It was written and sent by the script through KFUPM Outlook, the way a real one will be: "quotes", an apostrophe that's in the way, and a second paragraph.

A link that should be clickable: https://www.kfupm.edu.sa

Thanks,
${config().signature ?? config().gmail.name}`;

/** Tests shorten these. */
export const trialWaits = { everyMs: 8000, arriveMs: 4 * 60_000 };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface Trial {
  ok: true;
  outcome: Outcome;
  /** The answer as it arrived in Gmail. Null when it had not arrived yet. */
  arrived?: { to: string[]; cc: string[]; subject: string; text: string } | null;
}

/** The answer in Gmail: only the test's own two emails carry this subject. */
async function inGmail(subject: string): Promise<Trial['arrived']> {
  const thread = await withImap(async (client) => {
    const folders = await findFolders(client);
    const lock = await client.getMailboxLock(folders.all, { readOnly: true });
    try {
      const found = await client.search({ from: kfupmUser(), subject }, { uid: true });
      const uid = Array.isArray(found) ? found.at(-1) : undefined;
      if (!uid) return null;
      const m = await client.fetchOne(String(uid), { uid: true, threadId: true }, { uid: true });
      return m ? (m.threadId ?? null) : null;
    } finally {
      lock.release();
    }
  });
  if (!thread) return null;
  const answer = (await readThread(thread)).filter((m) => m.fromAddress === kfupmUser()).at(-1);
  return answer ? { to: answer.to, cc: answer.cc, subject: answer.subject, text: answer.text } : null;
}

/** Tests replace this: the real one reads Gmail. */
export const trialSeams = { arrived: inGmail };

export async function trial(o: { send?: boolean; event?: string; say?: (line: string) => void }): Promise<Trial> {
  if (process.env.RELAY_WAKE === '1') throw new RelayError('not_allowed', 'A wake cannot run the test.');
  if (o.send && o.event) throw new RelayError('usage', 'A test with --send goes between your own two addresses, never to an event.');
  if (!o.send) {
    if (!o.event) return { ok: true, outcome: await askWatcher({ event: '', subject: '', text: testText(), test: 'rehearse' }) };
    const event = findEvent(o.event);
    const subject = loadSnapshot(event.id).subject;
    return { ok: true, outcome: await askWatcher({ event: event.id, subject, text: testText(), test: 'rehearse' }) };
  }
  const subject = `Relay test ${riyadhStamp(new Date(), true)}`;
  await sendOwnTest(subject);
  o.say?.(`1 of 2: "${subject}" left Gmail for ${kfupmUser()}. Waiting until it is in the KFUPM inbox...`);
  const until = Date.now() + trialWaits.arriveMs;
  let outcome: Outcome | null = null;
  while (!outcome) {
    try {
      outcome = await askWatcher({ event: '', subject, text: testText(), test: 'send' });
    } catch (e) {
      if (describe(e).code !== 'not_there_yet' || Date.now() > until) throw e;
      await sleep(trialWaits.everyMs);
    }
  }
  o.say?.(`2 of 2: the answer from KFUPM Outlook: ${outcome.sent === 'yes' ? 'it is in Sent Items' : `not confirmed (${outcome.message ?? 'unknown'})`}. Looking for it in Gmail...`);
  let arrived: Trial['arrived'] = null;
  while (!arrived && Date.now() < until + trialWaits.arriveMs) {
    arrived = await trialSeams.arrived(subject);
    if (!arrived) await sleep(trialWaits.everyMs);
  }
  // Only a test that ran to the end lets "send from the university mailbox" count: the answer left Outlook and
  // was seen arriving in Gmail. See kfupmNow() in config.ts.
  if (outcome.sent === 'yes' && arrived) {
    recordKfupmTrial();
    o.say?.('The two-message test is done. Relay may now send from the KFUPM mailbox, when your settings allow it and Relay is live.');
  } else o.say?.('The test did not finish, so Relay will not send from the KFUPM mailbox. Run ./relay outlook test --send again.');
  return { ok: true, outcome, arrived };
}
