// One thread in Gmail is not always one conversation. Emails the founder sends from the university mailbox come into
// Gmail as copies, and because they share a sender and a subject, Gmail can put dozens of them, to as many people, into
// one thread, with everybody's answers. Which mails belong together is then found by their ids: an answer names the mail
// it answers.
import type { FetchMessageObject } from 'imapflow';
import { canon } from '../address.ts';
import { parseHeaders } from '../classify.ts';
import { isOwnAddress, isProtected } from '../config.ts';
import { FREE_MAIL } from '../donotcontact.ts';
import { isFounder, normalise } from '../prospects.ts';
import { addresses, isoDate } from './imap.ts';

/** What is known of a mail without its text. */
export interface Light {
  uid: number;
  messageId: string | null;
  /** The ids it names in References and In-Reply-To. */
  names: string[];
  from: string;
  to: string[];
  cc: string[];
  subject: string;
  at: string;
  /** From one of the founder's addresses. */
  own: boolean;
  /** It left from the founder's Gmail. (Emails from the university mailbox are here as copies only.) */
  sent: boolean;
  draft: boolean;
}

/** What to ask Gmail for: little enough for a thread of any size. */
export const LIGHT = { uid: true, envelope: true, internalDate: true, flags: true, labels: true, headers: ['references', 'in-reply-to'] };

export function toLight(m: FetchMessageObject): Light {
  const headers = parseHeaders(m.headers ? m.headers.toString('utf8') : '');
  const from = addresses(m.envelope?.from)[0] ?? '';
  return {
    uid: m.uid,
    messageId: m.envelope?.messageId?.trim() || null,
    names: `${headers.references ?? ''} ${headers['in-reply-to'] ?? ''}`.match(/<[^<>\s]+>/g) ?? [],
    from,
    to: addresses(m.envelope?.to),
    cc: addresses(m.envelope?.cc),
    subject: m.envelope?.subject ?? '',
    at: isoDate(m.internalDate) ?? isoDate(m.envelope?.date) ?? '',
    own: isFounder(from, m.envelope?.from?.[0]?.name ?? ''),
    sent: m.labels?.has('\\Sent') === true,
    draft: m.flags?.has('\\Draft') === true || m.labels?.has('\\Draft') === true,
  };
}

const domainOf = (address: string): string => canon(address).split('@')[1] ?? '';

/** Two addresses at one firm or university (never at a mail service anybody can join). */
export function sameFirm(a: string, b: string): boolean {
  const [x, y] = [domainOf(a), domainOf(b)];
  if (!x || !y || FREE_MAIL.test(x) || FREE_MAIL.test(y)) return false;
  return x === y || x.endsWith(`.${y}`) || y.endsWith(`.${x}`);
}

/** Mails that name each other, or that name the same mail (which need not be there). */
function linked(mails: Light[]): Light[][] {
  const up = new Map<string, string>();
  const top = (id: string): string => {
    let x = id;
    while (up.has(x)) x = up.get(x) as string;
    return x;
  };
  mails.forEach((m, i) => {
    for (const id of [m.messageId, ...m.names]) if (id && top(id) !== top(`#${i}`)) up.set(top(id), top(`#${i}`));
  });
  const groups = new Map<string, Light[]>();
  mails.forEach((m, i) => groups.set(top(`#${i}`), [...(groups.get(top(`#${i}`)) ?? []), m]));
  return [...groups.values()];
}

const ROBOT = /^(mailer-daemon|postmaster|no-?reply|do-?not-?reply)@/;
/** Not the founder's own addresses, nobody Relay never writes to (the witness, for example), no mail robot: those stand on mails to many people. */
const people = (list: string[]): Set<string> => new Set(list.filter((a) => a.includes('@') && !isOwnAddress(a) && !isProtected(a) && !ROBOT.test(a)).map(canon));
const NOT_NEW = /^\s*(re|aw|sv|fwd?|wg|رد|إعادة توجيه)\s*:/i;

interface Start {
  /** Whom the founder's mail went to, or who wrote. */
  who: Set<string>;
  own: boolean;
  /** A new mail. Otherwise an answer or a follow-up to a mail that is not in this thread. */
  fresh: boolean;
}

/** How a group of mails begins. Null when nothing can be said, as for an answer from a mail program that names nothing. */
function start(group: Light[], here: Set<string>): Start | null {
  const inOrder = group.filter((m) => !m.draft).sort((a, b) => a.at.localeCompare(b.at));
  const fresh = inOrder.find((m) => m.own && m.names.length === 0 && !NOT_NEW.test(m.subject));
  if (fresh) return { who: people(fresh.to), own: true, fresh: true };
  const first = inOrder[0];
  if (!first?.names.some((id) => !here.has(id))) return null;
  return { who: people(first.own ? first.to : [first.from]), own: first.own, fresh: false };
}

/** Do these two groups have nothing to do with each other? In doubt no: then the thread stays whole. */
function apart(a: Start, b: Start): boolean {
  if (a.who.size === 0 || b.who.size === 0 || [...a.who].some((x) => b.who.has(x))) return false;
  // A colleague's answer can name a mail that never came to Gmail. That alone does not make it another conversation.
  return (a.fresh && b.fresh) || ![...a.who].some((x) => [...b.who].some((y) => sameFirm(x, y)));
}

/**
 * The conversations inside one Gmail thread. Nearly always one, with all its mails: an answer that names nothing is
 * still one, because Gmail put it there. Only in a pile are they taken apart: when two groups begin with mails of the
 * founder to different people. Gmail begins a new thread after 100 mails, and whatever belongs to the old one goes on
 * in the new one. So two follow-ups, to people at different firms and to mails that are not here, make a pile as well,
 * and where no mail of the founder begins anything, answers from two firms to mails that are not here.
 */
export function conversations(mails: Light[]): Light[][] {
  const groups = linked(mails);
  const here = new Set(mails.map((m) => m.messageId ?? ''));
  const starts = groups.map((g) => start(g, here)).filter((s) => s !== null);
  const own = starts.filter((s) => s.own);
  const begin = own.length > 0 ? own : starts;
  return begin.some((a, i) => begin.slice(i + 1).some((b) => apart(a, b))) ? groups : [mails];
}

/** Whose conversation is wanted: the mail of an event, or everything of one address. */
export interface Who {
  from: string;
  messageId?: string | null;
}

/**
 * One person's conversation in a pile, or null when the thread is none. It is the group of their mail, every group
 * that begins with a mail of the founder to them, and mails from them or to them that hang on nothing (some programs
 * name nothing in an answer). What began with a mail to somebody else is that person's, whoever stands in Cc there or
 * answered: one colleague in Cc of many would otherwise put strangers together. Only when nothing else shows what they
 * answer, and there is one such mail, it is that.
 */
export function conversationOf(mails: Light[], who: Who): Light[] | null {
  const groups = conversations(mails);
  if (groups.length < 2) return null;
  const here = new Set(mails.map((m) => m.messageId ?? ''));
  const from = canon(who.from);
  const their = who.messageId ? mails.filter((m) => m.messageId === who.messageId?.trim()) : [];
  // Somebody else can repeat a Message-ID: the one from this sender counts.
  const mail = their.find((m) => canon(m.from) === from) ?? null;
  const known = people([normalise(who.from)]).size > 0;
  const on = (list: string[]) => list.some((a) => canon(a) === from);
  const theirs = groups.filter((g) => {
    if (mail && g.includes(mail)) return true;
    if (!known) return false;
    const s = start(g, here);
    return s?.own ? s.who.has(from) : g.some((m) => on([m.from, ...m.to]));
  });
  if (known && !theirs.flat().some((m) => m.own)) {
    const copied = groups.filter((g) => !theirs.includes(g) && g.some((m) => m.own) && g.some((m) => on([m.from, ...m.to, ...m.cc])));
    if (copied.length === 1) theirs.push(...copied);
  }
  const wanted = new Set(theirs.flat());
  return mails.filter((m) => wanted.has(m));
}
