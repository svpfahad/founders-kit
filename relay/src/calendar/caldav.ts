// The HTTP layer to Google Calendar's CalDAV server: auth header, PROPFIND, REPORT, GET, PUT, DELETE and the
// scheduling-outbox free-busy query. Everything goes through `seams.send`, so tests replace the network.
// Reads are retried once; a PUT or DELETE is never repeated blindly (see putEvent).
import { config } from '../config.ts';
import { RelayError } from '../errors.ts';
import { getSecret } from '../secrets.ts';
import { refuseInTest } from '../testrun.ts';

export const ORIGIN = 'https://www.google.com';
const ROOT = `${ORIGIN}/calendar/dav/`;
const TIMEOUT_MS = 20_000;

export interface DavRequest {
  method: string;
  url: string;
  headers?: Record<string, string>;
  body?: string;
}

export interface DavResponse {
  status: number;
  headers: Record<string, string>;
  body: string;
}

/** The real network. Adds the auth header here, so nothing else (and no fake) ever sees the password. */
async function realSend(req: DavRequest): Promise<DavResponse> {
  refuseInTest('calendar');
  const user = config().gmail.user;
  const auth = 'Basic ' + Buffer.from(`${user}:${getSecret('gmail-app-password')}`).toString('base64');
  const res = await fetch(req.url, {
    method: req.method,
    headers: { ...(req.headers ?? {}), Authorization: auth },
    body: req.body,
    redirect: 'manual',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const headers: Record<string, string> = {};
  res.headers.forEach((v, k) => {
    headers[k.toLowerCase()] = v;
  });
  return { status: res.status, headers, body: await res.text() };
}

/** Tests replace `send` with a fake server. */
export const seams = { send: realSend as (req: DavRequest) => Promise<DavResponse> };

export function calendarUrl(id: string): string {
  return `${ROOT}${encodeURIComponent(id)}/events/`;
}

export function homeUrl(): string {
  return `${ROOT}${encodeURIComponent(config().gmail.user)}/`;
}

export function outboxUrl(): string {
  return `${ROOT}${encodeURIComponent(config().gmail.user)}/outbox/`;
}

export function eventUrl(calendarId: string, uid: string): string {
  return `${calendarUrl(calendarId)}${encodeURIComponent(uid)}.ics`;
}

/** An href from a REPORT, made absolute. Only paths on Google's CalDAV server are accepted, so a write never goes elsewhere. */
export function hrefUrl(href: string): string {
  const url = new URL(href, ORIGIN);
  if (url.origin !== ORIGIN || !url.pathname.startsWith('/calendar/dav/')) throw new RelayError('calendar_bad_href', 'The calendar server gave an event address outside its own calendar folder.');
  return url.toString();
}

function failure(e: unknown): string {
  const err = e as { name?: string; cause?: { code?: string } };
  if (err?.name === 'TimeoutError' || err?.name === 'AbortError') return 'timed out';
  return err?.cause?.code ?? (e instanceof Error ? e.message.split('\n')[0] : String(e)) ?? 'network error';
}

/** A read: retried once after a network failure, a timeout or a 5xx answer. */
async function read(req: DavRequest): Promise<DavResponse> {
  let last = '';
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await seams.send(req);
      if (res.status >= 500 && attempt === 0) {
        last = `HTTP ${res.status}`;
        continue;
      }
      return res;
    } catch (e) {
      if (e instanceof RelayError) throw e;
      last = failure(e);
    }
  }
  throw new RelayError('calendar_network', `The calendar server did not answer a ${req.method} (${last}).`);
}

export async function propfind(url: string, depth: '0' | '1', body: string): Promise<DavResponse> {
  return read({ method: 'PROPFIND', url, headers: { Depth: depth, 'Content-Type': 'application/xml; charset=utf-8' }, body });
}

export async function report(url: string, body: string): Promise<DavResponse> {
  return read({ method: 'REPORT', url, headers: { Depth: '1', 'Content-Type': 'application/xml; charset=utf-8' }, body });
}

export async function getEvent(url: string): Promise<DavResponse> {
  return read({ method: 'GET', url });
}

export async function freeBusyPost(vcalendar: string): Promise<DavResponse> {
  return read({ method: 'POST', url: outboxUrl(), headers: { 'Content-Type': 'text/calendar; charset=utf-8' }, body: vcalendar });
}

/** Status 0 (with `error`) means no answer came: the outcome is unknown. */
export interface WriteOutcome {
  status: number;
  body: string;
  headers: Record<string, string>;
  error: string;
}

/**
 * One PUT, never repeated. A network failure or timeout comes back as status 0: the caller must then GET the
 * event to learn whether it was written.
 */
export async function putEvent(url: string, ics: string, opts: { create?: boolean; etag?: string } = {}): Promise<WriteOutcome> {
  const headers: Record<string, string> = { 'Content-Type': 'text/calendar; charset=utf-8' };
  if (opts.create) headers['If-None-Match'] = '*';
  if (opts.etag) headers['If-Match'] = opts.etag;
  try {
    return { ...(await seams.send({ method: 'PUT', url, headers, body: ics })), error: '' };
  } catch (e) {
    if (e instanceof RelayError) throw e;
    return { status: 0, body: '', headers: {}, error: failure(e) };
  }
}

/** One DELETE, never repeated. Status 0 means the outcome is unknown. */
export async function deleteEvent(url: string, etag?: string): Promise<WriteOutcome> {
  try {
    return { ...(await seams.send({ method: 'DELETE', url, headers: etag ? { 'If-Match': etag } : {} })), error: '' };
  } catch (e) {
    if (e instanceof RelayError) throw e;
    return { status: 0, body: '', headers: {}, error: failure(e) };
  }
}

// ---- A small reader for the multistatus XML the server answers PROPFIND and REPORT with. ----

export interface DavItem {
  href: string;
  /** Property local name (no namespace prefix) to its raw inner XML, from the propstat blocks with status 200. */
  props: Record<string, string>;
  /** Property names whose propstat status was not 200 (e.g. 404). */
  missing: string[];
}

const tag = (name: string) => new RegExp(`<(?:[\\w.-]+:)?${name}\\b[^>]*?(?:/>|>([\\s\\S]*?)</(?:[\\w.-]+:)?${name}>)`, 'g');

export function xmlText(raw: string): string {
  const cdata = /^\s*<!\[CDATA\[([\s\S]*)\]\]>\s*$/.exec(raw);
  if (cdata) return cdata[1] as string;
  return raw
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&amp;/g, '&');
}

/** The direct child elements of an XML fragment: local name and inner XML. */
export function children(xml: string): { name: string; inner: string }[] {
  const out: { name: string; inner: string }[] = [];
  const re = /<(?:([\w.-]+):)?([\w.-]+)\b[^>]*?(\/?)>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    if (xml[m.index + 1] === '/' || xml[m.index + 1] === '?' || xml[m.index + 1] === '!') continue;
    const full = (m[1] ? `${m[1]}:` : '') + (m[2] as string);
    if (m[3] === '/') {
      out.push({ name: m[2] as string, inner: '' });
      continue;
    }
    // Find the matching close tag, counting nested elements of the same name.
    let depth = 1;
    const scan = new RegExp(`<(/?)${full.replace(/[.]/g, '\\.')}\\b[^>]*?(/?)>`, 'g');
    scan.lastIndex = re.lastIndex;
    let s: RegExpExecArray | null;
    let end = xml.length;
    let after = xml.length;
    while ((s = scan.exec(xml))) {
      if (s[2] === '/') continue;
      depth += s[1] ? -1 : 1;
      if (depth === 0) {
        end = s.index;
        after = scan.lastIndex;
        break;
      }
    }
    out.push({ name: m[2] as string, inner: xml.slice(re.lastIndex, end) });
    re.lastIndex = after;
  }
  return out;
}

export function parseMultistatus(xml: string): DavItem[] {
  const items: DavItem[] = [];
  for (const m of xml.matchAll(tag('response'))) {
    const inner = m[1] ?? '';
    const parts = children(inner);
    const href = xmlText((parts.find((p) => p.name === 'href')?.inner ?? '').trim());
    const props: Record<string, string> = {};
    const missing: string[] = [];
    for (const ps of parts.filter((p) => p.name === 'propstat')) {
      const kids = children(ps.inner);
      const status = kids.find((k) => k.name === 'status')?.inner ?? '';
      const prop = kids.find((k) => k.name === 'prop')?.inner ?? '';
      for (const p of children(prop)) {
        if (/\s200\s/.test(` ${status} `)) props[p.name] = p.inner;
        else missing.push(p.name);
      }
    }
    items.push({ href, props, missing });
  }
  return items;
}

export interface ScheduleAnswer {
  /** The recipient, without "mailto:", lower case. */
  recipient: string;
  /** e.g. "2.0;Success" or "3.8;No authority". */
  status: string;
  calendarData: string;
}

/** Reads the scheduling outbox's answer to a free-busy query: one block per attendee asked about. */
export function parseScheduleResponse(xml: string): ScheduleAnswer[] {
  const out: ScheduleAnswer[] = [];
  for (const m of xml.matchAll(tag('response'))) {
    const kids = children(m[1] ?? '');
    const recipientXml = kids.find((k) => k.name === 'recipient')?.inner ?? '';
    const href = children(recipientXml).find((k) => k.name === 'href')?.inner ?? recipientXml;
    out.push({
      recipient: xmlText(href.trim()).replace(/^mailto:/i, '').trim().toLowerCase(),
      status: xmlText(kids.find((k) => k.name === 'request-status')?.inner ?? '').trim(),
      calendarData: xmlText(kids.find((k) => k.name === 'calendar-data')?.inner ?? ''),
    });
  }
  return out;
}
