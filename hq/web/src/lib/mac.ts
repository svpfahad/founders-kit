/** Talks to the Mac app when the page runs inside it; falls back to the browser. */
import { isCallService, linkVerdict, siteLabel } from '../../../shared/sites.ts';
import type { AppearanceChoice, JoinTarget, MacMessage } from '../../../shared/types.ts';
import { IS_DEMO } from '../api.ts';
import { go, href } from './route.ts';
import { toast } from './toast.ts';

declare global {
  interface Window {
    webkit?: { messageHandlers?: { hq?: { postMessage: (m: MacMessage) => void } } };
  }
}

function post(m: MacMessage): boolean {
  const h = window.webkit?.messageHandlers?.hq;
  if (!h) return false;
  try {
    h.postMessage(m);
    return true;
  } catch {
    return false;
  }
}

export function isWebLink(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Opens an http(s) link. Any other scheme is refused. A site HQ does not know by name, and a link
 * to a known site that is neither a plain page nor a meeting's own link, is opened only after a
 * question that shows its address: the Mac app asks, and in a browser this does, by the same rule.
 */
export function openUrl(url: string): void {
  if (!isWebLink(url)) {
    toast('This link is not a web address, so HQ will not open it.');
    return;
  }
  if (post({ type: 'open-url', url })) return;
  if (IS_DEMO) {
    toast(`Demo: this would open ${siteLabel(url)}.`);
    return;
  }
  const [verdict, name = ''] = linkVerdict(url).split('\t');
  if (verdict === 'refuse') {
    toast('This link is not a plain web address, so HQ will not open it.');
    return;
  }
  if (verdict === 'ask') {
    const ask = `Open ${name}?\n\nHQ does not know this site. Check the address before you sign in or type a password there.\n\n${url}`;
    if (!window.confirm(ask)) return;
  }
  if (verdict === 'check') {
    const ask = `Open this ${name} link?\n\nThis is not a plain page or a meeting link, so it can open a form or a message that is already written. Read what opens before you send or submit anything.\n\n${url}`;
    if (!window.confirm(ask)) return;
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}

/** Shows a brief in the main window, with a Back button above it. Never in a window of its own. */
export function openBrief(id: string): void {
  if (document.body.classList.contains('is-menubar')) showMain(href('brief', id));
  else go('brief', id);
}

/** From the menu-bar panel: bring the main window forward on a route. */
export function showMain(route: string): void {
  if (post({ type: 'show-main', route })) return;
  window.location.hash = route;
}

/** True inside the HQ Mac app (WKWebView with the hq message handler). */
export function inMacApp(): boolean {
  return Boolean(window.webkit?.messageHandlers?.hq);
}

/** Asks macOS for the calendar, or opens System Settings where HQ can be switched on. */
export function askCalendarAccess(): void {
  if (post({ type: 'calendar-access' })) return;
  toast(IS_DEMO ? 'Demo: the Mac app would ask macOS for the calendar here.' : 'Open HQ from the Mac app to allow the calendar.');
}

export function sendAppearance(value: AppearanceChoice): void {
  post({ type: 'appearance', value });
}

/**
 * Where a join link goes, read from the link itself: "Meet", "Zoom", or the site's own address
 * ("example.org") for a site HQ does not know by name. Never the words that came with the link.
 */
export function joinSite(j: JoinTarget): string {
  if (j.kind !== 'link') return '';
  return siteLabel(j.url) || j.label.trim();
}

/** "Meet" → "Google Meet" for sentences. */
export function joinName(j: JoinTarget): string {
  const site = joinSite(j);
  return site === 'Meet' ? 'Google Meet' : site;
}

/** True for a link to Meet, Zoom, Teams, Jitsi or Webex: the only links the menu bar joins in one click. */
export function isCallLink(j: JoinTarget): boolean {
  return j.kind === 'link' && isCallService(j.url);
}
