/**
 * The sites HQ knows by name. A link to one of them gets a button that names it ("Open LinkedIn");
 * a link to any other site gets a button that names the site's own address ("Open example.org"),
 * and the Mac app asks before it opens it.
 *
 * Links reach HQ from the autopilot's files, and their text began in emails and on web pages, so a
 * link is never trusted for what the words around it say. The same list and the same rules are in
 * the Mac app (mac/Sources/HQ/KnownSites.swift): change both together. A test compares the lists.
 */

/** [host, name, whether its subdomains count too]. Hosts that carry other people's pages are left out. */
export const KNOWN_SITES: ReadonlyArray<readonly [string, string, boolean]> = [
  // Call services
  ['meet.google.com', 'Meet', false],
  ['zoom.us', 'Zoom', true],
  ['teams.microsoft.com', 'Teams', false],
  ['teams.live.com', 'Teams', false],
  ['webex.com', 'Webex', true],
  ['meet.jit.si', 'Jitsi', false],
  // Where the work happens
  ['linkedin.com', 'LinkedIn', true],
  ['mail.google.com', 'Gmail', false],
  ['calendar.google.com', 'Google Calendar', false],
  ['outlook.office.com', 'Outlook', false],
  ['outlook.office365.com', 'Outlook', false],
  ['outlook.live.com', 'Outlook', false],
  ['web.whatsapp.com', 'WhatsApp', false],
  ['wa.me', 'WhatsApp', false],
  ['kfupm.edu.sa', 'KFUPM', true],
];

/** The names, from the list above, of the services a call can be joined on. */
export const CALL_SERVICES: ReadonlySet<string> = new Set(['Meet', 'Zoom', 'Teams', 'Jitsi', 'Webex']);

/** One part of a path that is made of letters, digits, dots, dashes and underscores. */
const WORD = /^[A-Za-z0-9._-]+$/;

/** Second-level labels that belong to the country ending: "example.co.uk" is one site, not "co.uk". */
const SECOND_LEVEL = new Set(['co', 'com', 'org', 'net', 'edu', 'gov', 'ac', 'sch', 'mil', 'med']);

/**
 * Sites that carry other people's pages under their own name: a form on docs.google.com, a page
 * on anything.web.app. For these the whole host is shown, not only the site that runs it, because
 * "google.com" would name the landlord and hide the tenant.
 */
export const SHARED_SITES: ReadonlySet<string> = new Set([
  'google.com',
  'googleusercontent.com',
  'appspot.com',
  'web.app',
  'firebaseapp.com',
  'sharepoint.com',
  'office.com',
  'microsoft.com',
  'live.com',
  'windows.net',
  'azurewebsites.net',
  'amazonaws.com',
  'cloudfront.net',
  'github.io',
  'gitlab.io',
  'pages.dev',
  'workers.dev',
  'vercel.app',
  'netlify.app',
  'herokuapp.com',
  'onrender.com',
  'notion.site',
  'wixsite.com',
  'weebly.com',
  'blogspot.com',
  'wordpress.com',
  'webflow.io',
  'typeform.com',
  'jotform.com',
  'dropboxusercontent.com',
]);

/**
 * The host of a web link, read from the text itself by rules every URL parser agrees on:
 * "http://" or "https://", then letters, digits, dots and dashes, then an optional port. Null for
 * anything else: a name or password before the host, a backslash or a space in it, an address in
 * brackets. The Mac app reads a link the same way, so a button, the app and the browser never
 * disagree about where a link goes.
 */
export function plainHost(value: string): string | null {
  return splitLink(value)?.host ?? null;
}

/**
 * The host of a web link and everything after it, by the rule above. The host is a name: labels
 * of letters, digits and dashes with single dots between them, the last one starting with a
 * letter (so not an address in numbers), and the port, when there is one, is at most 65535.
 */
function splitLink(value: string): { host: string; rest: string } | null {
  if (new TextEncoder().encode(value).length > 4096) return null;
  const match = /^https?:\/\/([a-z0-9.-]*)(?::([0-9]{1,5}))?(?=[/?#]|$)/i.exec(value);
  if (!match) return null;
  if (match[2] !== undefined && Number(match[2]) > 65535) return null;
  // One dot at the end is the full form of a name ("example.org."). Two are no name at all.
  const host = (match[1] as string).toLowerCase().replace(/\.$/, '');
  if (!/^[a-z0-9-]+(?:\.[a-z0-9-]+)*$/.test(host) || !/(?:^|\.)[a-z][a-z0-9-]*$/.test(host)) return null;
  return { host, rest: value.slice(match[0].length) };
}

/**
 * True when a link carries more than the address of a page: a "?" anywhere after the host, or a
 * "#" part with "=" or "&" in it. Such a link can open a message or a form that is already filled
 * in ("…?text=", "…?view=cm&to="), so even on a known site it is opened only after a question.
 * Read from the text, like the host, so the page and the Mac app agree.
 */
export function carriesInput(value: string): boolean {
  const rest = splitLink(value)?.rest;
  if (rest === undefined) return false;
  if (rest.includes('?')) return true;
  const hash = rest.indexOf('#');
  return hash >= 0 && /[=&]/.test(rest.slice(hash));
}

/** What follows the host of a link, up to "?" or "#", without one "/" at its end. */
function pathOf(value: string): string {
  const rest = splitLink(value)?.rest ?? '';
  const path = rest.slice(0, rest.search(/[?#]|$/));
  return path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path;
}

/**
 * True when the path of a link is not written the plain way, so that a browser or the site reads
 * another page from it than its text shows: a "." or ".." part, an empty part ("//"), a "\", a
 * ";" (some sites cut a part off at it), a space or a control character, or a "%" code for a
 * character that needs none ("%2e", "%6d").
 * "/l/meetup-join/x/../../chat/0/0" is a chat with a message already written, not a meeting.
 */
function oddPath(value: string): boolean {
  const rest = splitLink(value)?.rest ?? '';
  const path = rest.slice(0, rest.search(/[?#]|$/));
  if (/[\u0000-\u0020\u007f\\;]/.test(path)) return true;
  for (let at = path.indexOf('%'); at >= 0; at = path.indexOf('%', at + 1)) {
    const code = path.slice(at + 1, at + 3);
    if (!/^[0-9A-Fa-f]{2}$/.test(code)) return true;
    if (/[A-Za-z0-9._~\-/\\%]/.test(String.fromCharCode(parseInt(code, 16)))) return true;
  }
  const parts = path.split('/');
  return parts.some((part, index) => (part === '' && index > 0 && index < parts.length - 1) || part === '.' || part === '..');
}

/**
 * True when a path on a call service is a meeting's own link: "/abc-defg-hij" on Meet, "/j/8812"
 * on Zoom. Any other page there, such as a sign-up form or a redirect, is somebody's page and not
 * a call.
 */
function isJoinPath(name: string, path: string): boolean {
  const parts = path.split('/');
  if (parts[0] !== '' || parts.length < 2) return false;
  const a = parts[1] as string;
  const b = parts[2] ?? '';
  switch (name) {
    case 'Meet':
      return parts.length === 2 && /^[A-Za-z]{3}-[A-Za-z]{4}-[A-Za-z]{3}$/.test(a);
    case 'Zoom':
      return parts.length === 3 && ['j', 'w', 's', 'my'].includes(a) && WORD.test(b);
    case 'Teams':
      return (a === 'l' && b === 'meetup-join' && (parts[3] ?? '') !== '') || (parts.length === 3 && a === 'meet' && /^[0-9]+$/.test(b));
    case 'Webex':
      return parts.length === 3 && ((['meet', 'join', 'm'].includes(a) && WORD.test(b)) || (WORD.test(a) && b === 'j.php'));
    case 'Jitsi':
      return parts.length <= 3 && parts.slice(1).every((part) => WORD.test(part));
    default:
      return false;
  }
}

/**
 * True when a link to a known site opens without a question:
 *   - the address of a plain page (see carriesInput);
 *   - on a call service, a meeting's own link, with its "?pwd=…" part, or the service's front page;
 *   - any page of the portal, whose address the founder typed into the settings.
 * Anything else can open a form or a message that is already written ("…?text=",
 * "wa.me/message/…"), or somebody's own page on a call service, so the founder is asked first. So can a
 * path that is not written the plain way (see oddPath).
 */
function opensAtOnce(name: string, value: string): boolean {
  if (name === 'the portal') return true;
  if (oddPath(value)) return false;
  const path = pathOf(value);
  if (CALL_SERVICES.has(name)) {
    if (!isJoinPath(name, path)) return (path === '' || path === '/') && !carriesInput(value);
    const rest = splitLink(value)?.rest ?? '';
    const hash = rest.indexOf('#');
    return hash < 0 || !/[=&?]/.test(rest.slice(hash));
  }
  if (carriesInput(value)) return false;
  // A WhatsApp "message" link opens a chat with a message that its maker wrote in advance.
  const lower = path.replace(/[A-Z]/g, (letter) => letter.toLowerCase());
  return !(name === 'WhatsApp' && (lower === '/message' || lower.startsWith('/message/')));
}

/** The host of a link that is a plain web address, and that the URL parser reads the same way. Else null. */
function hostOf(value: string): string | null {
  const plain = plainHost(value);
  if (plain === null) return null;
  try {
    const url = new URL(value);
    if (url.username !== '' || url.password !== '') return null;
    return url.hostname.toLowerCase().replace(/\.$/, '') === plain ? plain : null;
  } catch {
    return null;
  }
}

/** The name HQ knows this host by ("LinkedIn"), or null when it does not know it. `portal`: see portalHost. */
export function knownSiteName(host: string, portal: string | null = null): string | null {
  const h = host.toLowerCase().replace(/\.$/, '');
  for (const [known, name, subdomains] of KNOWN_SITES) {
    if (h === known || h === `www.${known}` || (subdomains && h.endsWith(`.${known}`))) return name;
  }
  return portal !== null && (h === portal || h === `www.${portal}`) ? 'the portal' : null;
}

/**
 * The host of the programme's portal, from its address in the settings. It is in no list, because every
 * programme has its own. Only that one host counts, over https, and never a site that has a name
 * already or that carries other people's pages: then the founder is asked, as for any other site.
 */
export function portalHost(address: string): string | null {
  const host = hostOf(address);
  if (host === null || !/^https:/i.test(address) || knownSiteName(host) !== null) return null;
  const own = host.replace(/^www\./, '');
  return own.includes('.') && ![...SHARED_SITES].some((site) => own === site || own.endsWith(`.${site}`)) ? own : null;
}

/**
 * The part of a host that names who runs it: "session-check.example" from
 * "linkedin.com.session-check.example". An approximation that is good enough to show: the last two
 * labels, or three when the second-last is a country's "co", "com", "edu" and the like.
 */
export function siteOf(host: string): string {
  const h = host.toLowerCase().replace(/\.$/, '');
  if (/^[0-9.]+$/.test(h) || h.includes(':')) return h; // an address in numbers
  const labels = h.split('.').filter(Boolean);
  if (labels.length <= 2) return labels.join('.');
  const last = labels[labels.length - 1] as string;
  const second = labels[labels.length - 2] as string;
  const take = last.length === 2 && SECOND_LEVEL.has(second) ? 3 : 2;
  const site = labels.slice(-take).join('.');
  // On a site that carries other people's pages the whole host is the honest name ("www." aside).
  if (SHARED_SITES.has(site)) return labels.length === take + 1 && labels[0] === 'www' ? site : labels.join('.');
  return site;
}

/** What to call the site behind a link: its known name, else its own address. "" when it is not a web link. */
export function siteLabel(url: string, portal: string | null = null): string {
  const host = hostOf(url);
  if (host === null) return '';
  return knownSiteName(host, portal) ?? siteOf(host);
}

/** True when the link goes to a site HQ knows by name. */
export function isKnownSite(url: string): boolean {
  const host = hostOf(url);
  return host !== null && knownSiteName(host) !== null;
}

/**
 * What happens to a link when it is opened, in the Mac app's own words (`HQ --site <link>`):
 * "open<TAB>Meet" at once for a plain page or a meeting's own link on a known site,
 * "check<TAB>Gmail" after a question for any other link to a known site, "ask<TAB>example.org"
 * after a question for any other site, "refuse" for a link that is not a plain web address.
 */
export function linkVerdict(url: string, portal: string | null = null): string {
  const host = hostOf(url);
  if (host === null) return 'refuse';
  const name = knownSiteName(host, portal);
  if (name === null) return `ask\t${siteOf(host)}`;
  return opensAtOnce(name, url) ? `open\t${name}` : `check\t${name}`;
}

/** True for an https link to Meet, Zoom, Teams, Jitsi or Webex. */
export function isCallService(url: string): boolean {
  const host = hostOf(url);
  return host !== null && url.trim().toLowerCase().startsWith('https:') && CALL_SERVICES.has(knownSiteName(host) ?? '');
}
