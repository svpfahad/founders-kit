// Decides what a new email is, with fixed rules and no model. Mail that is not about the outreach is
// "ignore": Relay records nothing about it.
import type { EventKind } from './events.ts';

export interface MailFacts {
  fromAddress: string;
  fromName: string;
  subject: string;
  /** Selected headers, keys in lower case. */
  headers: Record<string, string>;
  /** Gmail put this mail in a thread that holds an outreach email the founder sent. */
  inOutreachThread: boolean;
  /** The sender's address is in the outreach files. */
  knownAddress: boolean;
  /** The subject carries the outreach subject line. */
  subjectMarker: boolean;
  /** The sender is one of the founder's own addresses. */
  own: boolean;
  /** The sender is somebody Relay never writes to (neverWriteTo, the witness, the confirmation address). */
  protected?: boolean;
  /** For a delivery failure: the failed address is in the outreach files. */
  failedRecipientKnown?: boolean;
}

export interface Verdict {
  kind: EventKind | 'ignore';
  reason: string;
  /** The person's name, where the mail gives one. */
  name?: string;
  failedRecipient?: string | null;
}

/** Headers the watcher asks the mail server for. */
export const WANTED_HEADERS = [
  'auto-submitted',
  'x-autoreply',
  'x-autorespond',
  'x-auto-response-suppress',
  'precedence',
  'content-type',
  'x-failed-recipients',
  'list-id',
  'list-unsubscribe',
  'in-reply-to',
  'references',
  'reply-to',
];

/** Turns a raw header block into a lower-case map (folded lines joined). */
export function parseHeaders(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  const unfolded = raw.replace(/\r?\n[ \t]+/g, ' ');
  for (const line of unfolded.split(/\r?\n/)) {
    const i = line.indexOf(':');
    if (i <= 0) continue;
    const key = line.slice(0, i).trim().toLowerCase();
    const value = line.slice(i + 1).trim();
    out[key] = out[key] ? `${out[key]}, ${value}` : value;
  }
  return out;
}

const BOUNCE_SUBJECT = /^(undeliverable|delivery status notification|mail delivery (failed|subsystem)|returned mail|delivery failure|undelivered mail|failure notice|message not delivered)/i;
const AUTO_SUBJECT = /^(automatic reply|auto[- ]?reply|autoreply|out of (the )?office|auto[- ]?response|away from (the )?office|réponse automatique|abwesenheit|رد تلقائي)/i;

/** "Delivery is delayed" notices: the mail server is still trying, so nothing failed yet. */
const DELAY_SUBJECT = /\(delay\)|deliver\w*\s+(is\s+|has been\s+)?delayed|delayed mail|opóźnione|verzögert/i;
/** A help desk's "we opened a ticket for your email" notice. Kept narrow: a ticket number alone is not enough, a person may answer through the same help desk. */
const TICKET_NOTICE =
  /\bticket\b.{0,40}\b(wurde erstellt|has been (created|opened|received|logged)|was (created|opened|received|logged)|created|received)\b|\b(we have|we've|we) received your (request|message|e-?mail|enquiry|inquiry)\b|\byour (request|case|enquiry|inquiry) (has been|was) (received|created|logged)\b/i;
/** Calendar answers, as Google Calendar and Outlook title them. */
const CALENDAR_YES = /^(accepted|tentative(ly accepted)?|تم القبول|مقبول)\s*:/i;
const CALENDAR_NO = /^(declined|new time proposed|تم الرفض|مرفوض)\s*:/i;
/** LinkedIn activity that is not a private message. */
const LINKEDIN_ACTIVITY = /commented on|replied to your comment|reacted to|mentioned you|liked your|viewed your|shared a post|shared your/i;
const LINKEDIN_MESSAGE = /just messaged you|sent you a (new )?message|new message|replied to your message|waiting for your (response|reply)|inmail/i;

function looksLikeBounce(f: MailFacts): boolean {
  const local = f.fromAddress.split('@')[0]?.toLowerCase() ?? '';
  if (local === 'mailer-daemon' || local === 'postmaster') return true;
  if (/report-type\s*=\s*"?delivery-status/i.test(f.headers['content-type'] ?? '')) return true;
  if (f.headers['x-failed-recipients']) return true;
  return BOUNCE_SUBJECT.test(f.subject.trim());
}

function looksAutomatic(f: MailFacts): boolean {
  const auto = (f.headers['auto-submitted'] ?? '').toLowerCase();
  if (auto && auto !== 'no') return true;
  if (f.headers['x-autoreply'] || f.headers['x-autorespond']) return true;
  if (/auto[_-]?reply/i.test(f.headers['precedence'] ?? '')) return true;
  if (TICKET_NOTICE.test(f.subject)) return true;
  return AUTO_SUBJECT.test(f.subject.trim());
}

function linkedinName(f: MailFacts): string {
  const fromName = f.fromName.replace(/\s+via LinkedIn\s*$/i, '').trim();
  if (fromName && !/^linkedin/i.test(fromName)) return fromName;
  const m = /^(.+?)\s+(just messaged you|sent you a|accepted your invitation)/i.exec(f.subject.trim());
  return m ? (m[1] as string).trim() : '';
}

export function classify(f: MailFacts): Verdict {
  if (f.own) return { kind: 'ignore', reason: 'from one of the founder\'s own addresses' };
  if (f.protected) return { kind: 'ignore', reason: 'from somebody Relay never writes to' };

  const domain = f.fromAddress.split('@')[1]?.toLowerCase() ?? '';
  const local = f.fromAddress.split('@')[0]?.toLowerCase() ?? '';
  const subject = f.subject.trim();
  const ours = f.inOutreachThread || f.knownAddress || f.subjectMarker;

  if (domain === 'linkedin.com' || domain.endsWith('.linkedin.com')) {
    if (/accepted your invitation/i.test(subject)) return { kind: 'linkedin_accept', reason: 'LinkedIn: invitation accepted', name: linkedinName(f) };
    // Comments and reactions on posts come from the same sender as message notices: only real messages count.
    if (LINKEDIN_ACTIVITY.test(subject)) return { kind: 'ignore', reason: 'LinkedIn activity notice (comment, reaction), not a message' };
    if (local === 'messaging-digest-noreply' || LINKEDIN_MESSAGE.test(subject)) {
      return { kind: 'linkedin_message', reason: 'LinkedIn: new message notice', name: linkedinName(f) };
    }
    return { kind: 'ignore', reason: 'other LinkedIn mail' };
  }

  if (looksLikeBounce(f)) {
    if (DELAY_SUBJECT.test(subject)) return { kind: 'ignore', reason: 'delivery delay notice: nothing failed yet' };
    const failed = (f.headers['x-failed-recipients'] ?? '').split(',')[0]?.trim().toLowerCase() || null;
    if (ours || f.failedRecipientKnown) return { kind: 'bounce', reason: 'delivery failure for an outreach email', failedRecipient: failed };
    return { kind: 'ignore', reason: 'delivery failure, not for an outreach email' };
  }

  // Calendar answers need no reply when the person said yes. A "no" goes to Claude like a reply, so the booking is dealt with.
  if (CALENDAR_YES.test(subject)) {
    if (ours) return { kind: 'calendar', reason: 'calendar answer: accepted', name: f.fromName };
    return { kind: 'ignore', reason: 'calendar answer, not about the outreach' };
  }
  if (CALENDAR_NO.test(subject)) {
    if (ours) return { kind: 'reply', reason: 'calendar answer: declined or new time proposed', name: f.fromName };
    return { kind: 'ignore', reason: 'calendar answer, not about the outreach' };
  }

  if (looksAutomatic(f)) {
    if (ours) return { kind: 'auto_reply', reason: 'automatic reply to an outreach email', name: f.fromName };
    return { kind: 'ignore', reason: 'automatic mail, not about the outreach' };
  }

  // Newsletters and other bulk mail are never a prospect's reply, unless Gmail threaded them with our email.
  const bulk = Boolean(f.headers['list-id'] || f.headers['list-unsubscribe']) || /bulk|list/i.test(f.headers['precedence'] ?? '');
  if (bulk && !f.inOutreachThread) return { kind: 'ignore', reason: 'bulk mail' };

  if (f.inOutreachThread) return { kind: 'reply', reason: 'in a thread with an outreach email', name: f.fromName };
  if (f.knownAddress) return { kind: 'reply', reason: 'sender is in the outreach files', name: f.fromName };
  if (f.subjectMarker) return { kind: 'reply', reason: 'subject carries the outreach subject line', name: f.fromName };
  return { kind: 'ignore', reason: 'not about the outreach' };
}
