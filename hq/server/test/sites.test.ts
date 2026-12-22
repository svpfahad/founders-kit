import './helpers/env.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { CALL_SERVICES, carriesInput, isCallService, isKnownSite, KNOWN_SITES, knownSiteName, linkVerdict, plainHost, portalHost, SHARED_SITES, siteLabel, siteOf } from '../../shared/sites.ts';
import { findLink } from '../src/lib/text.ts';
import { linkAction } from '../src/screens.ts';
import { must } from './helpers/util.ts';

describe('the Mac app and the server', () => {
  it('carry the same version: scripts/doctor.sh compares them before it runs the app\'s own check', () => {
    const root = path.resolve(import.meta.dirname, '..', '..');
    const plist = fs.readFileSync(path.join(root, 'mac', 'Resources', 'Info.plist'), 'utf8');
    const app = /<key>CFBundleShortVersionString<\/key>\s*<string>([^<]+)<\/string>/.exec(plist)?.[1];
    // Read the way doctor.sh reads it: the line as written in the source.
    const server = /^export const VERSION = '([0-9.]*)';/m.exec(fs.readFileSync(path.join(root, 'server', 'src', 'config.ts'), 'utf8'))?.[1];
    assert.ok(app, 'the version in Info.plist');
    assert.equal(app, server);
  });
});

describe('knownSiteName', () => {
  it('knows the call services and the places the work happens, with www and in any letter case', () => {
    assert.equal(knownSiteName('meet.google.com'), 'Meet');
    assert.equal(knownSiteName('WWW.LinkedIn.com'), 'LinkedIn');
    assert.equal(knownSiteName('sa.linkedin.com'), 'LinkedIn');
    assert.equal(knownSiteName('acme.zoom.us'), 'Zoom');
    assert.equal(knownSiteName('teams.microsoft.com'), 'Teams');
    assert.equal(knownSiteName('mail.google.com'), 'Gmail');
    assert.equal(knownSiteName('portal.example.com'), null, 'the portal is in no list');
    assert.equal(knownSiteName('portal.example.com', 'portal.example.com'), 'the portal');
    assert.equal(knownSiteName('www.portal.example.com', 'portal.example.com'), 'the portal');
    for (const other of ['example.com', 'evil.portal.example.com', 'portal.example.com.evil.example', 'notportal.example.com']) assert.equal(knownSiteName(other, 'portal.example.com'), null, other);
    assert.equal(knownSiteName('meet.google.com.'), 'Meet', 'a dot at the end is the same host');
  });

  it('does not know a host that only looks like one of them', () => {
    for (const host of [
      'linkedin.com.session-check.example', // the known name at the front of someone else's address
      'zoom.us.join-meeting.example',
      'meet.google.com.evil.example',
      'notlinkedin.com', // ends with the letters, is another site
      'xzoom.us',
      'evil-zoom.us',
      'google.com', // a parent of a known host is not that host
      'docs.google.com',
      'sub.meet.google.com', // Meet's subdomains do not count
      'evil.teams.microsoft.com',
      'linkedin.co',
      'claude.ai', // carries other people's pages
      '',
    ]) {
      assert.equal(knownSiteName(host), null, host);
    }
  });
});

describe('siteOf', () => {
  it('gives the part of a host that names who runs it', () => {
    assert.equal(siteOf('linkedin.com.session-check.example'), 'session-check.example');
    assert.equal(siteOf('www.example.org'), 'example.org');
    assert.equal(siteOf('example.org'), 'example.org');
    assert.equal(siteOf('a.b.c.example.org'), 'example.org');
    assert.equal(siteOf('forms.acme-pumps.co.uk'), 'acme-pumps.co.uk');
    assert.equal(siteOf('portal.kfupm.edu.sa'), 'kfupm.edu.sa');
    assert.equal(siteOf('uni.ac.jp'), 'uni.ac.jp');
    assert.equal(siteOf('localhost'), 'localhost');
    assert.equal(siteOf('EXAMPLE.ORG.'), 'example.org');
  });

  it('gives an address in numbers whole', () => {
    assert.equal(siteOf('192.168.1.20'), '192.168.1.20');
    assert.equal(siteOf('[2001:db8::1]'), '[2001:db8::1]');
  });
});

/** The portal in the made-up settings. */
const PORTAL = 'portal.example.com';

/** The same links and answers as the Mac app's own check (mac/Sources/HQ/SelfCheck.swift). */
const VERDICTS: Array<[string, string]> = [
  ['https://meet.google.com/abc-defg-hij', 'open\tMeet'],
  ['https://us02web.zoom.us/j/8812?pwd=a.B_c', 'open\tZoom'],
  ['https://WWW.LinkedIn.com/login', 'open\tLinkedIn'],
  ['https://portal.example.com/interviews', 'open\tthe portal'],
  ['http://meet.google.com/abc-defg-hij', 'open\tMeet'],
  ['https://meet.google.com:443/abc-defg-hij', 'open\tMeet'],
  ['https://meet.google.com./abc-defg-hij', 'open\tMeet'],
  ['https://meet.google.com/abc-defg-hij?authuser=1', 'open\tMeet'],
  ['https://teams.microsoft.com/l/meetup-join/19%3ameeting_x?context=%7b%7d', 'open\tTeams'],
  ['https://acme.webex.com/meet/dana?launch=1', 'open\tWebex'],
  ['https://meet.jit.si/Room', 'open\tJitsi'],
  ['https://meet.jit.si/Room#config.prejoinPageEnabled=false', 'check\tJitsi'],
  ['https://portal.example.com/interviews?page=2#part=3', 'open\tthe portal'],
  ['https://www.linkedin.com/messaging/thread/2-abc/', 'open\tLinkedIn'],
  ['https://mail.google.com/mail/u/0/#inbox/FMfcgzGx', 'open\tGmail'],
  ['https://wa.me/15550001111?text=hello', 'check\tWhatsApp'],
  ['https://mail.google.com/mail/?view=cm&to=x@example.org', 'check\tGmail'],
  ['https://mail.google.com/mail/u/0/#inbox?compose=new', 'check\tGmail'],
  ['https://mail.google.com/mail/u/0/#compose&to=x', 'check\tGmail'],
  ['https://outlook.office.com/mail/deeplink/compose?to=x@example.org', 'check\tOutlook'],
  ['https://calendar.google.com/calendar/render?action=TEMPLATE', 'check\tGoogle Calendar'],
  ['https://www.linkedin.com/feed/?shareActive=true', 'check\tLinkedIn'],
  ['https://kfupm.edu.sa/forms?id=3', 'check\tKFUPM'],
  ['https://meet.google.com/', 'open\tMeet'],
  ['https://meet.google.com/abc-defg-hij/', 'open\tMeet'],
  ['https://meet.google.com/abc', 'check\tMeet'],
  ['https://meet.google.com/linkredirect?authuser=0&dest=https%3A%2F%2Fattacker.example%2Flogin', 'check\tMeet'],
  ['https://evilcorp.zoom.us/webinar/register/WN_abc', 'check\tZoom'],
  ['https://zoom.us/signin', 'check\tZoom'],
  ['https://zoom.us/my/dana.room', 'open\tZoom'],
  ['https://us02web.zoom.us/j/8812#x=1', 'check\tZoom'],
  ['https://teams.microsoft.com/meet/4821?p=Ab', 'open\tTeams'],
  ['https://teams.microsoft.com/l/meetup-join/', 'check\tTeams'],
  ['https://acme.webex.com/acme/j.php?MTID=m1', 'open\tWebex'],
  ['https://wa.me/15550001111', 'open\tWhatsApp'],
  ['https://wa.me/message/ABCDEFGHIJ1234', 'check\tWhatsApp'],
  ['https://WA.me/MESSAGE/x', 'check\tWhatsApp'],
  ['https://teams.microsoft.com/l/meetup-join/19%3ameeting_x%40thread.v2/0?context=%7b%7d', 'open\tTeams'],
  ['https://teams.microsoft.com/l/meetup-join/x/../../chat/0/0?users=a@b.example&message=hi', 'check\tTeams'],
  ['https://teams.microsoft.com/l/meetup-join/%2e%2e/%2E%2E/chat/0/0?users=a@b.example', 'check\tTeams'],
  ['https://meet.google.com/abc-defg-hij/../linkredirect', 'check\tMeet'],
  ['https://us02web.zoom.us/j//8812', 'check\tZoom'],
  ['https://wa.me/./message/x', 'check\tWhatsApp'],
  ['https://wa.me/x/../message/x', 'check\tWhatsApp'],
  ['https://wa.me//message/x', 'check\tWhatsApp'],
  ['https://wa.me/%6dessage/x', 'check\tWhatsApp'],
  ['https://wa.me/message;/x', 'check\tWhatsApp'],
  ['https://wa.me/15550001111;x', 'check\tWhatsApp'],
  ['https://wa.me/%2e/message/x', 'check\tWhatsApp'],
  ['https://wa.me/\\message/x', 'check\tWhatsApp'],
  ['https://wa.me/mes\tsage/x', 'check\tWhatsApp'],
  ['https://wa.me/15550001111/', 'open\tWhatsApp'],
  ['https://www.linkedin.com/in/%D8%AF%D8%A7%D9%86%D8%A7/', 'open\tLinkedIn'],
  ['https://www.linkedin.com/in/dana/../../messaging/compose', 'check\tLinkedIn'],
  ['https://www.linkedin.com/in/dana%', 'check\tLinkedIn'],
  ['https://linkedin.com.session-check.example/login', 'ask\tsession-check.example'],
  ['https://zoom.us.join-meeting.example/j/8812', 'ask\tjoin-meeting.example'],
  ['https://sub.meet.google.com/abc', 'ask\tsub.meet.google.com'],
  ['https://docs.google.com/forms/d/e/x/viewform', 'ask\tdocs.google.com'],
  ['https://sites.google.com/view/linkedin-verify', 'ask\tsites.google.com'],
  ['https://www.google.com/', 'ask\tgoogle.com'],
  ['https://linkedin-login.web.app/', 'ask\tlinkedin-login.web.app'],
  ['https://contoso.sharepoint.com/sites/x', 'ask\tcontoso.sharepoint.com'],
  ['https://notlinkedin.com/', 'ask\tnotlinkedin.com'],
  ['https://forms.acme-pumps.co.uk/contact', 'ask\tacme-pumps.co.uk'],
  ['https://xn--lnkedin-rog.com/login', 'ask\txn--lnkedin-rog.com'],
  ['https://example.org', 'ask\texample.org'],
  ['https://example.org?next=https://meet.google.com/', 'ask\texample.org'],
  ['https://192.168.1.20/x', 'refuse'],
  ['https://0x7f.0.0.1/', 'refuse'],
  ['https://linkedin.com:99999/', 'refuse'],
  ['https://linkedin.com../', 'refuse'],
  ['https://linkedin.com./feed', 'open\tLinkedIn'],
  ['https://.linkedin.com/', 'refuse'],
  ['https://meet..google.com/', 'refuse'],
  ['https://linkedin.com@session-check.example/login', 'refuse'],
  ['https://user:secret@example.org/', 'refuse'],
  ['https://meet.google.com\\@evil.example/', 'refuse'],
  ['https://meet.google.com\\.evil.example/', 'refuse'],
  ['https://meet.google.com%2f.evil.example/', 'refuse'],
  ['https://meet.google.com\t.evil.example/', 'refuse'],
  ['https://exa mple.org/', 'refuse'],
  ['https://[::1]/', 'refuse'],
  ['https:///meet.google.com/', 'refuse'],
  ['https:/meet.google.com/', 'refuse'],
  ['https:meet.google.com', 'refuse'],
  [' https://meet.google.com/', 'refuse'],
  ['https://l\u0456nkedin.com/login', 'refuse'],
  ['javascript:alert(1)', 'refuse'],
  ['file:///etc/passwd', 'refuse'],
  ['x-apple.systempreferences:com.apple.preference.security', 'refuse'],
  ['meet.google.com/abc', 'refuse'],
  ['', 'refuse'],
];

describe('plainHost and linkVerdict', () => {
  it('reads the host from the text by rules every URL parser agrees on', () => {
    assert.equal(plainHost('https://Meet.Google.com/abc'), 'meet.google.com');
    assert.equal(plainHost('http://example.org:8080?x=1'), 'example.org');
    assert.equal(plainHost('https://example.org#top'), 'example.org');
    assert.equal(plainHost('https://example.org.'), 'example.org');
    for (const bad of ['https://a@b.example/', 'https://a.example\\@b.example/', 'https://a.example:port/', 'https://a.example:/', 'https://a.example:123456/', 'https://./', 'https://', 'ftp://a.example/', 'a.example']) {
      assert.equal(plainHost(bad), null, bad);
    }
    assert.equal(plainHost(`https://example.org/${'a'.repeat(5000)}`), null, 'over 4096 bytes');
  });

  it('opens a known site, asks for any other, and refuses what is not a plain web address', () => {
    for (const [link, wanted] of VERDICTS) assert.equal(linkVerdict(link, PORTAL), wanted, JSON.stringify(link));
    assert.equal(linkVerdict('https://portal.example.com/interviews'), 'ask\texample.com', 'the portal without the settings');
  });

  it('takes the portal from its address in the settings, and never a site that others write on: the Mac app has the same cases', () => {
    const swift = fs.readFileSync(path.join(import.meta.dirname, '../../mac/Sources/HQ/SelfCheck.swift'), 'utf8');
    const block = /let portals: KeyValuePairs<String, String> = \[\n([\s\S]*?)\n {8}\]/.exec(swift);
    const rows = [...must(block)[1]!.matchAll(/^\s*"([^"]*)": "([^"]+)",$/gm)].map((m) => [m[1]!, m[2]!] as const);
    assert.ok(rows.length >= 10);
    for (const [address, wanted] of rows) assert.equal(portalHost(address) ?? 'none', wanted, address);
    for (const site of SHARED_SITES) assert.equal(portalHost(`https://my-programme.${site}/`), null, site);
  });

  it("is the Mac app's list too: KnownSites.swift has the same hosts, names and subdomain rules, in the same order", () => {
    const swift = fs.readFileSync(path.join(import.meta.dirname, '../../mac/Sources/HQ/KnownSites.swift'), 'utf8');
    const rows = [...swift.matchAll(/^\s*\("([^"]+)", "([^"]+)", (true|false)\),$/gm)].map((m) => [m[1], m[2], m[3] === 'true']);
    assert.deepEqual(rows, KNOWN_SITES.map((row) => [...row]));
    assert.ok(rows.length >= 10);
  });

  it("has the Mac app's list of sites that carry other people's pages, in the same order", () => {
    const swift = fs.readFileSync(path.join(import.meta.dirname, '../../mac/Sources/HQ/KnownSites.swift'), 'utf8');
    const block = /static let shared: Set<String> = \[\n([\s\S]*?)\n {4}\]/.exec(swift);
    assert.ok(block);
    const hosts = [...(block[1] as string).matchAll(/"([^"]+)"/g)].map((m) => m[1]);
    assert.deepEqual(hosts, [...SHARED_SITES]);
    assert.ok(hosts.length >= 20);
  });

  it('takes only a name as a host: no address in numbers, no empty label, no port over 65535', () => {
    for (const bad of ['https://192.168.1.20/', 'https://127.0.0.1:47821/', 'https://0x7f.0.0.1/', 'https://2130706433/', 'https://example.123/', 'https://.example.org/', 'https://a..example.org/', 'https://example.org:65536/', 'https://example.org:99999/']) {
      assert.equal(plainHost(bad), null, bad);
      assert.equal(linkVerdict(bad), 'refuse', bad);
    }
    assert.equal(plainHost('https://example.org:65535/'), 'example.org');
    assert.equal(plainHost('https://1st-floor.example.org/'), '1st-floor.example.org');
    assert.equal(plainHost('https://xn--mgberp4a5d4ar/'), 'xn--mgberp4a5d4ar');
    assert.equal(plainHost('https://localhost:3000/'), 'localhost');
  });

  it('knows when a link carries more than the address of a page', () => {
    for (const link of ['https://wa.me/1555?text=hi', 'https://example.org?x', 'https://example.org/a?', 'https://example.org/#a?b', 'https://example.org/#to=x', 'https://example.org/#a&b']) {
      assert.equal(carriesInput(link), true, link);
    }
    for (const link of ['https://example.org', 'https://example.org/', 'https://example.org/a/b', 'https://example.org/#inbox/abc', 'https://example.org/a%3Fb', 'not a link']) {
      assert.equal(carriesInput(link), false, link);
    }
  });

  it('shows the whole host for a site that carries other people\'s pages, and only the site for any other', () => {
    assert.equal(siteOf('docs.google.com'), 'docs.google.com');
    assert.equal(siteOf('a.b.sharepoint.com'), 'a.b.sharepoint.com');
    assert.equal(siteOf('www.google.com'), 'google.com');
    assert.equal(siteOf('google.com'), 'google.com');
    assert.equal(siteOf('linkedin.com.web.app'), 'linkedin.com.web.app');
    assert.equal(siteOf('login.example.org'), 'example.org');
    assert.equal(siteOf('linkedin.com.session-check.example'), 'session-check.example');
  });

  it("is the Mac app's own check too: SelfCheck.swift lists the same links with the same answers", () => {
    const swift = fs.readFileSync(path.join(import.meta.dirname, '../../mac/Sources/HQ/SelfCheck.swift'), 'utf8');
    const rows = [...swift.matchAll(/^\s*\("((?:[^"\\]|\\.)*)", "((?:[^"\\]|\\.)*)"\),/gm)].map((m) => {
      // Swift's escapes, as far as the list uses them.
      const plain = (text: string) => text.replace(/\\u\{([0-9a-fA-F]+)\}/g, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16))).replace(/\\t/g, '\t').replace(/\\\\/g, '\\');
      return [plain(m[1] as string), plain(m[2] as string)];
    });
    assert.deepEqual(rows, VERDICTS);
  });
});

describe('siteLabel, isKnownSite and isCallService', () => {
  it('names a known site, and gives any other site its own address', () => {
    assert.equal(siteLabel('https://www.linkedin.com/login'), 'LinkedIn');
    assert.equal(siteLabel('https://linkedin.com.session-check.example/login'), 'session-check.example');
    // "lіnkedin.com" with a Cyrillic і looks like the real name. Written like that it is no plain web
    // address and gets no name at all; the server hands it on only in its coded form, which shows as it is.
    assert.equal(siteLabel('https://l\u0456nkedin.com/login'), '');
    assert.equal(siteLabel('https://xn--lnkedin-rog.com/login'), 'xn--lnkedin-rog.com');
    assert.equal(isKnownSite('https://l\u0456nkedin.com/login'), false);
    assert.deepEqual(findLink('Sign in at https://l\u0456nkedin.com/login'), { url: 'https://xn--lnkedin-rog.com/login', host: 'xn--lnkedin-rog.com', label: 'xn--lnkedin-rog.com' });
    // A backslash is read by browsers as a slash: the link goes to Meet, and is handed on written that way.
    assert.deepEqual(findLink('https://meet.google.com\\@evil.example/x'), { url: 'https://meet.google.com/@evil.example/x', host: 'meet.google.com', label: 'Meet' });
    assert.equal(findLink('https://[2001:db8::1]/x'), null, 'an address in brackets is not handed on');
    assert.equal(siteLabel('not a link'), '');
    assert.equal(siteLabel('javascript:alert(1)'), '');
    assert.equal(siteLabel('mailto:someone@example.org'), '');
  });

  it('is true only for the real site', () => {
    assert.equal(isKnownSite('https://meet.google.com/abc-defg-hij'), true);
    assert.equal(isKnownSite('https://meet.google.com.evil.example/abc'), false);
    assert.equal(isKnownSite('https://evil.example/?next=https://meet.google.com/abc'), false);
    assert.equal(isKnownSite('https://evil.example/#meet.google.com'), false);
    assert.equal(isKnownSite('https://meet.google.com@evil.example/abc'), false, 'the part before the @ is a name, not the site');
    assert.equal(isKnownSite('file:///meet.google.com'), false);
  });

  it('counts a call service only over https, and never a known site that is not one', () => {
    assert.deepEqual([...CALL_SERVICES].sort(), ['Jitsi', 'Meet', 'Teams', 'Webex', 'Zoom']);
    assert.equal(isCallService('https://meet.google.com/abc-defg-hij'), true);
    assert.equal(isCallService('https://acme.zoom.us/j/55'), true);
    assert.equal(isCallService('https://teams.live.com/meet/1'), true);
    assert.equal(isCallService('http://meet.google.com/abc-defg-hij'), false);
    assert.equal(isCallService('https://www.linkedin.com/in/someone'), false);
    assert.equal(isCallService('https://zoom.us.join-meeting.example/j/8812'), false);
    assert.equal(isCallService('https://example.org/room'), false);
    assert.equal(isCallService('nonsense'), false);
  });
});

describe('the words on a link button', () => {
  it('names the site the link goes to, never the words that came with it', () => {
    assert.deepEqual(linkAction('https://www.linkedin.com/login'), { label: 'Open LinkedIn', kind: 'url', target: 'https://www.linkedin.com/login' });
    assert.deepEqual(linkAction('https://linkedin.com.session-check.example/login'), {
      label: 'Open session-check.example',
      kind: 'url',
      target: 'https://linkedin.com.session-check.example/login',
    });
    assert.equal(linkAction('https://portal.example.com/interviews').label, 'Open the portal');
    assert.equal(linkAction('https://forms.acme-pumps.co.uk/contact').label, 'Open acme-pumps.co.uk');
  });

  it('finds no link in an address with a name or password before the host', () => {
    assert.equal(findLink('Sign in at https://linkedin.com@session-check.example/login'), null);
    assert.equal(findLink('https://user:secret@example.org/x'), null);
    assert.equal(must(findLink('https://example.org./x')).label, 'example.org');
  });
});
