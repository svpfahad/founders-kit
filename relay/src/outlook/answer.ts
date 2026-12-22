// Answers one message in the KFUPM mailbox through Outlook's own page, step by step. The order of the steps is what
// keeps it safe: everything that can stop an answer comes before Send, the request is marked just before the click,
// and after the click nothing is ever tried a second time.
import type { Page } from 'playwright-core';
import { RelayError, describe } from '../errors.ts';
import { answerForm, dropAnswer, focusCc, inCc, leaveQuestion, startAnswer, writeAnswer, type FormRead } from './compose.ts';
import type { PaneRead } from './page.ts';
import type { TabRow } from './watch.ts';

/** What the reader's page offers for this. Every step is refused once the page is anywhere but on Outlook. */
export interface Hands {
  page: Page;
  on<T>(fn: () => Promise<T>): Promise<T>;
  /** The rows of a folder, newest first, read down to the first one `reached` accepts. Throws when it cannot be read that far. */
  folder(name: 'sent items' | 'drafts', reached: (row: TabRow, all: TabRow[]) => boolean): Promise<TabRow[]>;
  /** Goes to the inbox and opens this message. */
  open(row: TabRow): Promise<PaneRead>;
  /** Loads the inbox afresh. */
  reload(): Promise<void>;
  /** Says that the work goes on, so that nobody takes it for stuck. */
  beat(): void;
}

export interface AnswerJob {
  /** The message to answer, as the inbox lists it. */
  row: TabRow;
  how: 'Reply' | 'Reply all';
  /** The answer, line by line. */
  lines: string[];
  /** This address must get the email too: it is put in Cc when the form does not have it. */
  copy: string;
  /** Sent Items and Drafts are read back to this time, as Outlook shows it. */
  since: string;
  /** Looks at the emails sent since then and at the drafts. Throws when the message is answered already or the founder is writing there. */
  before(sent: TabRow[], drafts: TabRow[]): void;
  /** Is this the message the answer was written for? Returns why not, or null. */
  opened(pane: PaneRead): string | null;
  /** A conversation Sent Items is read down to as well, when that is further than to their message. */
  conv?: string;
  /** Looks at the filled form. Returns why it must not go out, or null. */
  judge(form: FormRead, pane: PaneRead): string | null;
  /** The last look at everything that can forbid it, right before Send. Throws to stop. */
  lastCheck(form: FormRead): void;
  /** Marks the request as "Send is being pressed". Throws when the request was taken back or took too long. */
  arm(): void;
  /** Takes that mark away: Send was not pressed after all. */
  disarm(): void;
  /** False: everything but Send (a rehearsal). The form is then thrown away. */
  send: boolean;
  /** For the test between the founder's own two addresses: what the page showed after Send, step by step. */
  trace?(line: string): void;
}

export interface Answered {
  /** 'yes': Outlook shows it in Sent Items. 'unsure': Send was pressed, and it is not to be seen there. 'no': a rehearsal. */
  sent: 'yes' | 'unsure' | 'no';
  form: FormRead;
  why?: string;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Tests shorten these. */
export const waits = {
  pickerMs: 1200,
  settleMs: 400,
  settleTries: 12,
  /** How often, and how many times, Relay looks whether the form closed after Send. */
  closeMs: 500,
  closeTries: 40,
  /** How often, and how many times, it looks for the email in Sent Items. Outlook can hold an email back for 10 seconds. */
  proofMs: 3000,
  proofTries: 9,
};

export const stop = (why: string): never => {
  throw new RelayError('outlook_not_sent', `Not sent: ${why}.`);
};

/** Added to the reason when the form could not be thrown away: the draft would stop every later answer there. */
export const DRAFT_LEFT = 'The draft Relay had started is still in Outlook\'s Drafts.';

/**
 * Does Sent Items show an email in this conversation that left after `since`, the newest time it showed before Send?
 * An older one can come into view only now, because Outlook draws a long list bit by bit: it proves nothing.
 */
export function newlySent(convId: string, since: string, before: TabRow[], now: TabRow[]): boolean {
  const late = (rows: TabRow[]) => rows.filter((r) => r.convId === convId && !r.draft && r.time && r.time >= since).length;
  return late(now) > late(before);
}

export async function answerLive(h: Hands, job: AnswerJob): Promise<Answered> {
  const evaluate = <A, T>(fn: (arg: A) => T | Promise<T>, arg: A): Promise<T> => {
    h.beat();
    return h.on(() => h.page.evaluate(fn as never, arg as never) as Promise<T>);
  };
  const read = async (): Promise<FormRead> => (await evaluate(answerForm, null)).form;
  /** The form once two looks in a row show the same: Outlook fills in names a moment later. */
  const settled = async (): Promise<FormRead> => {
    let form = await read();
    for (let i = 0; i < waits.settleTries; i++) {
      await sleep(waits.settleMs);
      const next = await read();
      if (JSON.stringify(next) === JSON.stringify(form)) return next;
      form = next;
    }
    return stop('the answer form kept changing');
  };
  const older = (r: TabRow) => Boolean(r.time && r.time < job.since);
  const dropped = () => evaluate(dropAnswer, undefined).catch(() => false);
  const withDraft = (e: unknown) => {
    const d = describe(e);
    return new RelayError(d.code === 'error' ? 'outlook_not_sent' : d.code, `${d.message} ${DRAFT_LEFT}`);
  };

  // A form that is still open was left by an earlier failure. On a fresh page there is none.
  if ((await read()).forms > 0) await h.reload();
  const sentBefore = await h.folder('sent items', job.conv ? (last, all) => older(last) && all.some((r) => r.convId === job.conv) : older);
  job.before(sentBefore, await h.folder('drafts', older));

  const pane = await h.open(job.row);
  if (!pane.ok) stop(pane.why ?? 'the message could not be opened');
  const other = job.opened(pane);
  if (other) stop(other);

  let form: FormRead;
  /** The form on the page is the one Relay opened: only that one is ever filled or thrown away. */
  let ours = false;
  try {
    const started = await evaluate(startAnswer, job.how);
    ours = started.ours;
    if (started.why) stop(started.why);
    const notWritten = await evaluate(writeAnswer, job.lines);
    if (notWritten) stop(notWritten);
    form = await settled();
    if (![...form.to, ...form.cc].some((p) => p.address === job.copy)) {
      // Real key strokes, because Outlook looks a typed address up. The cursor is checked before each of them.
      if (!(await evaluate(focusCc, undefined))) stop('the Cc line did not take the cursor');
      await h.on(() => h.page.keyboard.insertText(job.copy));
      await sleep(waits.pickerMs);
      if (!(await evaluate(inCc, undefined))) stop('the cursor left the Cc line');
      await h.on(() => h.page.keyboard.insertText(';'));
      await sleep(waits.pickerMs);
      form = await settled();
    }
    const wrong = job.judge(form, pane);
    if (wrong) stop(wrong);
    if (!job.send) {
      if (!(await dropped())) stop('the form of the rehearsal did not close'); // tried once more below
      return { sent: 'no', form };
    }
    job.lastCheck(form);
    job.arm();
  } catch (e) {
    // Nothing was pressed: the form and its draft are taken away again.
    if (ours && !(await dropped())) throw withDraft(e);
    throw e;
  }

  let pressed: boolean;
  try {
    pressed = (await evaluate(answerForm, form)).pressed;
  } catch {
    return { sent: 'unsure', form, why: 'the page stopped answering while Send was pressed' };
  }
  if (!pressed) {
    job.disarm();
    const changed = new RelayError('outlook_not_sent', 'Not sent: the form changed in the last moment.');
    throw (await dropped()) ? changed : withDraft(changed);
  }

  // Send is pressed. From here on the answer counts as sent, unless Outlook plainly shows that it is not.
  const pressedAt = Date.now();
  const trace = (line: string) => job.trace?.(`${((Date.now() - pressedAt) / 1000).toFixed(1)} s after Send: ${line}`);
  const newest = [job.since, ...sentBefore.map((r) => r.time ?? '')].sort().at(-1) as string;
  let why = 'it did not show up in Sent Items';
  /** One look for the email. Going through Drafts first makes Outlook draw Sent Items afresh. */
  const left = async (): Promise<boolean> => {
    const here = (rows: TabRow[]) => rows.filter((r) => r.convId === job.row.convId);
    const times = (rows: TabRow[]) => (here(rows).length > 0 ? here(rows).map((r) => r.time ?? 'no time').join(', ') : 'nothing');
    const drafts = await h.folder('drafts', older);
    const sent = await h.folder('sent items', older);
    trace(`in this conversation, Drafts shows ${times(drafts)}; Sent Items shows ${times(sent)}`);
    // As long as its draft is there the email has not left, or Outlook still holds it back.
    why = here(drafts).length > 0 ? 'its draft is still in Drafts' : 'it did not show up in Sent Items';
    return here(drafts).length === 0 && newlySent(job.row.convId, newest, sentBefore, sent);
  };
  const shows = async (): Promise<boolean> => {
    for (let i = 0; i < waits.proofTries; i++) {
      if (i > 0) await sleep(waits.proofMs);
      // A folder that does not open this once is no answer either way: the next look may see it.
      const seen = await left().catch((e) => {
        why = `Outlook's folders could not be read after Send (${describe(e).message})`;
        return false;
      });
      if (seen) return true;
    }
    return false;
  };
  /** Follows the email until it shows in Sent Items. 'no' only for a question that is known to come instead of sending. */
  const follow = async (): Promise<{ sent: 'yes' } | { sent: 'unsure' | 'no'; why: string }> => {
    let closed = false;
    let asked = '';
    for (let i = 0; i < waits.closeTries && !closed; i++) {
      await sleep(waits.closeMs);
      closed = (await read()).forms === 0;
      const question = closed ? null : await evaluate(leaveQuestion, undefined);
      if (!question) continue;
      if (question.text !== asked) trace(`Outlook says "${question.text}"${question.back ? '; the way back was chosen' : ''}`);
      asked = question.text;
      if (!question.back) continue; // nothing was clicked: it may be about the email that is on its way
      // Only a form that stays as it was, with Send ready to be pressed again, is an email that has not left; a form
      // that closes after all is looked for in Sent Items like any other.
      for (let k = 0; k < waits.settleTries && !closed; k++) {
        await sleep(waits.settleMs);
        closed = (await read()).forms === 0;
      }
      if (closed) break;
      if (JSON.stringify(await read()) !== JSON.stringify(form)) return { sent: 'unsure', why: `Outlook asked "${asked}", and the form changed after that` };
      if (!(await dropped())) return { sent: 'unsure', why: `Outlook asked "${asked}", and the form did not close` };
      return (await shows()) ? { sent: 'yes' } : { sent: 'no', why: `Outlook asked "${asked}" instead of sending` };
    }
    trace(closed ? 'the form is closed' : 'the form is still open');
    const said = asked ? `, and Outlook said "${asked}"` : '';
    if (!closed) return { sent: 'unsure', why: `the form stayed open after Send${said}` };
    return (await shows()) ? { sent: 'yes' } : { sent: 'unsure', why: `${why}${said}` };
  };
  const end = await follow().catch(() => ({ sent: 'unsure' as const, why: 'the page stopped answering after Send was pressed' }));
  if (end.sent === 'no') {
    job.disarm();
    return stop(end.why);
  }
  return { form, ...end };
}
