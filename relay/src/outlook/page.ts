// The functions in this file run INSIDE the Outlook page (Playwright sends their source to the browser).
// Each must stand on its own: no imports, no outer variables. They only read the page, apart from a few small
// actions (choose a folder or the Focused/Other tab, open a message, mark it unread again). Answers: compose.ts.
// The selectors are those of Outlook on the web, English interface, December 2026.

/* eslint-disable @typescript-eslint/no-explicit-any */
declare const document: any;
declare const getComputedStyle: any;
declare const location: any;

export interface OutlookRow {
  /** Outlook's conversation id (the row's data-convid). */
  convId: string;
  unread: boolean;
  /** The sender's address, from the row's own tooltip. */
  from: string;
  name: string;
  subject: string;
  /** The row's full date text as Outlook shows it, e.g. "Mon 3/2/2026 12:20 PM" (the mailbox's own time zone). */
  timeText: string;
  /**
   * That text in sortable form, "2026-12-21T12:18", filled in by the watcher (shownTime). It carries no time
   * zone: Outlook shows the mailbox's zone, which need not be the Mac's, so it is only compared with other rows.
   */
  time: string | null;
  preview: string;
  /** True for a draft: such a row never proves that an email was sent. */
  draft?: boolean;
}

export interface InboxRead {
  host: string;
  path: string;
  /** False when the message list is not on the page (still loading, a sign-in page, another view). */
  list: boolean;
  /** "Focused", "Other", or null when the inbox has no such tabs. */
  tab: string | null;
  tabs: string[];
  rows: OutlookRow[];
}

/**
 * Which row of the list is meant. Outlook lists every message of a conversation as a row of its own, all with the
 * same conversation id, so the id alone would find the newest message of the
 * conversation, which can be another person's or the founder's own. The date text and the sender tell them apart.
 */
export interface RowKey {
  convId: string;
  timeText: string;
  from: string;
}

export function readInbox(): InboxRead {
  const out: InboxRead = { host: String(location.host), path: String(location.pathname), list: false, tab: null, tabs: [], rows: [] };
  // Only ever on Outlook itself: on any other page (a sign-in page above all) nothing is read.
  if (!['outlook.cloud.microsoft', 'outlook.office.com', 'outlook.office365.com'].includes(String(location.host).toLowerCase())) return out;
  const tabButtons = [...document.querySelectorAll('button[role="tab"]')].filter((b: any) => /^(Focused|Other)/.test((b.textContent || '').trim()));
  for (const b of tabButtons) {
    const name = /^(Focused|Other)/.exec((b.textContent || '').trim())?.[1] as string;
    out.tabs.push(name);
    if (b.getAttribute('aria-selected') === 'true') out.tab = name;
  }
  const list = document.querySelector('[role="listbox"][aria-label^="Message list"]');
  if (!list) return out;
  out.list = true;
  for (const row of list.querySelectorAll('[role="option"][data-convid]')) {
    const who = row.querySelector('span[title*="@"]');
    const spans = [...row.querySelectorAll('span')].filter((s: any) => s.children.length === 0 && (s.textContent || '').trim() && !s.closest('button'));
    const when = spans.find((s: any) => /\d{1,2}\/\d{1,2}\/\d{4},? \d{1,2}:\d{2}/.test(s.getAttribute('title') || ''));
    const rest = spans.filter((s: any) => s !== who && s !== when);
    const timeText = when ? String(when.getAttribute('title')) : '';
    const label = String(row.getAttribute('aria-label') || '');
    out.rows.push({
      convId: String(row.getAttribute('data-convid')),
      unread: Boolean(row.querySelector('button[title="Mark as read"]')) || /^Unread\b/.test(label),
      from: who ? String(who.getAttribute('title')).split(/[;,]/)[0].trim().toLowerCase() : '',
      name: who ? String(who.textContent || '').trim() : '',
      subject: rest[0] ? String(rest[0].textContent).trim() : '',
      timeText,
      time: null,
      preview: rest[1] ? String(rest[1].textContent).trim().slice(0, 300) : '',
      ...(spans.some((s: any) => /^\[Draft\]$/i.test((s.textContent || '').trim())) ? { draft: true } : {}),
    });
  }
  return out;
}

/** True once the message list is drawn. */
export function hasList(): boolean {
  if (!['outlook.cloud.microsoft', 'outlook.office.com', 'outlook.office365.com'].includes(String(location.host).toLowerCase())) return false;
  return Boolean(document.querySelector('[role="listbox"][aria-label^="Message list"]'));
}

/** True once the inbox's Focused and Other tabs are drawn. They appear a moment after the message list. */
export function hasInboxTabs(): boolean {
  if (!['outlook.cloud.microsoft', 'outlook.office.com', 'outlook.office365.com'].includes(String(location.host).toLowerCase())) return false;
  return [...document.querySelectorAll('button[role="tab"]')].some((b: any) => /^Other/.test((b.textContent || '').trim()));
}

/** Moves the message list to its top, or down by most of what it shows. False when it cannot move further. */
export async function scrollList(to: 'top' | 'down'): Promise<boolean> {
  if (!['outlook.cloud.microsoft', 'outlook.office.com', 'outlook.office365.com'].includes(String(location.host).toLowerCase())) return false;
  const find = (): any => {
    const list = document.querySelector('[role="listbox"][aria-label^="Message list"]');
    return list && [list, ...list.querySelectorAll('div')].find((e: any) => e.scrollHeight > e.clientHeight + 20 && /auto|scroll/.test(getComputedStyle(e).overflowY));
  };
  let box = find();
  // Right after the page is loaded, the first 25 rows fill the pane exactly and nothing can be scrolled: Outlook
  // fetches the next ones within about 3 s.
  for (let i = 0; !box && to === 'down' && i < 40; i++) {
    await new Promise((r) => setTimeout(r, 200));
    box = find();
  }
  if (!box) return false;
  const before = box.scrollTop;
  const move = () => {
    box.scrollTop = to === 'top' ? 0 : before + box.clientHeight * 0.8;
    return Math.abs(box.scrollTop - before) >= 5;
  };
  let did = move();
  // At the bottom of what is loaded, Outlook fetches older mail: that takes a moment. No more after 8 s is the end.
  const height = box.scrollHeight;
  for (let i = 0; !did && to === 'down' && i < 40; i++) {
    await new Promise((r) => setTimeout(r, 200));
    if (box.scrollHeight > height) did = move();
  }
  if (!did) return false;
  await new Promise((r) => setTimeout(r, 900)); // rows are drawn as they come into view
  return true;
}

/** True when this message's row is among the rows drawn now. */
export function hasRow(want: RowKey): boolean {
  if (!['outlook.cloud.microsoft', 'outlook.office.com', 'outlook.office365.com'].includes(String(location.host).toLowerCase())) return false;
  return Boolean([...document.querySelectorAll('[role="option"][data-convid]')].find((r: any) => r.getAttribute('data-convid') === want.convId && (!want.timeText || [...r.querySelectorAll('span[title]')].some((s: any) => s.getAttribute('title') === want.timeText)) && (!want.from || String(r.querySelector('span[title*="@"]')?.getAttribute('title') ?? '').split(/[;,]/)[0]?.trim().toLowerCase() === want.from)));
}

/**
 * Goes to a folder and waits until its list is drawn. `items` is 0 only when Outlook counts no email in it and shows
 * none either: an empty folder has no list at all, only a picture, and must not be taken for one that is not drawn
 * yet. The rows of the folder before may stand there a moment longer and are waited out: a draft must never be taken
 * for a sent email. Null when the folder did not open.
 */
export async function openFolder(name: 'inbox' | 'sent items' | 'drafts'): Promise<{ items: number } | null> {
  if (!['outlook.cloud.microsoft', 'outlook.office.com', 'outlook.office365.com'].includes(String(location.host).toLowerCase())) return null; // never click anywhere but in Outlook
  const find = (): any[] => [...document.querySelectorAll('[role="treeitem"]')].filter((e: any) => e.getAttribute('data-folder-name') === name);
  const chosen = () => find().find((e: any) => e.getAttribute('aria-selected') === 'true');
  const at = { inbox: /^\/mail\/(?:\d+\/)?(?:inbox\b.*|id\/.*)?$/, 'sent items': /^\/mail\/(?:\d+\/)?sentitems\b/, drafts: /^\/mail\/(?:\d+\/)?drafts\b/ }[name];
  const rows = (): string[] => [...document.querySelectorAll('[role="listbox"][aria-label^="Message list"] [role="option"][data-convid]')].map((r: any) => [r.getAttribute('data-convid'), ...[...r.querySelectorAll('span[title]')].map((s: any) => s.getAttribute('title'))].join('|'));
  let before = new Set<string>();
  if (!chosen()) {
    before = new Set(rows());
    find()[0]?.click();
  }
  let empty = 0;
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 200));
    const count = /- ([\d,.]+) items?\b/.exec(String(chosen()?.getAttribute('title') ?? ''))?.[1];
    if (count === undefined || !at.test(String(location.pathname))) continue;
    const items = Number(count.replace(/[,.]/g, ''));
    const now = rows();
    // Rows can come a moment after the folder: empty is what stays without any for three looks.
    empty = items === 0 && now.length === 0 ? empty + 1 : 0;
    if (empty === 3) return { items: 0 };
    // One email can be in two folders (one written to oneself), so a few rows may be the same, but never most of them.
    if (now.length > 0 && now.filter((r) => before.has(r)).length * 2 <= now.length) return { items: Math.max(items, now.length) };
  }
  return null;
}

/** Chooses the Focused or Other tab and waits for its list. Returns false when there is no such tab. */
export async function chooseTab(name: string): Promise<boolean> {
  if (!['outlook.cloud.microsoft', 'outlook.office.com', 'outlook.office365.com'].includes(String(location.host).toLowerCase())) return false; // never click anywhere but in Outlook
  const find = () => [...document.querySelectorAll('button[role="tab"]')].find((b: any) => (b.textContent || '').trim().startsWith(name));
  const tab = find();
  if (!tab) return false;
  if (tab.getAttribute('aria-selected') !== 'true') {
    tab.click();
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 150));
      if (find()?.getAttribute('aria-selected') === 'true') break;
    }
    await new Promise((r) => setTimeout(r, 1200)); // the list is redrawn after the tab switches
  }
  return find()?.getAttribute('aria-selected') === 'true';
}

/** Someone on the To or Cc line of a message. */
export interface OnMessage {
  name: string;
  /** Lower case, from what Outlook keeps for this person. Empty when it is not to be found there. */
  address: string;
  /** What Outlook says this is: "Mailbox", "OneOff" (an outside address), "PublicDL" (a mailing list)… */
  kind?: string;
}

export interface PaneRead {
  ok: boolean;
  why?: string;
  subject: string;
  /** "Name<address>" or just the name, as Outlook shows it. */
  from: string;
  to: string;
  cc: string;
  /** The people on those two lines, with the addresses the lines themselves show for some of them only. */
  people?: OnMessage[];
  /** The date line of each message shown, e.g. "Mon 3/2/2026 11:50 AM". */
  times: string[];
  /** The text of each message shown in the reading pane. */
  bodies: string[];
}

/** Opens one message in the reading pane and reads it. Opening marks it read: see markUnread. */
export async function openMessage(want: RowKey): Promise<PaneRead> {
  const empty: PaneRead = { ok: false, subject: '', from: '', to: '', cc: '', times: [], bodies: [] };
  if (!['outlook.cloud.microsoft', 'outlook.office.com', 'outlook.office365.com'].includes(String(location.host).toLowerCase())) return { ...empty, why: 'the page is not Outlook' }; // never click anywhere but in Outlook
  const findRow = (): any => [...document.querySelectorAll('[role="option"][data-convid]')].find((r: any) => r.getAttribute('data-convid') === want.convId && (!want.timeText || [...r.querySelectorAll('span[title]')].some((s: any) => s.getAttribute('title') === want.timeText)) && (!want.from || String(r.querySelector('span[title*="@"]')?.getAttribute('title') ?? '').split(/[;,]/)[0]?.trim().toLowerCase() === want.from));
  const row = findRow();
  if (!row) return { ...empty, why: 'the message is not in the list shown' };
  const rowTime = [...row.querySelectorAll('span[title]')].map((s: any) => String(s.getAttribute('title'))).find((t: string) => /\d{1,2}\/\d{1,2}\/\d{4},? \d{1,2}:\d{2}/.test(t)) ?? '';
  row.click();
  let pane: any = null;
  let times: string[] = [];
  let shown = 0;
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 200));
    pane = document.querySelector('[aria-label="Reading Pane"]');
    times = [];
    if (!pane || findRow()?.getAttribute('aria-selected') !== 'true') continue;
    const dates = [...pane.querySelectorAll('[data-testid="SentReceivedSavedTime"]')].map((t: any) => String(t.textContent || '').trim());
    // The pane may still show the message opened before: wait until it shows this row's own date line.
    if (!pane.querySelector('[aria-label="Message body"]') || (rowTime && !dates.includes(rowTime))) continue;
    times = dates;
    // The lines with the people come a moment after the text (without them nobody can tell who else
    // is on the message). They get up to three seconds.
    if (++shown > 15 || (pane.querySelector('[aria-label^="From: "]') && pane.querySelector('[aria-label^="To: "], [aria-label^="Cc: "]'))) break;
  }
  if (!pane || times.length === 0) return { ...empty, why: 'the reading pane did not show this message in time' };
  const label = (prefix: string) => String(pane.querySelector(`[aria-label^="${prefix}"]`)?.getAttribute('aria-label') ?? '').slice(prefix.length).trim();
  // Each person on those lines stands in Outlook's own data with name and address.
  const people: OnMessage[] = [];
  for (const prefix of ['To: ', 'Cc: ']) {
    for (const el of pane.querySelector(`[aria-label^="${prefix}"]`)?.querySelectorAll('*') ?? []) {
      const key = Object.keys(el).find((k) => k.startsWith('__reactProps'));
      for (const child of key ? [el[key]?.children].flat() : []) {
        const kept = child?.props?.recipient?.persona?.EmailAddress;
        if (!kept) continue;
        const address = /^[^<>\s@]+@[^<>\s@]+$/.test(String(kept.EmailAddress ?? '')) ? String(kept.EmailAddress).toLowerCase() : '';
        const name = String(kept.Name ?? child.props.recipient.displayText ?? '').trim();
        if (!people.some((p) => p.address === address && p.name === name)) people.push({ name, address, kind: String(kept.MailboxType ?? '') });
      }
    }
  }
  return {
    ok: true,
    subject: String(pane.querySelector('[role="heading"]')?.textContent ?? '').trim(),
    from: String(pane.querySelector('[aria-label^="From: "]')?.textContent ?? '').trim(),
    to: label('To: '),
    cc: label('Cc: '),
    people,
    times,
    bodies: [...pane.querySelectorAll('[aria-label="Message body"]')].map((b: any) => String(b.innerText || '').slice(0, 20000)),
  };
}

/** Marks a message unread again, after Relay opened it. Returns true when the row shows as unread. */
export async function markUnread(want: RowKey): Promise<boolean> {
  if (!['outlook.cloud.microsoft', 'outlook.office.com', 'outlook.office365.com'].includes(String(location.host).toLowerCase())) return false; // never click anywhere but in Outlook
  const findRow = (): any => [...document.querySelectorAll('[role="option"][data-convid]')].find((r: any) => r.getAttribute('data-convid') === want.convId && (!want.timeText || [...r.querySelectorAll('span[title]')].some((s: any) => s.getAttribute('title') === want.timeText)) && (!want.from || String(r.querySelector('span[title*="@"]')?.getAttribute('title') ?? '').split(/[;,]/)[0]?.trim().toLowerCase() === want.from));
  // The same two signs readInbox uses: the row's own button, or the word its label starts with.
  const isUnread = () => {
    const row = findRow();
    return Boolean(row?.querySelector('button[title="Mark as read"], button[aria-label="Mark as read"]')) || /^Unread\b/.test(String(row?.getAttribute('aria-label') ?? ''));
  };
  // Outlook marks the message read a moment after the view changed. Marking it before that would be undone.
  for (let i = 0; i < 20 && isUnread(); i++) await new Promise((r) => setTimeout(r, 150));
  if (isUnread()) return true;
  const button = findRow()?.querySelector('button[title="Mark as unread"], button[aria-label="Mark as unread"]');
  if (!button) return false;
  button.click();
  for (let i = 0; i < 30; i++) {
    await new Promise((r) => setTimeout(r, 150));
    if (isUnread()) return true;
  }
  return false;
}
