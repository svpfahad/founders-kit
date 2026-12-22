// A small Outlook for the tests: a page in a real, windowless Chrome with the structure Outlook on the web had in
// December 2026, and a "server" here in the test. Every other address is blocked, so nothing can reach the internet.
import fs from 'node:fs';
import path from 'node:path';
import { chromium, type BrowserContext, type Page } from 'playwright-core';
import * as browser from '../src/browser.ts';
import { FILES } from '../src/config.ts';
import { seams as net } from '../src/network.ts';
import { waits } from '../src/outlook/answer.ts';
import { times } from '../src/outlook/post.ts';
import { listWait, markWait, signInWait, tabWait } from '../src/outlook/watch.ts';

export interface Person {
  name: string;
  address: string;
  /** Someone of the university: shown by name, with the address only in the page's own data. */
  directory?: boolean;
  /** Outlook knows no address at all. */
  nameless?: boolean;
  /** Outlook's word for what this is, on the message and on the form. By itself: "Mailbox" at the university, "OneOff" elsewhere. */
  kind?: string;
  /** The same, on the form only. "" is somebody the form keeps with the bare address and no word about it. */
  kindOnForm?: string;
}

export interface Mail {
  conv: string;
  /** As Outlook shows it: "Tue 12/22/2026 7:15 AM". */
  time: string;
  from: Person;
  to: Person[];
  cc: Person[];
  subject: string;
  body: string;
  unread: boolean;
  tab: 'Focused' | 'Other';
  /** People the sender asks for in a Reply-To line: "Reply all" goes to them too, and the message does not show them. */
  replyTo?: Person[];
}

export interface Sent {
  conv: string;
  time: string;
  to: string[];
  cc: string[];
  subject: string;
  lines: string[];
  links: string[];
  html: string;
  /** Outlook draws this row only after Send was pressed: it was further down the list. */
  late?: boolean;
}

export const ME: Person = { name: 'FARAH SAMPLE EXAMPLE', address: 's200000000@kfupm.edu.sa', directory: true };
export const GMAIL: Person = { name: 'Farah Example', address: 'farah.example@gmail.com' };

export const server = {
  inbox: [] as Mail[],
  sent: [] as Sent[],
  drafts: [] as { conv: string; time: string; own?: boolean }[],
  /**
   * What Send does. ok: the email leaves. asks: a forgotten attachment, nothing leaves unless told to. asks-late: the
   * same, but it leaves all the same, a while later. tip: an unrelated dialog comes up while it leaves. sending: a
   * dialog about the email on its way, whose Cancel stops it. stuck: nothing happens. lost: the form closes and the
   * email is gone. kept: the form closes and it stays in Drafts. freezes: the page stops.
   */
  send: 'ok' as 'ok' | 'asks' | 'asks-late' | 'tip' | 'sending' | 'stuck' | 'lost' | 'kept' | 'freezes',
  /** The rows of the folder before stay a moment longer when another folder opens. */
  lingers: false,
  /** Pressing Discard does nothing. */
  noDiscard: false,
  /** The lines with the people are drawn this long after the text of a message. */
  peopleAfterMs: 400,
  /** The time a sent email shows. */
  now: 'Tue 12/22/2026 11:59 AM',
  /** How often Send was pressed. */
  pressed: 0,
  /** How often a button was clicked in a dialog that Relay has to leave alone. */
  clicked: 0,
};

/** The page's clock runs this much faster, for its own delays and for Relay's waiting inside the page alike. */
const SPEED = 20;

const HTML = `<!doctype html><html><head><meta charset="utf-8"><title>Mail</title><style>
#list{height:500px;overflow-y:auto}[role=option]{height:44px;overflow:hidden}[contenteditable]{min-height:14px}
</style></head><body><div id="tree"></div><div id="tabs"></div><div id="list"></div><div id="pane" aria-label="Reading Pane"></div><script>
const real = window.setTimeout.bind(window);
window.setTimeout = (f, ms, ...a) => real(f, (ms || 0) / ${SPEED}, ...a);
const later = (ms) => new Promise((r) => setTimeout(r, ms));
const call = (what, data) => fetch('/fake/' + what, { method: 'POST', body: JSON.stringify(data || {}) }).then((r) => r.json());
const $ = (s) => document.querySelector(s);
const el = (tag, attrs, ...kids) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(attrs || {})) e.setAttribute(k, v); e.append(...kids); return e; };
const PATH = { inbox: '/mail/', 'sent items': '/mail/sentitems', drafts: '/mail/drafts' };
let S, folder = 'inbox', tab = 'Focused', open = null, drawn = 0;
const id = (m) => m.conv + '|' + m.time + '|' + m.from.address;

function tree() {
  const n = { inbox: S.inbox.length, 'sent items': S.sent.length, drafts: S.drafts.length };
  $('#tree').replaceChildren(...[1, 2].flatMap(() => Object.entries({ Inbox: 'inbox', Drafts: 'drafts', 'Sent Items': 'sent items' }).map(([label, name]) => {
    const e = el('div', { role: 'treeitem', 'data-folder-name': name, title: label + ' - ' + n[name] + (n[name] === 1 ? ' item' : ' items') + ' (0 unread)', 'aria-selected': String(folder === name) }, label);
    e.onclick = () => go(name);
    return e;
  })));
}
function tabs() {
  $('#tabs').replaceChildren(...(folder !== 'inbox' ? [] : ['Focused', 'Other'].map((name) => {
    const b = el('button', { role: 'tab', 'aria-selected': String(tab === name) }, name);
    b.onclick = async () => { await leave(); tab = name; tabs(); await list(400); };
    return b;
  })));
}
// Outlook marks an opened message read when the view changes after it, not when it is opened.
async function leave() { if (open) { await call('read', { id: id(open) }); open = null; } $('#pane').replaceChildren(); }
async function go(name) { await leave(); folder = name; history.pushState(null, '', PATH[name]); tree(); tabs(); await list(300, S.lingers); }
async function list(ms, lingers) {
  const mine = ++drawn;
  if (!lingers) { $('#list').replaceChildren(); $('#list').removeAttribute('role'); }
  if (ms) await later(lingers ? ms + 700 : ms);
  S = await call('state');
  if (mine !== drawn) return;
  tree();
  const rows = folder === 'inbox' ? S.inbox.filter((m) => m.tab === tab) : folder === 'sent items' ? S.sent : S.drafts;
  // An empty folder has no list, only a picture with a line of text.
  if (folder !== 'inbox' && rows.length === 0) { $('#list').replaceChildren(el('span', {}, 'Looks empty over here.')); $('#list').removeAttribute('role'); return; }
  $('#list').setAttribute('role', 'listbox'); $('#list').setAttribute('aria-label', 'Message list No items selected');
  $('#list').replaceChildren(...rows.map((m) => {
    const inInbox = folder === 'inbox';
    const who = inInbox ? el('span', { title: m.from.address }, m.from.name) : el('span', {}, folder === 'drafts' ? '[Draft]' : 'Someone');
    const flag = el('button', { title: m.unread ? 'Mark as read' : 'Mark as unread' });
    const row = el('div', { role: 'option', 'data-convid': m.conv, 'aria-selected': 'false', 'aria-label': (m.unread ? 'Unread ' : '') + 'message' }, who, el('span', {}, m.subject || 'RE: something'), el('span', { title: m.time }, m.time.split(' ').slice(2).join(' ')), el('span', {}, (m.body || '').slice(0, 80)), flag);
    flag.onclick = async (e) => { e.stopPropagation(); await call('unread', { id: id(m) }); m.unread = true; flag.title = 'Mark as read'; row.setAttribute('aria-label', 'Unread message'); };
    if (inInbox) row.onclick = () => show(m, row);
    return row;
  }));
}
async function show(m, row) {
  await leave();
  for (const r of document.querySelectorAll('[role=option]')) r.setAttribute('aria-selected', String(r === row));
  open = m;
  await later(300);
  if (open !== m) return;
  const button = (label) => { const b = el('button', { role: 'menuitem', 'aria-label': label }, label); b.onclick = () => form(m, label === 'Reply all'); return b; };
  $('#pane').replaceChildren(el('div', { role: 'heading' }, m.subject), el('div', { 'data-testid': 'SentReceivedSavedTime' }, m.time), el('div', { 'aria-label': 'Message body', style: 'white-space:pre-wrap' }, m.body), button('Reply'), button('Reply all'), button('Forward'));
  await later(S.peopleAfterMs);
  if (open !== m) return;
  // Every person on these lines has an address in the page's own data, also where the line shows a name only.
  const one = (p) => { const e = el('span', {}, p.name); e['__reactProps$ab1'] = { children: { props: { recipient: record(p), editor: { viewState: { mailboxInfo: { mailboxSmtpAddress: '${ME.address}' } } } } } }; return e; };
  const line = (label, ps) => ps.length ? [el('div', { 'aria-label': label + ': ' + ps.map((p) => p.name).join('; ') }, label, ...ps.map(one))] : [];
  $('#pane').prepend(el('div', { 'aria-label': 'From: ' + m.from.name }, m.from.name + '<' + m.from.address + '>'), ...line('To', m.to), ...line('Cc', m.cc));
}
const kindOf = (p) => p.kind ?? (p.directory ? 'Mailbox' : 'OneOff');
const record = (p, kind) => ({ displayText: p.name + ' <' + p.address + '>', persona: { EmailAddress: { Name: p.name, EmailAddress: p.nameless ? '/o=ExchangeLabs/cn=someone' : p.address, MailboxType: kind ?? kindOf(p) } } });
function pill(p) {
  const shown = p.directory || p.nameless || p.kind || p.kindOnForm !== undefined ? p.name : p.name === p.address ? p.address : p.name + ' <' + p.address + '>';
  const inner = el('span', {}, shown);
  // Everyone is kept with a full record, and people of the university with the bare address too.
  inner['__reactProps$ab1'] = { children: { props: p.directory || p.kindOnForm === '' ? { smtp: p.address, mailboxInfo: { smtp: '${ME.address}' } } : { mailboxInfo: { smtp: '${ME.address}' } } } };
  const e = el('span', { contenteditable: 'false', 'aria-label': p.directory ? 'unknown' + p.name : shown }, inner, '\\u200b');
  if (p.kindOnForm !== '') e['__reactProps$ab1'] = { children: { props: { children: { props: { recipient: record(p, p.kindOnForm) } } } } };
  e.who = p;
  return e;
}
async function form(m, all) {
  await later(300);
  const mine = (p) => p.address === '${ME.address}';
  const to = all ? [m.from, ...(m.replyTo || []), ...m.to.filter((p) => !mine(p))] : [m.from];
  const cc = all ? m.cc.filter((p) => !mine(p)) : [];
  const well = (label, ps) => {
    const w = el('div', { 'aria-label': label, contenteditable: 'true' }, ...ps.map(pill));
    w.oninput = async () => {
      const text = [...w.childNodes].filter((n) => n.nodeType === 3).map((n) => n.data).join('');
      if (!text.includes(';')) return;
      await later(100);
      for (const n of [...w.childNodes]) if (n.nodeType === 3) n.remove();
      w.append(pill({ name: text.replace(/;/g, '').trim(), address: text.replace(/;/g, '').trim() }));
    };
    return w;
  };
  const box = el('div', { role: 'textbox', contenteditable: 'true', 'aria-label': 'Message body, press Alt+F10 to exit' });
  box.innerHTML = '<div><br></div>';
  let saved = false;
  box.oninput = () => { if (!saved) { saved = true; call('draft', { conv: m.conv }); } };
  const head = el('div', { id: 'divRplyFwdMsg' });
  head.innerText = 'From: ' + m.from.name + ' <' + m.from.address + '>\\nSent: ' + m.time + '\\nTo: ' + m.to.map((p) => p.name).join('; ') + '\\nSubject: ' + m.subject;
  const send = el('button', { 'aria-label': 'Send', id: 'splitButton-r1__primaryActionButton' }, 'Send');
  const discard = el('button', { id: 'discardCompose', 'aria-label': 'Discard' }, 'Discard');
  const subject = el('input', { 'aria-label': 'Subject' }); subject.value = /^re:/i.test(m.subject) ? m.subject : 'Re: ' + m.subject;
  const f = el('div', { id: 'form' }, el('button', {}, 'From: ${ME.address}'), well('To', to), well('Cc', cc), subject, box, head, el('div', { style: 'white-space:pre-wrap' }, 'Warning: This email has been sent from outside KFUPM.\\n' + m.body), send, discard);
  $('#pane').append(f);
  const dialog = (text, buttons) => { const d = el('div', { role: 'dialog' }, el('p', {}, text)); for (const [label, fn] of buttons) { const b = el('button', {}, label); b.onclick = () => { d.remove(); fn?.(); }; d.append(b); } document.body.append(d); };
  const close = () => f.remove();
  discard.onclick = () => { if (S.noDiscard) return; if (!saved) return close(); dialog('Discard message? This draft will be deleted.', [['OK', async () => { await call('undraft', { conv: m.conv }); close(); }], ['Cancel', null]]); };
  send.onclick = async () => {
    const people = (label) => [...f.querySelectorAll('[aria-label="' + label + '"] > span')].map((p) => p.who.address);
    const mail = { conv: m.conv, to: people('To'), cc: people('Cc'), subject: subject.value, lines: box.innerText.split('\\n').map((l) => l.trim()).filter(Boolean), links: [...box.querySelectorAll('a')].map((a) => a.getAttribute('href')), html: box.innerHTML };
    const how = (await call('press')).send;
    const leaves = async (ms) => { await later(300); close(); await later(ms); await call('sent', mail); };
    if (how === 'ok') return leaves(4000);
    if (how === 'lost') { await later(300); await call('undraft', { conv: m.conv }); return close(); }
    if (how === 'kept') { await later(300); return close(); }
    if (how === 'asks') return dialog('You may have forgotten to attach a file.', [['Send', () => leaves(0)], ["Don't send", null]]);
    if (how === 'asks-late') return dialog('You may have forgotten to attach a file.', [['Send', () => leaves(0)], ["Don't send", async () => { await later(20000); await call('sent', mail); }]]);
    if (how === 'tip') { dialog('Turn on notifications?', [['Yes', null], ['No', () => call('clicked')]]); await later(900); return leaves(0); }
    if (how === 'sending') { let stopped = false; dialog('Your message is being sent.', [['Cancel', () => { stopped = true; call('clicked'); }]]); await later(2500); if (!stopped) return leaves(0); return; }
    if (how === 'freezes') for (;;) {}
  };
  await later(300);
  const signature = el('div', { id: 'Signature' }); signature.innerHTML = '<p>FARAH SAMPLE EXAMPLE</p><p>Student</p>';
  box.append(signature, el('div', {}, el('br')));
}
// New mail shows up in the list by itself.
async function refresh() { if (!open) await list(0); }
call('state').then((s) => { S = s; tree(); tabs(); list(0); });
</script></body></html>`;

function answer(what: string, data: Record<string, string>): unknown {
  const idOf = (m: Mail) => `${m.conv}|${m.time}|${m.from.address}`;
  const mail = server.inbox.find((m) => idOf(m) === data.id);
  if (what === 'read' && mail) mail.unread = false;
  if (what === 'unread' && mail) mail.unread = true;
  if (what === 'draft') server.drafts.unshift({ conv: data.conv as string, time: server.now });
  if (what === 'undraft') server.drafts = server.drafts.filter((d) => d.own || d.conv !== data.conv);
  if (what === 'clicked') server.clicked++;
  if (what === 'press') {
    server.pressed++;
    return { send: server.send };
  }
  if (what === 'sent') {
    server.sent.unshift({ ...(data as unknown as Sent), time: server.now });
    server.drafts = server.drafts.filter((d) => d.own || d.conv !== data.conv);
  }
  return { inbox: server.inbox, sent: server.sent.filter((m) => !m.late || server.pressed > 0), drafts: server.drafts, peopleAfterMs: server.peopleAfterMs, lingers: server.lingers, noDiscard: server.noDiscard };
}

let context: BrowserContext | null = null;
/** Addresses the page asked for that are not the fake's own. Stays empty. */
export const strays: string[] = [];

/** Points Relay's reader at the fake page and shortens the waiting in Node to match the page's faster clock. */
export function useFakeOutlook(): void {
  net.lookup = async () => ({});
  Object.assign(waits, { pickerMs: 60, settleMs: 40, closeMs: 40, proofMs: 120 });
  Object.assign(listWait, { everyMs: 25 });
  Object.assign(tabWait, { everyMs: 25 });
  Object.assign(signInWait, { tries: 4, everyMs: 5 });
  Object.assign(times, { everyMs: 25 });
  markWait.ms = 50;
  fs.mkdirSync(FILES.chromeProfile, { recursive: true });
  fs.writeFileSync(path.join(FILES.chromeProfile, 'Local State'), '{}');
  browser.seams.launch = async () => {
    context = null;
    context = await chromium.launchPersistentContext(FILES.chromeProfile, { channel: 'chrome', headless: true, viewport: { width: 1200, height: 900 } });
    await context.route('**/*', async (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== 'https://outlook.cloud.microsoft') {
        strays.push(url.origin);
        return route.abort();
      }
      if (url.pathname.startsWith('/fake/')) return route.fulfill({ json: answer(url.pathname.slice(6), JSON.parse(route.request().postData() || '{}') as Record<string, string>) });
      if (url.pathname.startsWith('/mail')) return route.fulfill({ contentType: 'text/html', body: HTML });
      return route.fulfill({ status: 404, body: '' });
    });
    return context;
  };
}

/** New mail shows up in the list, as Outlook does it by itself. */
export async function refresh(): Promise<void> {
  const page = context?.pages()[0];
  if (page?.url().startsWith('https://outlook.')) await page.evaluate('refresh()');
}

/** The page as it is now, for a direct look in a test. */
export function fakePage(): Page {
  const page = context?.pages()[0];
  if (!page) throw new Error('the fake page is not open');
  return page;
}
