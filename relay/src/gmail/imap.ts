// Gmail over IMAP: connections, the special folders, and the index of outreach email already sent.
import fs from 'node:fs';
import { ImapFlow, type FetchMessageObject } from 'imapflow';
import { FILES, config, ensureHome } from '../config.ts';
import { RelayError } from '../errors.ts';
import { loadProspects, loggedAddresses, normalise } from '../prospects.ts';
import { getSecret } from '../secrets.ts';
import { refuseInTest } from '../testrun.ts';

export const IMAP_HOST = 'imap.gmail.com';

/** Tests replace the client. */
export const imapSeams = { client: (options: ConstructorParameters<typeof ImapFlow>[0]): ImapFlow => new ImapFlow(options) };
const realImapClient = imapSeams.client;

export function newClient(kind: 'watcher' | 'short' = 'watcher'): ImapFlow {
  if (imapSeams.client === realImapClient) refuseInTest('mail server');
  return imapSeams.client({
    ...(kind === 'short' ? { socketTimeout: 90_000, connectionTimeout: 30_000, greetingTimeout: 30_000 } : {}),
    host: IMAP_HOST,
    port: 993,
    secure: true,
    auth: { user: config().gmail.user, pass: getSecret('gmail-app-password') },
    logger: false,
    // Restart IDLE every 4 minutes, so a dead connection is noticed within minutes.
    maxIdleTime: 4 * 60_000,
  });
}

/** Opens a connection, runs fn, and logs out again. For everything except the long-lived watcher. */
export async function withImap<T>(fn: (client: ImapFlow) => Promise<T>): Promise<T> {
  const client = newClient('short');
  // Without a listener, a dropped socket would crash the process.
  client.on('error', () => undefined);
  try {
    await client.connect();
  } catch (e) {
    throw loginError(e);
  }
  try {
    return await fn(client);
  } finally {
    await client.logout().catch(() => undefined);
  }
}

export function loginError(e: unknown): RelayError {
  const err = e as { authenticationFailed?: boolean; responseText?: string; message?: string; code?: string };
  if (e instanceof RelayError) return e;
  if (err.authenticationFailed) {
    return new RelayError('gmail_login_failed', 'Gmail refused the app password. Create a new one at myaccount.google.com/apppasswords and run: ./relay setup gmail');
  }
  return new RelayError('gmail_unreachable', `Cannot reach Gmail: ${String(err.responseText ?? err.message ?? err.code ?? e).split('\n')[0]}`);
}

export interface Folders {
  sent: string;
  all: string;
}

/** Gmail's folder names follow the account language, so they are found by their role, not their name. */
export async function findFolders(client: ImapFlow): Promise<Folders> {
  const list = await client.list();
  const sent = list.find((m) => m.specialUse === '\\Sent')?.path;
  const all = list.find((m) => m.specialUse === '\\All')?.path;
  if (!sent || !all) throw new RelayError('gmail_folders', 'Gmail did not report its Sent and All Mail folders. In Gmail settings, under Labels, tick "Show in IMAP" for both.');
  return { sent, all };
}

export function addresses(list: { address?: string | undefined }[] | undefined): string[] {
  return (list ?? []).map((a) => normalise(a.address ?? '')).filter((a) => a.includes('@'));
}

export function isoDate(value: Date | string | undefined): string | null {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

// --- The sent index ---------------------------------------------------------------------------------------------

export interface SentIndex {
  uidValidity: string;
  lastUid: number;
  updatedAt: string;
  /** Gmail thread ids that hold an outreach email the founder sent. */
  threads: Record<string, { subject: string; to: string[]; lastAt: string }>;
  /** Every address an outreach email went to, with the time of the latest one. */
  sentTo: Record<string, string>;
  /** Everything sent in the last 48 hours, by anyone using the account: this is what the daily limit counts. `to` is empty for mail that is not about the outreach. */
  recent: { at: string; to: string; recipients: number; local?: boolean }[];
}

const EMPTY: SentIndex = { uidValidity: '', lastUid: 0, updatedAt: '', threads: {}, sentTo: {}, recent: [] };
const HISTORY_DAYS = 45;

export function loadSentIndex(): SentIndex {
  try {
    return { ...EMPTY, ...(JSON.parse(fs.readFileSync(FILES.sentIndex, 'utf8')) as SentIndex) };
  } catch {
    return structuredClone(EMPTY);
  }
}

function saveSentIndex(index: SentIndex): void {
  ensureHome();
  const tmp = `${FILES.sentIndex}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(index), { mode: 0o600 });
  fs.renameSync(tmp, FILES.sentIndex);
}

function prune(index: SentIndex, now = Date.now()): void {
  index.recent = index.recent.filter((r) => now - new Date(r.at).getTime() < 48 * 3600_000);
}

/** Records one sent email in the index (used right after Relay itself sends, and while scanning the Sent folder). */
export function noteSent(
  index: SentIndex,
  m: { at: string; to: string[]; recipients: number; subject: string; threadId: string | null; outreach: boolean; local?: boolean },
): void {
  const first = m.to[0] ?? '';
  if (!m.local) {
    // The same email was noted when Relay sent it: replace that entry, so it is not counted twice.
    const dup = index.recent.findIndex((r) => r.local && r.to === first && Math.abs(new Date(r.at).getTime() - new Date(m.at).getTime()) < 600_000);
    if (dup >= 0) index.recent.splice(dup, 1);
  }
  // Mail that is not about the outreach is only counted (for the daily limit): its recipient is not kept.
  index.recent.push({ at: m.at, to: m.outreach || m.local ? first : '', recipients: m.recipients, ...(m.local ? { local: true } : {}) });
  if (!m.outreach) return;
  for (const a of m.to) {
    if (!index.sentTo[a] || index.sentTo[a] < m.at) index.sentTo[a] = m.at;
  }
  if (m.threadId) {
    const t = index.threads[m.threadId];
    if (!t || t.lastAt < m.at) index.threads[m.threadId] = { subject: m.subject.slice(0, 160), to: m.to.slice(0, 5), lastAt: m.at };
  }
}

/** Brings the index up to date from the Sent folder. The first run reads the last 45 days. */
export async function refreshSentIndex(client: ImapFlow, folders?: Folders): Promise<SentIndex> {
  const f = folders ?? (await findFolders(client));
  const index = loadSentIndex();
  const prospects = loadProspects();
  let logged = new Set<string>();
  try {
    logged = loggedAddresses();
  } catch {
    // the lists still count
  }
  const lock = await client.getMailboxLock(f.sent, { readOnly: true });
  try {
    const mailbox = client.mailbox;
    if (!mailbox) throw new RelayError('gmail_folders', 'The Sent folder did not open.');
    const validity = String(mailbox.uidValidity);
    let range: string;
    if (index.uidValidity !== validity) {
      Object.assign(index, structuredClone(EMPTY), { uidValidity: validity });
      const since = new Date(Date.now() - HISTORY_DAYS * 86400_000);
      const found = await client.search({ since }, { uid: true });
      const uids = Array.isArray(found) ? found : [];
      if (uids.length === 0) {
        index.lastUid = Math.max(0, mailbox.uidNext - 1);
        index.updatedAt = new Date().toISOString();
        saveSentIndex(index);
        return index;
      }
      range = `${Math.min(...uids)}:*`;
    } else {
      range = `${index.lastUid + 1}:*`;
    }
    const messages: FetchMessageObject[] = await client.fetchAll(range, { uid: true, envelope: true, threadId: true, internalDate: true }, { uid: true });
    for (const m of messages.sort((a, b) => a.uid - b.uid)) {
      if (m.uid <= index.lastUid) continue; // "N:*" always returns the newest message, even when it is older than N
      const to = addresses(m.envelope?.to);
      const all = [...to, ...addresses(m.envelope?.cc), ...addresses(m.envelope?.bcc)];
      const subject = m.envelope?.subject ?? '';
      const at = isoDate(m.internalDate) ?? isoDate(m.envelope?.date) ?? new Date().toISOString();
      // Never by the subject alone: a forwarded outreach email would make its reader a prospect.
      const outreach = to.some((a) => prospects.has(a) || logged.has(a));
      noteSent(index, { at, to, recipients: all.length, subject, threadId: m.threadId ?? null, outreach });
      index.lastUid = m.uid;
    }
    prune(index);
    index.updatedAt = new Date().toISOString();
    saveSentIndex(index);
    return index;
  } finally {
    lock.release();
  }
}

/** Adds an email Relay just sent, so limits and duplicate checks see it before the next folder scan. */
export function recordOwnSend(m: { to: string; recipients: number; subject: string }): void {
  const index = loadSentIndex();
  noteSent(index, { at: new Date().toISOString(), to: [normalise(m.to)], recipients: m.recipients, subject: m.subject, threadId: null, outreach: true, local: true });
  prune(index);
  saveSentIndex(index);
}

/** How many emails left the account in the last 24 hours (sent by Relay, the autopilot or the founder). */
export function sentInLast24h(index: SentIndex, now = Date.now()): number {
  return index.recent.filter((r) => now - new Date(r.at).getTime() < 24 * 3600_000).length;
}
