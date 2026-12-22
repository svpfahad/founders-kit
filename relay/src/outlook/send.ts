// Answers to KFUPM threads: kept as a draft file for the founder, or handed to the background watcher, which sends them
// through Outlook's own page (post.ts). They are sent only in live mode with "kfupm.send" switched on in the settings.
import fs from 'node:fs';
import path from 'node:path';
import { FILES, config, ensureHome, isOwnAddress, isProtected, kfupmNow, kfupmUser } from '../config.ts';
import { readMode } from '../control.ts';
import { RelayError } from '../errors.ts';
import { arrivedAt, type RelayEvent } from '../events.ts';
import { checkContent, freshIndex, type SendResult } from '../gmail/send.ts';
import { addressesIn, doNotContact } from '../donotcontact.ts';
import { isAddress, normalise } from '../prospects.ts';
import { addSentLine } from '../sentlog.ts';
import { askWatcher, newerFrom, peopleOn, sayNewer } from './post.ts';
import type { OutlookSnapshot } from './thread.ts';

/** True when answers from the KFUPM mailbox really go out. */
export const kfupmSends = () => readMode() === 'live' && kfupmNow().send;

/**
 * A person marked "do not contact" among the others on a KFUPM message, or null. Outlook shows those as names,
 * sometimes with the address, so both are compared. A Reply all would reach them.
 */
export function blockedOnMessage(snapshot: OutlookSnapshot): string | null {
  const blocked = doNotContact();
  for (const p of peopleOn(snapshot)) {
    const hit = blocked.match(p.address, p.name);
    if (hit) return hit.who;
  }
  for (const piece of `${snapshot.to};${snapshot.cc}`.split(/[;\n]/)) {
    const shown = piece.trim();
    if (!shown) continue;
    const hit = addressesIn(shown).map((a) => blocked.match(a)).find((h) => h !== null) ?? blocked.match('', shown);
    if (hit) return hit.who;
  }
  return null;
}

/** Did an email go to this person from Gmail after their KFUPM message had arrived? Then it may be answered already. */
export async function gmailWroteSince(event: RelayEvent): Promise<boolean> {
  const last = (await freshIndex(0)).sentTo[normalise(event.from)];
  return Boolean(last && Date.parse(last) > arrivedAt(event));
}

/** The checks every answer to a KFUPM message has to pass, sent or kept. */
function checked(o: { event: RelayEvent; snapshot: OutlookSnapshot; text: string; draftOnly?: boolean }) {
  const to = normalise(o.event.from);
  if (!isAddress(to) || isOwnAddress(to)) throw new RelayError('bad_address', 'The sender of this KFUPM message is not a usable address.');
  if (isProtected(to)) throw new RelayError('protected_address', 'Not written: this is an address Relay never writes to.');
  const sender = doNotContact().match(to, o.snapshot.name || o.event.name);
  if (sender) throw new RelayError('do_not_contact', `Not written: ${sender.who} is marked "do not contact" in the founder's files. This person gets no message.`);
  // Someone blocked among the others: the draft is then for the sender alone, and never goes out by itself.
  const leaveOut = blockedOnMessage(o.snapshot);
  if (leaveOut && !o.draftOnly) throw new RelayError('do_not_contact', `${leaveOut} is on this message and is marked "do not contact" in the founder's files. A Reply all would reach them, so this answer can only be kept as a draft for the founder.`);
  const subject = /^\s*re:/i.test(o.snapshot.subject) ? o.snapshot.subject.trim() : `RE: ${o.snapshot.subject.trim()}`;
  // The kit's rule: both of their addresses on every email. From KFUPM, so the Gmail address goes in Cc.
  return { to, leaveOut, subject, text: checkContent('reply', subject, o.text), cc: [normalise(config().gmail.user)] };
}

/**
 * Sends the answer to a KFUPM message: hands it to the watcher and waits for the outcome, a minute or two. Throws
 * when nothing was sent. `beat` runs meanwhile, to keep the caller's lock fresh.
 */
export async function sendViaOutlook(o: { event: RelayEvent; snapshot: OutlookSnapshot; text: string; force?: boolean; beat?: () => void }): Promise<SendResult> {
  const { to, subject, text, cc } = checked(o);
  if (!kfupmSends()) throw new RelayError('outlook_send_not_ready', 'Relay cannot send from the KFUPM mailbox yet. The reply can only be kept as a draft.');
  if (!o.force) {
    const newer = newerFrom(o.event);
    if (newer) sayNewer(newer);
    // The page shows what was answered in that conversation. An answer from Gmail in a thread of its own is seen here
    // only, so Gmail is asked now, and the time that counts is when their message came, not when Relay first saw it.
    if (await gmailWroteSince(o.event)) throw new RelayError('outlook_not_sent', `Not sent: an email went to ${to} from Gmail after this message had arrived, so it may be answered already.`);
  }
  const r = await askWatcher({ event: o.event.id, subject, text, ...(o.force ? { force: true } : {}) }, o.beat);
  return { ok: true, sent: true, drafted: false, to, cc: r.cc && r.cc.length > 0 ? r.cc : cc, ...(r.sent === 'unsure' ? { unsure: `Send was pressed and Relay could not see how it went (${r.message ?? 'unknown'}). The founder was told. Do not send it again.` } : {}), ...(r.silent ? { untold: true as const } : {}) };
}

/**
 * Writes the answer to a KFUPM message as a draft. In live mode, without draftOnly, it refuses: that is for
 * sendViaOutlook. `onlySender` says why nobody else on the message should get it: the founder is told not to use Reply all.
 */
export function replyViaOutlook(o: { event: RelayEvent; snapshot: OutlookSnapshot; text: string; draftOnly?: boolean; why?: string; onlySender?: string }): SendResult {
  const { to, leaveOut, subject, text, cc } = checked(o);
  if (readMode() !== 'watch' && !o.draftOnly) {
    throw new RelayError('outlook_send_not_ready', 'Relay cannot send from the KFUPM mailbox yet. The reply can only be kept as a draft.');
  }
  ensureHome();
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const file = path.join(FILES.outbox, `${stamp}-kfupm-reply-${to.replace(/[^a-z0-9@._-]/gi, '_')}.txt`);
  const others = [o.snapshot.to, o.snapshot.cc].filter(Boolean).join('; ');
  const notAll = leaveOut ? `${leaveOut} is on their message and is marked "do not contact"` : o.onlySender;
  const head = [
    notAll ? `From: ${kfupmUser()} (send this one from KFUPM Outlook with Reply, to the sender only)` : `From: ${kfupmUser()} (send this one from KFUPM Outlook, with Reply all)`,
    `To: ${to}`,
    `Cc: ${cc.join(', ')}`,
    ...(notAll ? [`Do NOT use Reply all: ${notAll}. Look at the To line before you send: it must hold ${to} and nobody else.`] : others ? [`Others on their message (Reply all keeps them): ${others.slice(0, 300)}`] : []),
    `Subject: ${subject}`,
    `Event: ${o.event.id}`,
    ...(o.why ? [`Not sent by Relay, because ${o.why.replace(/\s+/g, ' ').slice(0, 300)}`] : []),
  ];
  fs.writeFileSync(file, `${head.join('\n')}\n\n${text}\n`, { mode: 0o600 });
  addSentLine({ kind: 'reply', channel: 'kfupm', to, cc, subject, drafted: true, eventId: o.event.id, thread: o.event.threadId });
  return { ok: true, sent: false, drafted: true, to, cc, draftFile: file };
}
