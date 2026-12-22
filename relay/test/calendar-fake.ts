// A fake Google CalDAV server for the calendar tests: calendars in memory, a scripted free/busy answer,
// and a record of every request, so a test can prove that nothing was written.
import { seams, type DavRequest, type DavResponse } from '../src/calendar/caldav.ts';

export const USER = 'farah.example@gmail.com';
export const PERSONAL = 'personal123abc@group.calendar.google.com';
export const HOLIDAY = 'en.saudiarabian#holiday@virtual';
export const SHARED = ['shared.one@example.com', 'shared.two@example.com'];

interface Stored {
  text: string;
  etag: number;
}

export interface Fake {
  /** calendar id -> object file name (as in the URL, decoded) -> object. */
  calendars: Record<string, Map<string, Stored>>;
  /** attendee -> FREEBUSY lines answered for it. */
  freeBusy: Record<string, string[]>;
  /** attendee -> request-status (default 2.0;Success). */
  fbStatus: Record<string, string>;
  requests: DavRequest[];
  /** Calendar ids whose REPORT answers HTTP 500. */
  failReport: Set<string>;
  /** Throw a network error for this method (every time). */
  networkDown: Set<string>;
  /** The next PUT: answer this status, or time out before or after storing. */
  nextPut: number | 'timeout-before' | 'timeout-after' | null;
  /** GET of this file name answers 404 once (to test the 412 race). */
  hideOnce: string | null;
  /** Added to every event the server stores on create, as Google adds a Meet link. */
  conferenceOnCreate: string | null;
}

export const fake: Fake = {
  calendars: {},
  freeBusy: {},
  fbStatus: {},
  requests: [],
  failReport: new Set(),
  networkDown: new Set(),
  nextPut: null,
  hideOnce: null,
  conferenceOnCreate: null,
};

export function resetFake(): void {
  fake.calendars = { [USER]: new Map(), [PERSONAL]: new Map(), [HOLIDAY]: new Map() };
  fake.freeBusy = {};
  fake.fbStatus = {};
  fake.requests = [];
  fake.failReport = new Set();
  fake.networkDown = new Set();
  fake.nextPut = null;
  fake.hideOnce = null;
  fake.conferenceOnCreate = null;
}

let etagCounter = 1;

/** Puts a calendar object straight into the fake (as if it was made elsewhere). */
export function seed(calendar: string, file: string, text: string): void {
  (fake.calendars[calendar] as Map<string, Stored>).set(file, { text, etag: etagCounter++ });
}

export function writes(): DavRequest[] {
  return fake.requests.filter((r) => r.method === 'PUT' || r.method === 'DELETE');
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const href = (cal: string, file?: string) => `/calendar/dav/${encodeURIComponent(cal)}/events/${file ? encodeURIComponent(file) : ''}`;
const res = (status: number, body = '', headers: Record<string, string> = {}): DavResponse => ({ status, body, headers });

function parse(url: string): { kind: 'home' | 'outbox' | 'calendar' | 'object' | 'other'; cal?: string; file?: string } {
  const p = new URL(url).pathname;
  let m = /^\/calendar\/dav\/([^/]+)\/$/.exec(p);
  if (m) return { kind: 'home' };
  m = /^\/calendar\/dav\/([^/]+)\/outbox\/$/.exec(p);
  if (m) return { kind: 'outbox' };
  m = /^\/calendar\/dav\/([^/]+)\/events\/$/.exec(p);
  if (m) return { kind: 'calendar', cal: decodeURIComponent(m[1] as string) };
  m = /^\/calendar\/dav\/([^/]+)\/events\/([^/]+)$/.exec(p);
  if (m) return { kind: 'object', cal: decodeURIComponent(m[1] as string), file: decodeURIComponent(m[2] as string) };
  return { kind: 'other' };
}

async function send(req: DavRequest): Promise<DavResponse> {
  fake.requests.push(req);
  if (fake.networkDown.has(req.method)) throw Object.assign(new Error('fetch failed'), { cause: { code: 'ECONNRESET' } });
  const where = parse(req.url);
  if (req.method === 'PROPFIND' && where.kind === 'home') {
    const cal = (id: string, name: string, extra = '') => `<D:response><D:href>${href(id)}</D:href><D:propstat><D:status>HTTP/1.1 200 OK</D:status><D:prop><D:resourcetype><D:collection/><caldav:calendar/>${extra}</D:resourcetype><D:displayname>${name}</D:displayname></D:prop></D:propstat></D:response>`;
    return res(207, `<?xml version="1.0" encoding="UTF-8"?><D:multistatus xmlns:D="DAV:" xmlns:caldav="urn:ietf:params:xml:ns:caldav" xmlns:cs="http://calendarserver.org/ns/"><D:response><D:href>/calendar/dav/${encodeURIComponent(USER)}/</D:href><D:propstat><D:status>HTTP/1.1 200 OK</D:status><D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop></D:propstat></D:response>${cal(USER, 'Farah Example')}${cal(HOLIDAY, 'Holidays in Saudi Arabia', '<cs:shared/>')}${cal(PERSONAL, 'Personal', '<cs:shared/>')}<D:response><D:href>/calendar/dav/${encodeURIComponent(USER)}/outbox/</D:href><D:propstat><D:status>HTTP/1.1 200 OK</D:status><D:prop><D:resourcetype><D:collection/><caldav:schedule-outbox/></D:resourcetype></D:prop></D:propstat></D:response></D:multistatus>`);
  }
  if (req.method === 'REPORT' && where.kind === 'calendar') {
    if (fake.failReport.has(where.cal as string)) return res(500, 'error');
    const objects = fake.calendars[where.cal as string];
    if (!objects) return res(404);
    const items = [...objects.entries()].map(([file, o]) => `<D:response><D:href>${href(where.cal as string, file)}</D:href><D:propstat><D:status>HTTP/1.1 200 OK</D:status><D:prop><D:getetag>"${o.etag}"</D:getetag><caldav:calendar-data>${esc(o.text)}</caldav:calendar-data></D:prop></D:propstat></D:response>`);
    return res(207, `<?xml version="1.0" encoding="UTF-8"?><D:multistatus xmlns:D="DAV:" xmlns:caldav="urn:ietf:params:xml:ns:caldav">${items.join('')}</D:multistatus>`);
  }
  if (req.method === 'POST' && where.kind === 'outbox') {
    const attendees = [...(req.body ?? '').matchAll(/^ATTENDEE:mailto:(.+?)\r?$/gm)].map((m) => m[1] as string);
    const blocks = attendees.map((a) => {
      const lines = fake.freeBusy[a] ?? [];
      const data = ['BEGIN:VCALENDAR', 'METHOD:REPLY', 'BEGIN:VFREEBUSY', `ATTENDEE:mailto:${a}`, ...lines, 'END:VFREEBUSY', 'END:VCALENDAR'].join('\r\n');
      return `<caldav:response><caldav:recipient><D:href>mailto:${a}</D:href></caldav:recipient><caldav:request-status>${fake.fbStatus[a] ?? '2.0;Success'}</caldav:request-status><caldav:calendar-data>${esc(data)}</caldav:calendar-data></caldav:response>`;
    });
    return res(200, `<?xml version="1.0" encoding="UTF-8"?><caldav:schedule-response xmlns:D="DAV:" xmlns:caldav="urn:ietf:params:xml:ns:caldav">${blocks.join('')}</caldav:schedule-response>`);
  }
  if (where.kind === 'object') {
    const objects = fake.calendars[where.cal as string];
    if (!objects) return res(404);
    const file = where.file as string;
    const cur = objects.get(file);
    if (req.method === 'GET') {
      if (fake.hideOnce === file) {
        fake.hideOnce = null;
        return res(404);
      }
      return cur ? res(200, cur.text, { etag: `"${cur.etag}"` }) : res(404);
    }
    if (req.method === 'PUT') {
      const plan = fake.nextPut;
      fake.nextPut = null;
      if (plan === 'timeout-before') throw Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });
      if (typeof plan === 'number') return res(plan);
      if (req.headers?.['If-None-Match'] === '*' && cur) return res(412);
      if (req.headers?.['If-Match'] && (!cur || req.headers['If-Match'] !== `"${cur.etag}"`)) return res(412);
      let text = req.body ?? '';
      if (!cur && fake.conferenceOnCreate) text = text.replace('END:VEVENT', `X-GOOGLE-CONFERENCE:${fake.conferenceOnCreate}\r\nEND:VEVENT`);
      objects.set(file, { text, etag: etagCounter++ });
      if (plan === 'timeout-after') throw Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });
      return res(cur ? 204 : 201);
    }
    if (req.method === 'DELETE') {
      if (!cur) return res(404);
      if (req.headers?.['If-Match'] && req.headers['If-Match'] !== `"${cur.etag}"`) return res(412);
      objects.delete(file);
      return res(204);
    }
  }
  return res(400, 'unexpected request');
}

seams.send = send;
resetFake();
