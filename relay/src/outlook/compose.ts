// The functions in this file run INSIDE the Outlook page, like those in page.ts. They work on the form of an answer.
// Each must stand on its own: no imports, no outer variables. None of them decides whether an answer may go out:
// post.ts does. `answerForm` presses Send only while the form holds, to the letter, what was approved there.
// The selectors are those of Outlook on the web, English interface, December 2026.

/* eslint-disable @typescript-eslint/no-explicit-any */
declare const document: any;
declare const location: any;
declare const getSelection: any;

/** One recipient in the form. For people of the university Outlook shows the name only; the address is behind it. */
export interface Pill {
  name: string;
  /**
   * Lower case. Empty when no address could be found, or when there is more than one: a name is chosen by the person
   * who writes, and one like "Purchasing <desk@uni.edu.sa>" would hide where the email goes. Such a recipient is
   * never sent to.
   */
  address: string;
  /** What Outlook says this recipient is: "Mailbox", "OneOff" (an outside address), "PublicDL"… Empty when it does not say. */
  kind?: string;
}

export interface FormRead {
  /** How many answer forms are open. */
  forms: number;
  /** The address the form sends from. */
  from: string;
  to: Pill[];
  cc: Pill[];
  bcc: Pill[];
  subject: string;
  /** The text above the quoted message: its lines, without the empty ones. */
  lines: string[];
  /** Where the links in that text lead. */
  links: string[];
  /** The message being answered, as the form quotes it: its sender's address and its text. */
  quoteFrom: string;
  quoteText: string;
  /** True when there is exactly one Send button and it can be pressed. */
  send: boolean;
}

/**
 * Presses Reply or Reply all above the open message and waits for the form. `why` is '' when it is there. `ours` is
 * true for a form that this click opened and that nobody wrote in: only such a form may be filled or thrown away.
 */
export async function startAnswer(how: 'Reply' | 'Reply all'): Promise<{ why: string; ours: boolean }> {
  if (!['outlook.cloud.microsoft', 'outlook.office.com', 'outlook.office365.com'].includes(String(location.host).toLowerCase())) return { why: 'the page is not Outlook', ours: false }; // never click anywhere but in Outlook
  const boxes = () => document.querySelectorAll('[role="textbox"][aria-label^="Message body"]');
  if (boxes().length > 0) return { why: 'another answer form is open', ours: false };
  const buttons = [...document.querySelectorAll('[aria-label="Reading Pane"] button[role="menuitem"]')].filter((b: any) => b.getAttribute('aria-label') === how);
  if (buttons.length !== 1) return { why: `the message shows ${buttons.length} "${how}" buttons`, ours: false };
  buttons[0].click();
  let same = 0;
  let before = '';
  for (let i = 0; i < 75; i++) {
    await new Promise((r) => setTimeout(r, 200));
    const there = boxes().length === 1 && document.querySelector('[aria-label="To"][contenteditable] span[contenteditable="false"][aria-label]') && document.querySelector('#divRplyFwdMsg') && document.querySelector('button[aria-label="Send"]');
    if (!there) continue;
    // Outlook puts the signature in a moment after the form opens: go on once the text box stays as it is.
    const now = String(boxes()[0].innerHTML);
    same = now === before ? same + 1 : 0;
    before = now;
    if (same < 4) continue;
    const written = [...boxes()[0].children].filter((c: any) => c.id !== 'Signature').map((c: any) => String(c.innerText ?? '')).join('');
    if (written.replace(/[\s\u00a0\u200b-\u200f\u2060\ufeff]/g, '')) return { why: 'the form already holds text', ours: false };
    return { why: '', ours: true };
  }
  return { why: 'the answer form did not open in time', ours: boxes().length === 1 && before === '' };
}

/** Puts these lines into the form in place of everything above the quoted message. Returns '' or why it could not. */
export function writeAnswer(lines: string[]): string {
  if (!['outlook.cloud.microsoft', 'outlook.office.com', 'outlook.office365.com'].includes(String(location.host).toLowerCase())) return 'the page is not Outlook'; // never type anywhere but in Outlook
  const boxes = document.querySelectorAll('[role="textbox"][aria-label^="Message body"]');
  if (boxes.length !== 1) return `${boxes.length} answer forms are open`;
  const box = boxes[0];
  if (box.querySelector('#divRplyFwdMsg')) return 'the quoted message is inside the text box';
  const selection = getSelection();
  const select = (range: any) => {
    selection.removeAllRanges();
    selection.addRange(range);
  };
  box.focus();
  if (document.activeElement !== box) return 'the text box did not take the cursor';
  // The signature goes too: the answer has an ending of its own.
  const signature = box.querySelector('#Signature');
  if (signature) {
    const range = document.createRange();
    range.selectNode(signature);
    select(range);
    document.execCommand('delete');
  }
  const all = document.createRange();
  all.selectNodeContents(box);
  select(all);
  document.execCommand('delete');
  lines.forEach((line, i) => {
    if (i > 0) document.execCommand('insertParagraph');
    if (line) document.execCommand('insertText', false, line);
  });
  // An address typed by a script stays plain text, and some mail programs do not make it clickable: link it here.
  const walker = document.createTreeWalker(box, 4 /* text */);
  const texts: any[] = [];
  while (walker.nextNode()) texts.push(walker.currentNode);
  for (const node of texts) {
    const found = [...String(node.data).matchAll(/https?:\/\/[^\s<>"']+/g)];
    for (const m of found.reverse()) {
      const url = m[0].replace(/[.,;:!?)\]]+$/, '');
      const range = document.createRange();
      range.setStart(node, m.index);
      range.setEnd(node, m.index + url.length);
      select(range);
      document.execCommand('createLink', false, url);
    }
  }
  selection.selectAllChildren(box);
  selection.collapseToEnd();
  return '';
}

/** Puts the cursor into the Cc line. True only when it is really there: text typed elsewhere would be a shortcut. */
export function focusCc(): boolean {
  if (!['outlook.cloud.microsoft', 'outlook.office.com', 'outlook.office365.com'].includes(String(location.host).toLowerCase())) return false;
  const wells = document.querySelectorAll('[aria-label="Cc"][contenteditable]');
  if (wells.length !== 1) return false;
  wells[0].focus();
  return document.activeElement === wells[0];
}

/** True while the cursor is in the Cc line. */
export function inCc(): boolean {
  return document.activeElement?.getAttribute('aria-label') === 'Cc';
}

/**
 * Reads the answer form. With `approved`, Send is pressed as well, but only when the form at this very moment holds
 * exactly that: reading, comparing and pressing are one step, so nothing can change in between.
 */
export function answerForm(approved: FormRead | null): { form: FormRead; pressed: boolean } {
  const form: FormRead = { forms: 0, from: '', to: [], cc: [], bcc: [], subject: '', lines: [], links: [], quoteFrom: '', quoteText: '', send: false };
  if (!['outlook.cloud.microsoft', 'outlook.office.com', 'outlook.office365.com'].includes(String(location.host).toLowerCase())) return { form, pressed: false };
  // Outlook writes characters that take no room around names and empty lines.
  const clean = (text: unknown) =>
    String(text ?? '')
      .replace(/[\u200b-\u200f\u2060\ufeff]/g, '')
      .replace(/[\s\u00a0]+/g, ' ')
      .trim();
  const boxes = document.querySelectorAll('[role="textbox"][aria-label^="Message body"]');
  form.forms = boxes.length;
  if (boxes.length === 0) return { form, pressed: false };
  /** Every address a text shows: "Name <address>", or an address alone. */
  const addressesIn = (text: string) => [...[...text.matchAll(/<\s*([^<>\s]+@[^<>\s]+)\s*>/g)].map((m) => m[1] as string), ...(/^[^<>\s]+@[^<>\s]+$/.test(text) ? [text] : [])].map((a) => a.toLowerCase());
  const isAddress = (a: unknown): a is string => typeof a === 'string' && /^[^<>\s@]+@[^<>\s@]+$/.test(a);
  /** What Outlook itself keeps for a recipient: this is where the email goes, whatever the name says. */
  const kept = (pill: any): { addresses: string[]; kind: string } => {
    const addresses: string[] = [];
    let smtp = '';
    let kind = '';
    for (const el of [pill, ...pill.querySelectorAll('*')]) {
      const key = Object.keys(el).find((k) => k.startsWith('__reactProps'));
      let level = key ? [el[key]] : [];
      for (let depth = 0; depth < 4; depth++) {
        for (const p of level) {
          const mail = p?.recipient?.persona?.EmailAddress;
          if (isAddress(mail?.EmailAddress)) addresses.push(mail.EmailAddress.toLowerCase());
          // Of two records for one recipient, the one that says "list" counts.
          if (mail?.MailboxType && !/DL$|Group/i.test(kind)) kind = String(mail.MailboxType);
          // Some people of the university are kept in another form, with the address right next to the name.
          if (depth < 2 && !smtp && isAddress(p?.smtp)) smtp = p.smtp.toLowerCase();
        }
        level = level.flatMap((p: any) => [p?.children].flat()).map((c: any) => c?.props).filter(Boolean);
      }
    }
    return { addresses: addresses.length > 0 ? addresses : smtp ? [smtp] : [], kind };
  };
  const people = (line: string): Pill[] => {
    const out: Pill[] = [];
    for (const well of document.querySelectorAll(`[aria-label="${line}"][contenteditable]`)) {
      const pills = [...well.querySelectorAll('span[contenteditable="false"][aria-label]')];
      let rest = clean(well.innerText);
      for (const pill of pills) {
        const shown = clean(pill.innerText);
        rest = clean(rest.replace(shown, ' '));
        // What Outlook keeps and what it shows have to agree on one address.
        const its = kept(pill);
        const all = [...new Set([...its.addresses, ...addressesIn(shown), ...addressesIn(clean(pill.getAttribute('aria-label')))])];
        out.push({ name: clean(shown.replace(/<[^<>]*>/g, ' ')), address: all.length === 1 ? (all[0] as string) : '', kind: its.kind });
      }
      // Something typed that did not become a recipient: Outlook would try to make one of it when sending.
      if (rest.replace(/[;,\s]/g, '')) out.push({ name: rest, address: '', kind: '' });
    }
    return out;
  };
  form.to = people('To');
  form.cc = people('Cc');
  form.bcc = people('Bcc');
  const from = [...document.querySelectorAll('button')].map((b: any) => clean(b.innerText)).filter((t) => /^From:/i.test(t));
  form.from = from.length === 1 ? (/([^\s<>:]+@[^\s<>]+)/.exec(from[0] as string)?.[1] ?? '').toLowerCase() : '';
  const subjects = document.querySelectorAll('input[aria-label="Subject"]');
  form.subject = subjects.length === 1 ? clean(subjects[0].value) : '';
  form.lines = String(boxes[0].innerText ?? '')
    .split('\n')
    .map(clean)
    .filter(Boolean);
  form.links = [...boxes[0].querySelectorAll('a[href]')].map((a: any) => String(a.getAttribute('href')));
  const quotes = document.querySelectorAll('#divRplyFwdMsg');
  if (quotes.length === 1) {
    const header = String(quotes[0].innerText ?? '');
    const sender = [...new Set(addressesIn(clean(/^\s*From:(.*)$/m.exec(header)?.[1] ?? '')))];
    form.quoteFrom = sender.length === 1 ? (sender[0] as string) : '';
    let text = '';
    for (let n = quotes[0].nextElementSibling; n && text.length < 6000; n = n.nextElementSibling) text += `\n${n.innerText ?? ''}`;
    form.quoteText = text.slice(0, 6000);
  }
  const sends = [...document.querySelectorAll('button[aria-label="Send"]')];
  form.send = sends.length === 1 && !sends[0].disabled && sends[0].getAttribute('aria-disabled') !== 'true';
  if (!approved || !form.send || JSON.stringify(form) !== JSON.stringify(approved)) return { form, pressed: false };
  sends[0].click();
  return { form, pressed: true };
}

/**
 * After Send: what Outlook asks, if anything. `back` is true for the one question that is known to come instead of
 * sending, a forgotten attachment: there the way back was chosen, and the email has not left. Every other dialog is
 * left alone, because its "Cancel" could belong to the email that is on its way.
 */
export function leaveQuestion(): { text: string; back: boolean } | null {
  if (!['outlook.cloud.microsoft', 'outlook.office.com', 'outlook.office365.com'].includes(String(location.host).toLowerCase())) return null;
  const boxes = [...document.querySelectorAll('[role="dialog"], [role="alertdialog"]')].filter((b: any) => b.getClientRects().length > 0 && b.querySelector('button')).reverse();
  const textOf = (box: any) => String(box.innerText ?? '').replace(/\s+/g, ' ').trim().slice(0, 200) || 'something without a text';
  for (const box of boxes) {
    const text = textOf(box);
    if (!/attach/i.test(text) || !/forg[eo]t|remind|missing/i.test(text)) continue;
    const back = [...box.querySelectorAll('button')].find((b: any) => /^(cancel|no|don.?t send|go back|back|edit|edit message)$/i.test(String(b.innerText || b.getAttribute('aria-label') || '').trim()));
    if (!back) continue;
    back.click();
    return { text, back: true };
  }
  return boxes[0] ? { text: textOf(boxes[0]), back: false } : null;
}

/** Closes the answer form and deletes its draft. Returns true when no form is left. */
export async function dropAnswer(): Promise<boolean> {
  if (!['outlook.cloud.microsoft', 'outlook.office.com', 'outlook.office365.com'].includes(String(location.host).toLowerCase())) return false; // never click anywhere but in Outlook
  const open = () => document.querySelectorAll('[role="textbox"][aria-label^="Message body"]').length > 0;
  if (!open()) return true;
  document.querySelector('#discardCompose')?.click();
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 200));
    if (!open()) return true;
    // Once something was typed, Outlook asks "Discard message?" first.
    const question = [...document.querySelectorAll('[role="dialog"], [role="alertdialog"]')].find((d: any) => /discard/i.test(String(d.textContent)));
    [...(question?.querySelectorAll('button') ?? [])].find((b: any) => /^(ok|discard|yes)$/i.test(String(b.textContent ?? '').trim()))?.click();
  }
  return !open();
}
