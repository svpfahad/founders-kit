// Sends email through Gmail's SMTP server. Every send in Relay goes through `deliver`, so the rules
// (Cc on every email, watch mode, dashboard switches, daily limit) are checked in exactly one place.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import nodemailer from 'nodemailer';
import { FILES, HOME_DIR, config, ensureHome, isOwnAddress, isProtected, kfupmUser } from '../config.ts';
import { readMode, sendBlock } from '../control.ts';
import { RelayError } from '../errors.ts';
import { doNotContact } from '../donotcontact.ts';
import { isAddress, normalise } from '../prospects.ts';
import { getSecret } from '../secrets.ts';
import { refuseInTest } from '../testrun.ts';
import { addSentLine, keepAnswer } from '../sentlog.ts';
import { openStopFor } from '../stops.ts';
import { findFolders, loadSentIndex, recordOwnSend, refreshSentIndex, sentInLast24h, withImap } from './imap.ts';

export interface Outgoing {
  kind: 'new' | 'reply' | 'queue';
  to: string;
  cc?: string[];
  subject: string;
  /** The new text. The content rules are checked on this only. */
  text: string;
  /** The message being answered, added under the text unchecked (it is the other side's words). */
  quote?: string;
  inReplyTo?: string | null;
  references?: string[];
  /** Keep a draft and send nothing, even in live mode (for answers that need the founder's eye first). */
  draftOnly?: boolean;
  /** What this send belongs to, for the log. */
  eventId?: string;
  threadId?: string | null;
  qno?: string;
}

export interface Prepared {
  from: string;
  to: string;
  cc: string[];
  subject: string;
  text: string;
  inReplyTo: string | null;
  references: string[];
}

export interface SendResult {
  ok: true;
  sent: boolean;
  /** True when Relay is in watch mode: the email was kept as a draft file, not sent. */
  drafted: boolean;
  to: string;
  cc: string[];
  messageId?: string;
  draftFile?: string;
  /** Why a draft was kept although Relay is in live mode. */
  held?: string;
  /** Send was pressed in Outlook and it could not be seen how that went. It counts as sent and is never tried again. */
  unsure?: string;
  /** The same, and nobody has told the founder yet. */
  untold?: true;
  /** The email left, but this could not be written down (a full disk, a list that cannot be written to). */
  unrecorded?: string;
}

// Anything in square or curly brackets, or a word in angle brackets, is a template slot that was never filled.
const PLACEHOLDER = /\[[^\]\n]{1,60}\]|\{\{|\}\}|<[A-Za-z][A-Za-z ]{1,30}>/;
// The kit's rule: calls are on Google Meet only. An email never offers a phone or WhatsApp call.
const CALL_WORDS =
  /phone\s*calls?\b|\b(by|over the|on the|via) (tele)?phone\b|\bphone or\b|\bor (tele)?phone\b|,\s*phone\b|whats\s?app|\btelephone\b|\b(your|my) (mobile|cell)\b|\bcell ?phone\b|\bmobile number\b|\bring (you|me)\b/i;

/** The line every email and draft of Relay ends with. Added here, never left to whoever writes the text. */
export const AGENT_NOTE = 'Note: My AI agent sent this email automatically on my behalf.';

/** The text ending with AGENT_NOTE after an empty line, once, however often it has passed through here. */
export function withAgentNote(text: string): string {
  const body = text.split('\n').filter((line) => line.trim() !== AGENT_NOTE).join('\n').trim();
  return `${body}\n\n${AGENT_NOTE}`;
}

/**
 * The rules every outgoing text must pass, whichever mailbox sends it. Returns the text, trimmed, with AGENT_NOTE
 * under it. Throws when a rule is broken.
 */
export function checkContent(kind: Outgoing['kind'], subject: string, raw: string): string {
  const full = withAgentNote(raw.replace(/\r\n/g, '\n'));
  // The rules below are about what was written: the fixed line does not make a short text long enough.
  const text = full.slice(0, -AGENT_NOTE.length).trim();
  if (text.length < 20) throw new RelayError('no_text', 'The message text is missing or too short. Nothing sent.');
  // A reply keeps the other side's subject, which may carry a tag such as "[EXTERNAL]": only new subjects are checked.
  if (PLACEHOLDER.test(text) || (kind !== 'reply' && PLACEHOLDER.test(subject))) throw new RelayError('placeholder', 'The text holds a template placeholder (something in [brackets], {{braces}} or <angle brackets>). Nothing sent.');
  if (CALL_WORDS.test(text)) {
    throw new RelayError('rule_meet_only', 'The text mentions a phone or WhatsApp call. Calls are on Google Meet only: reword it without the words phone or WhatsApp. Nothing sent.');
  }
  return full;
}

/** Checks and completes an email before it can be sent or drafted. Throws when a rule is broken. */
export function prepare(o: Outgoing): Prepared {
  const cfg = config();
  const to = normalise(o.to);
  if (!isAddress(to)) throw new RelayError('bad_address', `"${o.to}" is not one email address.`);
  if (isOwnAddress(to)) throw new RelayError('bad_address', 'That is one of your own addresses.');
  if (isProtected(to)) throw new RelayError('protected_address', `Not sent: ${to} is an address Relay never writes to (neverWriteTo, the witness or the confirmation address in the settings).`);

  const always = normalise(cfg.alwaysCc);
  const cc: string[] = [];
  for (const raw of o.cc ?? []) {
    const a = normalise(raw);
    if (!isAddress(a)) throw new RelayError('bad_address', `Cc "${raw}" is not an email address.`);
    if (a !== to && a !== normalise(cfg.gmail.user) && !isProtected(a) && !cc.includes(a)) cc.push(a);
  }
  if (!cc.includes(always)) cc.push(always);
  if (!cc.includes(always)) throw new RelayError('cc_missing', 'The KFUPM address is not in Cc. Nothing sent.');

  // The founder's "do not contact" marks hold for every email, a draft included: such a person gets nothing from Relay.
  const blocked = doNotContact();
  for (const a of [to, ...cc]) {
    const hit = blocked.match(a);
    if (hit) throw new RelayError('do_not_contact', `Not sent: ${hit.who} is marked "do not contact" in the founder's files. This person gets no message.`);
  }

  const subject = o.subject.trim();
  if (!subject) throw new RelayError('no_subject', 'The subject is empty. Nothing sent.');
  if (/[\r\n]/.test(subject) || subject.length > 250) throw new RelayError('bad_subject', 'The subject must be one line of at most 250 characters.');

  const text = checkContent(o.kind, subject, o.text);

  const references = (o.references ?? []).filter((r) => /^<[^<>\s]+>$/.test(r));
  const inReplyTo = o.inReplyTo && /^<[^<>\s]+>$/.test(o.inReplyTo) ? o.inReplyTo : null;
  if (o.kind === 'reply' && !inReplyTo) throw new RelayError('no_thread', 'A reply needs the message it answers. Nothing sent.');

  const full = o.quote?.trim() ? `${text}\n\n${o.quote.replace(/\r\n/g, '\n').trim()}` : text;
  return { from: `"${cfg.gmail.name}" <${cfg.gmail.user}>`, to, cc, subject, text: full, inReplyTo, references };
}

/** Tests replace these: the read of the Sent folder, and the look for one message in it. */
export const sendSeams = {
  freshIndex: (): ReturnType<typeof freshIndex> => freshIndex(),
  findSent: (messageId: string): Promise<boolean> =>
    withImap(async (client) => {
      const folders = await findFolders(client);
      const lock = await client.getMailboxLock(folders.sent, { readOnly: true });
      try {
        const found = await client.search({ header: { 'message-id': messageId } }, { uid: true });
        return Array.isArray(found) && found.length > 0;
      } finally {
        lock.release();
      }
    }),
};

/**
 * May Gmail have taken the email although the send ended in an error? Not when the server answered with a refusal, or
 * the line was never open. A line that broke after that leaves it open: the server's "OK" may be what got lost.
 */
export function mayHaveGone(e: unknown): boolean {
  const err = e as { responseCode?: number; code?: string; message?: string };
  if (err.responseCode) return false;
  if (['EDNS', 'EAUTH', 'ENOAUTH', 'ETLS', 'EENVELOPE', 'ESTREAM', 'EMESSAGE'].includes(err.code ?? '')) return false;
  return !/ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|Greeting never received|Connection timeout/i.test(err.message ?? '');
}

type Transport = { sendMail(mail: Record<string, unknown>): Promise<{ messageId?: string; accepted?: unknown[]; rejected?: unknown[]; response?: string }>; close(): void };

export function openTransport(): Transport {
  // Tests set RELAY_FAKE_SMTP to a file: each "sent" email is appended there instead of going out.
  const fake = process.env.RELAY_FAKE_SMTP;
  if (fake) {
    // The fake server is for tests only: with Relay's real data folder it would log emails as sent that never left.
    if (HOME_DIR === path.join(os.homedir(), '.relay')) throw new RelayError('test_only', 'RELAY_FAKE_SMTP is set, but this is the real Relay folder. Unset it.');
    let n = 0;
    return {
      async sendMail(mail) {
        if (process.env.RELAY_FAKE_SMTP_FAIL && String(mail.to).includes(process.env.RELAY_FAKE_SMTP_FAIL)) {
          throw Object.assign(new Error('550 5.4.5 Daily user sending limit exceeded'), { responseCode: 550, response: '550 5.4.5 Daily user sending limit exceeded' });
        }
        fs.appendFileSync(fake, JSON.stringify(mail) + '\n');
        // The server has the email, and the line breaks before its "OK" arrives.
        if (process.env.RELAY_FAKE_SMTP_DROP && String(mail.to).includes(process.env.RELAY_FAKE_SMTP_DROP)) {
          throw Object.assign(new Error('Connection closed unexpectedly'), { code: 'ECONNECTION' });
        }
        return { messageId: `<fake-${++n}@relay.test>`, accepted: [mail.to], rejected: [] };
      },
      close() {},
    };
  }
  refuseInTest('mail server');
  return nodemailer.createTransport({
    host: 'smtp.gmail.com',
    port: 465,
    secure: true,
    auth: { user: config().gmail.user, pass: getSecret('gmail-app-password') },
    // A stuck connection gives up within a minute, well inside the time a reply's lock is held.
    connectionTimeout: 30_000,
    greetingTimeout: 30_000,
    socketTimeout: 60_000,
  }) as unknown as Transport;
}

function logSend(entry: Record<string, unknown>): void {
  addSentLine(entry);
}

/**
 * Writes down that an email has left. Never throws: an error here would be taken for "not sent", and the email
 * would go out a second time. Returns what could not be written down, or nothing.
 */
function record(sent: { to: string; recipients: number; subject: string }, line: Record<string, unknown>): string | undefined {
  const missed: string[] = [];
  const attempt = (name: string, work: () => void) => {
    try {
      work();
    } catch {
      missed.push(name);
    }
  };
  attempt('the list of sent emails', () => logSend(line));
  attempt('the count of sent emails', () => recordOwnSend(sent));
  return missed.length > 0 ? missed.join(' and ') : undefined;
}

function writeDraft(p: Prepared, o: Outgoing): string {
  ensureHome();
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const file = path.join(FILES.outbox, `${stamp}-${o.kind}-${p.to.replace(/[^a-z0-9@._-]/gi, '_')}.txt`);
  const head = [`To: ${p.to}`, `Cc: ${p.cc.join(', ')}`, `Subject: ${p.subject}`, ...(p.inReplyTo ? [`In-Reply-To: ${p.inReplyTo}`] : []), ...(o.eventId ? [`Event: ${o.eventId}`] : [])];
  fs.writeFileSync(file, `${head.join('\n')}\n\n${p.text}\n`, { mode: 0o600 });
  return file;
}

/** The sent index, read again from Gmail when the local copy is older than 10 minutes, or than `maxAgeMs`. */
export async function freshIndex(maxAgeMs = 10 * 60_000) {
  let index = loadSentIndex();
  const age = index.updatedAt ? Date.now() - new Date(index.updatedAt).getTime() : Infinity;
  if (age >= maxAgeMs && !process.env.RELAY_FAKE_SMTP) index = await withImap((client) => refreshSentIndex(client));
  return index;
}

/** A sender that keeps one SMTP connection for several emails (the queue). Always call close(). */
export function openSender() {
  let transport: Transport | null = null;
  return {
    async deliver(o: Outgoing): Promise<SendResult> {
      const keep = (p: Prepared): SendResult => {
        const stop = readMode() === 'watch' || o.draftOnly ? null : openStopFor([p.to, ...p.cc]);
        const draftFile = writeDraft(p, o);
        logSend({ kind: o.kind, to: p.to, cc: p.cc, subject: p.subject, drafted: true, eventId: o.eventId, thread: o.threadId, qno: o.qno });
        return { ok: true, sent: false, drafted: true, to: p.to, cc: p.cc, draftFile, ...(stop ? { held: `a mail of ${stop.address} may ask you to stop writing, and its note is open (./relay notes close ${stop.event})` } : {}) };
      };
      /** Everything that can forbid the email. Null: keep a draft. */
      const allowed = (): Prepared | null => {
        const p = prepare(o);
        if (readMode() === 'watch' || o.draftOnly) return null;
        if (openStopFor([p.to, ...p.cc])) return null;
        const block = sendBlock('email');
        if (block) throw new RelayError('blocked', `Not sent: ${block}.`);
        return p;
      };
      if (!allowed()) return keep(prepare(o));
      const used = sentInLast24h(await sendSeams.freshIndex());
      const limit = config().limits.emailsPer24h;
      if (used >= limit) throw new RelayError('daily_limit', `Not sent: ${used} emails left this account in the last 24 hours and the limit is ${limit}.`);
      // Reading the Sent folder can take a minute. A pause, watch mode or a new mark set meanwhile still holds, so all
      // of it is asked again directly before the email goes.
      const p = allowed();
      if (!p) return keep(prepare(o));

      transport ??= openTransport();
      // Relay's own Message-ID, so that the email can be looked for when nobody knows whether it left.
      const ownId = `<relay-${crypto.randomUUID()}@${config().gmail.user.split('@')[1]}>`;
      const counted = { to: p.to, recipients: 1 + p.cc.length, subject: p.subject };
      const line = { kind: o.kind, to: p.to, cc: p.cc, subject: p.subject, eventId: o.eventId, thread: o.threadId, qno: o.qno };
      // Built for what was sent only. The text is kept: their next mail quotes it.
      const result = (messageId: string | undefined, unrecorded: string | undefined, unsure?: string): SendResult => {
        keepAnswer(p.to, p.text);
        return { ok: true, sent: true, drafted: false, to: p.to, cc: p.cc, ...(messageId ? { messageId } : {}), ...(unrecorded ? { unrecorded } : {}), ...(unsure ? { unsure } : {}) };
      };
      let info;
      try {
        info = await transport.sendMail({
          messageId: ownId,
          from: p.from,
          to: p.to,
          cc: p.cc,
          subject: p.subject,
          text: p.text,
          ...(p.inReplyTo ? { inReplyTo: p.inReplyTo } : {}),
          ...(p.references.length ? { references: p.references } : {}),
        });
      } catch (e) {
        const err = e as { response?: string; responseCode?: number; message?: string };
        const response = String(err.response ?? err.message ?? e).split('\n')[0] ?? '';
        if (mayHaveGone(e)) {
          transport.close();
          transport = null;
          const found = await sendSeams.findSent(ownId).catch(() => false);
          if (found) return result(ownId, record(counted, { ...line, messageId: ownId }));
          // It counts as sent: for the limits, for "already answered", and it is never tried again.
          return result(ownId, record(counted, { ...line, messageId: ownId, unsure: true }), `The line to Gmail broke (${response}). The email may have gone out: look in Sent first. Do not send it again.`);
        }
        logSend({ kind: o.kind, to: p.to, subject: p.subject, failed: response, eventId: o.eventId, qno: o.qno });
        if (/5\.4\.5|sending (quota|limit)|limit exceeded|too many/i.test(response)) throw new RelayError('gmail_limit', `Gmail refused: ${response}`);
        if (err.responseCode === 535 || /5\.7\.8|username and password not accepted/i.test(response)) {
          throw new RelayError('gmail_login_failed', 'Gmail refused the app password. Run: ./relay setup gmail');
        }
        throw new RelayError('smtp_failed', `Gmail did not accept the email: ${response}`);
      }
      if (Array.isArray(info.rejected) && info.rejected.length > 0 && !(info.accepted ?? []).length) {
        throw new RelayError('smtp_failed', `Gmail rejected the address ${p.to}.`);
      }
      return result(info.messageId, record(counted, { ...line, messageId: info.messageId }));
    },
    close(): void {
      transport?.close();
      transport = null;
    },
  };
}

/**
 * The first half of the test of the KFUPM mailbox: one fixed email from the founder's Gmail to their own KFUPM address, and
 * to nobody else. It is the only email that leaves in watch mode, and only the command line can ask for it.
 */
export async function sendOwnTest(subject: string): Promise<void> {
  if (process.env.RELAY_WAKE === '1') throw new RelayError('not_allowed', 'A wake cannot send a test email.');
  const block = sendBlock('email');
  if (block) throw new RelayError('blocked', `Not sent: ${block}.`);
  const transport = openTransport();
  let messageId: string | undefined;
  try {
    const cfg = config();
    const info = await transport.sendMail({
      from: `"${cfg.gmail.name}" <${cfg.gmail.user}>`,
      to: kfupmUser(),
      subject,
      text: withAgentNote('This is a test by Relay between your own two addresses, sent from your Gmail account to your KFUPM mailbox.\n\nRelay now answers it from KFUPM Outlook. You can delete both emails.'),
    });
    messageId = info.messageId;
  } catch (e) {
    throw new RelayError('smtp_failed', `Gmail did not accept the test email: ${String((e as Error).message ?? e).split('\n')[0]}`);
  } finally {
    transport.close();
  }
  record({ to: kfupmUser(), recipients: 1, subject }, { kind: 'test', to: kfupmUser(), cc: [], subject, messageId });
}

/** Sends (or, in watch mode, drafts) one email. */
export async function deliver(o: Outgoing): Promise<SendResult> {
  const sender = openSender();
  try {
    return await sender.deliver(o);
  } finally {
    sender.close();
  }
}
