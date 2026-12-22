#!/usr/bin/env node
// Relay's command line. `./relay help` lists the commands.
import { openStops } from './stops.ts';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import nodemailer from 'nodemailer';
import * as act from './actions.ts';
import * as cal from './calendar/book.ts';
import { rules as callRules } from './calendar/slots.ts';
import { claudeBinary, findClaude, rememberClaude, signInHelp, signInState, signInText } from './claude.ts';
import { FILES, HOME_DIR, TOOL_ROOT, config, ensureHome, riyadhStamp, stage02 } from './config.ts';
import { readMode, sendBlock, writeMode } from './control.ts';
import { doNotContact } from './donotcontact.ts';
import { RelayError, describe } from './errors.ts';
import { pendingForWake } from './events.ts';
import { findFolders, refreshSentIndex, sentInLast24h, withImap } from './gmail/imap.ts';
import { backfill, watchForever } from './gmail/watch.ts';
import { closeReader, finishSignIn, held, openSignInWindow, profileExists, profileProcesses } from './browser.ts';
import { trial } from './outlook/trial.ts';
import { inboxUrl, outlookForever, pollOnce, readOutlookHealth } from './outlook/watch.ts';
import { parseRanges, sendQueue } from './queue.ts';
import { getSecret, hasSecret, promptAndStore } from './secrets.ts';
import { LABEL, cutLog, goneNode, launchctl, plistFile, plistText, uninstallWatcher } from './launchd.ts';
import { endWhenSettingsChange } from './restart.ts';
import { refuseInTest } from './testrun.ts';
import { promptFile, runWake, scheduleWake } from './wake.ts';


const HELP = `Relay: watches your channels and wakes Claude only when a real reply arrives.

Setup
  relay setup gmail        store the Gmail app password in the Keychain (you type it) and test it
  relay claude             how to sign Claude in for Relay, and whether it is signed in
  relay check              test every part: settings, files, Gmail in and out, Claude
  relay browser open       open a plain Chrome window to sign in to KFUPM Outlook (you sign in yourself)
  relay browser done       close that window once your inbox shows; Relay then reads the inbox
  relay calendar free      free call times for the coming days (Riyadh time), checked against every calendar
  relay calendar bookings  the upcoming interview calls on the calendar
  relay install            run the watcher in the background from now on (starts at login)
  relay uninstall          stop the background watcher

Daily use
  relay status             one screen: mode, watcher, replies waiting, emails sent today
  relay events [--all]     replies waiting (or every event)
  relay thread <event>     read the thread of an event
  relay reply <event> --file <text file>     answer an event (draft only in watch mode)
  relay done <event> <note>                  close an event
  relay notes              notes left for you
  relay notes close <id>   you have read the mail of an open note: Relay may write and book again
  relay blocked            who is marked "do not contact" (nobody on this list gets any message)
  relay lookup <words>     search the outreach files
  relay queue plan --rows 51-100,1-50              what a queue run would send
  relay queue send --rows 1-50 --max 30            send queue rows by script
  relay send --to <address> --subject <text> --file <text file>   one new email

Control
  relay mode [watch|live]  watch = send nothing, keep drafts (default). live = really send
  relay backfill --days 3  classify recent inbox mail (history only, wakes nothing); --ignored also lists what was left alone
  relay wake               start one Claude run now for the replies waiting
  relay watch              run the watcher in this window (what \`install\` runs in the background)
  relay outlook poll       look at the KFUPM inbox once now (what the watcher does every minute)
  relay outlook test [--event <id>]   fill in an answer in KFUPM Outlook, check it, throw it away: nothing is sent
  relay outlook test --send           two real test emails between your own two addresses, Gmail to KFUPM and back
  relay calendar check "2027-03-16 10:00"                   is that Riyadh time free, and if not, why
  relay calendar busy [--days 14]                           what blocks time, by calendar (no titles)
  relay calendar book --name "<name>" --start "..." [--guest a@b.com]   book a call (watch mode: says what it would do)
  relay calendar move|cancel|witness --name "<name>" [--to "..."]       change a booked call
  relay calendar pool [add <meet links>]                    the Meet links kept ready for bookings
  relay browser status     is the sign-in window open, is the reader running
`;

function flags(args: string[]): { rest: string[]; opt: Record<string, string> } {
  const rest: string[] = [];
  const opt: Record<string, string> = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i] as string;
    if (a.startsWith('--')) {
      const next = args[i + 1];
      if (next !== undefined && !next.startsWith('--')) {
        opt[a.slice(2)] = next;
        i++;
      } else opt[a.slice(2)] = 'true';
    } else rest.push(a);
  }
  return { rest, opt };
}

const stamp = () => riyadhStamp(new Date(), true);
const log = (l: string) => console.log(`${stamp()} ${l}`);
const print = (value: unknown) => console.log(typeof value === 'string' ? value : JSON.stringify(value, null, 2));

function need(value: string | undefined, what: string): string {
  if (!value || value === 'true') throw new RelayError('usage', `Missing ${what}. See: relay help`);
  return value;
}

function textFrom(opt: Record<string, string>): string {
  if (opt.text && opt.text !== 'true') return opt.text;
  const file = need(opt.file, '--file <text file>');
  return fs.readFileSync(file, 'utf8');
}

// --- setup and checks -----------------------------------------------------------------------------------------

async function setup(which: string | undefined): Promise<void> {
  if (which === 'gmail') {
    console.log(`Gmail app password for ${config().gmail.user}

1. Open https://myaccount.google.com/apppasswords (signed in as ${config().gmail.user}).
2. Type the name Relay and press Create. Google shows 16 letters.
3. Copy them and paste them below. You are asked twice.

If that page says app passwords are not available, turn on 2-Step Verification first:
https://myaccount.google.com/signinoptions/twosv`);
    if (!promptAndStore('gmail-app-password')) throw new RelayError('setup_failed', 'The Keychain did not save the password (the two entries may differ). Run the command again.');
    console.log('\nSaved in the Keychain. Testing the login...');
    const folders = await withImap((c) => findFolders(c));
    console.log(`Gmail login works. Sent folder: "${folders.sent}". All mail: "${folders.all}".\nNext: step 3 on the Relay page.`);
    return;
  }
  throw new RelayError('usage', 'Use: relay setup gmail   (for Claude, see: relay claude)');
}

async function check(): Promise<boolean> {
  let allOk = true;
  const row = (ok: boolean | null, what: string, detail = '') => {
    if (ok === false) allOk = false;
    console.log(`${ok === null ? '  --  ' : ok ? '  ok  ' : ' FAIL '} ${what}${detail ? `: ${detail}` : ''}`);
  };
  const cfg = config();
  row(true, 'settings', `${cfg.gmail.user}, Cc ${cfg.alwaysCc}, limit ${cfg.limits.emailsPer24h} emails a day`);
  try {
    const n = fs.readdirSync(stage02('queue')).length;
    row(n > 0, 'outreach files', stage02());
  } catch (e) {
    row(false, 'outreach files', `cannot read ${stage02()} (${(e as NodeJS.ErrnoException).code ?? 'error'}). If macOS asked whether Terminal may read that folder, allow it.`);
  }
  row(true, 'mode', readMode() === 'watch' ? 'watch (nothing is sent)' : 'LIVE (emails are really sent)');
  const block = sendBlock('email');
  row(block === null ? true : null, 'dashboard switches', block === null ? 'running, Email on' : `sending is held: ${block}`);
  try {
    const blocked = doNotContact();
    const addresses = blocked.people.reduce((n, p) => n + p.addresses.length, 0);
    const detail = `${blocked.people.length} ${blocked.people.length === 1 ? 'person' : 'people'} marked, ${addresses} ${addresses === 1 ? 'address' : 'addresses'} blocked${blocked.organisations.length ? `, ${blocked.organisations.length} whole organisation(s)` : ''} (./relay blocked)`;
    if (blocked.unusable.length === 0) row(true, 'do not contact', detail);
    else row(false, 'do not contact', `${detail}. ${blocked.unusable.length} mark(s) name nobody and block nobody yet: ${blocked.unusable.slice(0, 3).join('; ')}`);
  } catch (e) {
    row(false, 'do not contact', `${describe(e).message} Every send is refused until this is fixed.`);
  }

  if (!hasSecret('gmail-app-password')) row(false, 'Gmail app password', 'missing. Run: ./relay setup gmail');
  else {
    try {
      const index = await withImap(async (c) => refreshSentIndex(c, await findFolders(c)));
      row(true, 'Gmail reading (IMAP)', `${Object.keys(index.threads).length} outreach threads known, ${sentInLast24h(index)} emails sent in the last 24 h`);
    } catch (e) {
      row(false, 'Gmail reading (IMAP)', describe(e).message);
    }
    try {
      refuseInTest('mail server');
      const t = nodemailer.createTransport({ host: 'smtp.gmail.com', port: 465, secure: true, auth: { user: cfg.gmail.user, pass: getSecret('gmail-app-password') } });
      await t.verify();
      t.close();
      row(true, 'Gmail sending (SMTP)', 'login accepted, nothing sent');
    } catch (e) {
      row(false, 'Gmail sending (SMTP)', String((e as Error).message).split('\n')[0]);
    }
  }

  // KFUPM is read in Relay's own Chrome window; it is optional until you have signed in there.
  const kfupm = act.kfupmState();
  if (profileProcesses().some((p) => !p.reader)) row(null, 'KFUPM Outlook', 'the sign-in window is open. When your inbox shows, run: ./relay browser done');
  else if (!profileExists()) row(null, 'KFUPM Outlook', 'not set up yet. Run: ./relay browser open   and sign in');
  else if (kfupm === 'reading') row(true, 'KFUPM Outlook', `reading the inbox (${readOutlookHealth()?.rows ?? 0} messages in view); answers are ${act.status().kfupmAnswers}`);
  else row(kfupm === 'needs sign-in' ? false : null, 'KFUPM Outlook', kfupm === 'needs sign-in' ? 'needs your sign-in. Run: ./relay browser open' : kfupm);

  // The calendar is read with the same Gmail app password. Only counts are shown.
  if (hasSecret('gmail-app-password')) {
    try {
      const b = await cal.findBookings();
      const slots = await cal.freeSlots({ count: 1 });
      const pool = cal.poolStatus();
      row(true, 'Google Calendar', `readable: ${b.count} interview calls ahead, ${slots.freeCount} free call times in ${callRules().horizonDays} days`);
      row(pool.free > 0 ? true : null, 'Meet links', pool.free > 0 ? `${pool.free} ready` : 'none ready yet: a live booking stops until links are added (./relay calendar pool add ...)');
    } catch (e) {
      row(false, 'Google Calendar', describe(e).message);
    }
  }

  const bin = claudeBinary();
  row(bin !== 'claude', 'Claude Code', bin === 'claude' ? 'not found' : bin);
  const signIn = signInState();
  row(signIn === 'signed in' ? true : null, 'Claude sign-in', signInText(signIn));
  row(fs.existsSync(promptFile()), 'wake instructions', fs.existsSync(promptFile()) ? promptFile() : `missing. Run: node "${path.resolve(TOOL_ROOT, '..', 'scripts', 'render.mjs')}"`);
  const loaded = launchctl(['print', `gui/${process.getuid?.()}/${LABEL}`]).status === 0;
  let gone: string | null = null;
  try {
    gone = goneNode(fs.readFileSync(plistFile(), 'utf8'));
  } catch {
    // not installed
  }
  if (gone) row(false, 'background watcher', `it starts Node from ${gone}, which is gone (Node was updated). Run: ./relay install`);
  else row(loaded ? true : null, 'background watcher', loaded ? act.status().watcher : 'not installed (./relay install)');
  return allOk;
}

// --- background watcher -----------------------------------------------------------------------------------------

/**
 * The path launchd starts Node from. Homebrew's own path carries the version number and disappears on an
 * upgrade, so the stable link to the same program is used when there is one.
 */
function stableNode(): string {
  const real = fs.realpathSync(process.execPath);
  for (const candidate of ['/opt/homebrew/bin/node', '/usr/local/bin/node']) {
    try {
      if (fs.realpathSync(candidate) === real) return candidate;
    } catch {
      // not there: try the next one
    }
  }
  return process.execPath;
}

function install(): void {
  ensureHome();
  const node = stableNode();
  const logFile = path.join(FILES.logs, 'watch.log');
  // Found with this Terminal's PATH and kept: the watcher's own PATH is short and may not hold it.
  const claude = findClaude(process.env.PATH ?? '', os.homedir());
  if (!claude) throw new RelayError('install_failed', 'Claude Code was not found, so the watcher could never answer anything. Install it (see README.md), check that "claude --version" works in this Terminal, then run ./relay install again.');
  rememberClaude(claude);
  const plist = plistText({ node, cli: path.join(TOOL_ROOT, 'src', 'cli.ts'), claude, cwd: HOME_DIR, log: logFile, home: os.homedir() });
  fs.mkdirSync(path.dirname(plistFile()), { recursive: true });
  fs.writeFileSync(plistFile(), plist);
  const domain = `gui/${process.getuid?.()}`;
  launchctl(['bootout', `${domain}/${LABEL}`]);
  // The old watcher takes a moment to stop (it closes its Gmail connection first), and launchd refuses to start
  // the new one until it is gone: wait for that, then try a few times.
  const loaded = () => launchctl(['print', `${domain}/${LABEL}`]).status === 0;
  const pause = (ms: number) => spawnSync('/bin/sleep', [String(ms / 1000)]);
  for (let i = 0; i < 40 && loaded(); i++) pause(500);
  let r = launchctl(['bootstrap', domain, plistFile()], { encoding: 'utf8' });
  for (let i = 0; i < 5 && r.status !== 0 && !loaded(); i++) {
    pause(2000);
    r = launchctl(['bootstrap', domain, plistFile()], { encoding: 'utf8' });
  }
  if (r.status !== 0 && !loaded()) throw new RelayError('install_failed', `launchctl could not start the watcher: ${String(r.stderr || r.stdout).trim().split('\n')[0]}. Run ./relay install again.`);
  console.log(`The watcher now runs in the background and starts at login.\nLog: ${logFile}\nIf macOS asks whether "node" may access the folder with your outreach files, click Allow (Relay reads them there).`);
}

function uninstall(): void {
  uninstallWatcher();
  console.log('The background watcher is stopped and removed, and Relay is back in watch mode. Relay\'s data in ~/.relay is kept.');
}

async function watch(): Promise<never> {
  ensureHome();
  cutLog(path.join(FILES.logs, 'watch.log'));
  log(`Relay watcher started (mode: ${readMode()}, process ${process.pid})`);
  endWhenSettingsChange({ log });
  let lastNoWake = '';
  const wakeLog = (l: string) => {
    if (l.startsWith('no wake:')) {
      if (l === lastNoWake) return; // the same reason again: said once
      lastNoWake = l;
    } else lastNoWake = '';
    log(l);
  };
  if (pendingForWake().length > 0) scheduleWake(wakeLog, 30);
  // Replies that could not be handled earlier (Claude not signed in yet, hourly limit) are tried again every 10 minutes.
  setInterval(() => {
    if (pendingForWake().length > 0) scheduleWake(wakeLog);
  }, 10 * 60_000);
  // The KFUPM mailbox is watched beside Gmail, in the same process. You are told once in 12 hours when it needs your sign-in.
  let lastSignInNote = 0;
  void outlookForever({
    log,
    note: (text) => {
      try {
        act.noteForFounder(text);
      } catch {
        // the note is a courtesy
      }
    },
    onWakeEvent: () => scheduleWake(wakeLog),
    onNeedsSignIn: () => {
      if (Date.now() - lastSignInNote < 12 * 3600_000) return;
      lastSignInNote = Date.now();
      try {
        act.noteForFounder(`KFUPM Outlook needs your sign-in. In Terminal: cd "${TOOL_ROOT}" && ./relay browser open   then sign in, then ./relay browser done`);
      } catch {
        // the note is a courtesy
      }
    },
  });
  return watchForever({ log, onWakeEvent: () => scheduleWake(wakeLog) });
}

async function browser(what: string | undefined): Promise<void> {
  if (what === 'open') {
    await openSignInWindow(inboxUrl());
    console.log(`A plain Chrome window on Relay's own profile is open at Outlook. Nothing can drive that window: Relay cannot see it.

1. Sign in there with your KFUPM account and approve it in Authenticator.
2. When Outlook asks "Stay signed in?", choose Yes.
3. When your inbox shows, run:   ./relay browser done   (or tell Claude "kfupm is signed in").

Until then Relay does not read the KFUPM mailbox.`);
    return;
  }
  if (what === 'done' || what === 'close') {
    const was = await finishSignIn();
    console.log(was ? 'The sign-in window is closed and its sign-in is saved. Looking at the inbox once...' : 'No sign-in window was open. Looking at the inbox once...');
    if (profileProcesses().some((p) => p.reader)) {
      console.log('The background watcher is already reading Outlook. See: ./relay status');
      return;
    }
    try {
      const r = await pollOnce({ log });
      console.log(r.baseline !== undefined ? `Outlook is readable: ${r.baseline} messages in view were bookmarked. New mail from now on is recorded.` : `Outlook is readable: ${r.rows} messages in view, ${r.events.length} new events.`);
    } catch (e) {
      const d = describe(e);
      if (d.code === 'outlook_sign_in') console.log('Outlook still asks for a sign-in. Run ./relay browser open and sign in again, choosing "Stay signed in".');
      else if (d.code === 'browser_busy') console.log('The background watcher has already started reading Outlook. See: ./relay status');
      else console.log(`Could not read Outlook: ${d.message}`);
    } finally {
      await closeReader();
    }
    return;
  }
  if (what === 'status' || what === undefined) {
    const procs = profileProcesses();
    const window = procs.some((p) => !p.reader);
    console.log(`Sign-in window: ${window ? 'open' : 'closed'}${held() && !window ? ' (marked open, clears itself)' : ''}. Reader: ${procs.some((p) => p.reader) ? 'running' : 'not running'}. Profile: ${profileExists() ? 'exists' : 'never opened'}. KFUPM: ${act.kfupmState()}.`);
    return;
  }
  throw new RelayError('usage', 'Use: relay browser open | done | status');
}

async function main(): Promise<number> {
  const [command, ...args] = process.argv.slice(2);
  const { rest, opt } = flags(args);
  switch (command) {
    case undefined:
    case 'help':
    case '--help':
    case '-h':
      print(HELP);
      return 0;
    case 'setup':
      await setup(rest[0]);
      return 0;
    case 'claude':
      print(signInHelp(signInState()));
      return 0;
    case 'check':
      return (await check()) ? 0 : 1;
    case 'status':
      print(act.status());
      return 0;
    case 'install':
      install();
      return 0;
    case 'uninstall':
      uninstall();
      return 0;
    case 'watch':
      return watch();
    case 'browser':
      await browser(rest[0]);
      return 0;
    case 'calendar': {
      const more = rest.slice(1);
      const ref = opt.uid ? { uid: opt.uid } : { name: opt.name ?? '' };
      switch (rest[0]) {
        case 'free':
          print(await cal.freeSlots({ ...(opt.days ? { days: Number(opt.days) } : {}), count: Number(opt.count ?? 6), ...(opt.from ? { from: new Date(cal.parseStart(opt.from)) } : {}) }));
          return 0;
        case 'check':
          print(await cal.check(more[0] ?? opt.start ?? ''));
          return 0;
        case 'busy': {
          const from = new Date();
          print(await cal.busy(from, new Date(from.getTime() + Number(opt.days ?? 14) * 86400_000)));
          return 0;
        }
        case 'bookings':
          print(await act.calendarBookings());
          return 0;
        case 'book':
          print(opt.event ? await act.calendarBook(opt.event, opt.start ?? '') : await cal.book({ name: opt.name ?? '', start: opt.start ?? '', ...(opt.guest ? { guestEmail: opt.guest } : {}) }));
          return 0;
        case 'move':
          print(await cal.move(ref, opt.to ?? ''));
          return 0;
        case 'cancel':
          print(await cal.cancel(ref));
          return 0;
        case 'witness':
          print(await cal.addWitness(ref));
          return 0;
        case 'pool':
          print(more[0] === 'add' ? await cal.poolAdd(more.slice(1)) : cal.poolStatus());
          return 0;
        default:
          throw new RelayError('usage', 'Use: relay calendar free | check | busy | bookings | book | move | cancel | witness | pool');
      }
    }
    case 'outlook': {
      if (rest[0] === 'test') {
        if (act.kfupmState() !== 'reading') throw new RelayError('outlook_not_sent', `The KFUPM mailbox cannot be used right now (${act.kfupmState()}). The background watcher has to be running: ./relay install`);
        print(await trial({ send: opt.send === 'true', ...(opt.event ? { event: opt.event } : {}), say: (line) => console.log(line) }));
        return 0;
      }
      if (rest[0] !== 'poll') throw new RelayError('usage', 'Use: relay outlook poll | test [--event <id>] | test --send');
      try {
        print(await pollOnce({ log }));
      } finally {
        await closeReader();
      }
      return 0;
    }
    case 'events': {
      const events = act.listEvents({ all: opt.all === 'true', limit: Number(opt.limit ?? 30) });
      if (events.length === 0) print(opt.all ? 'No events yet.' : 'No replies are waiting.');
      for (const e of events) print(`${e.id}  ${e.kind.padEnd(16)} ${e.state.padEnd(8)} ${e.received ?? ''}  ${e.from}  | ${e.subject}${e.note ? `  [${e.note}]` : ''}`);
      return 0;
    }
    case 'thread':
      print(await act.threadText(need(rest[0], 'the event id')));
      return 0;
    case 'reply':
      print(await act.replyToEvent(need(rest[0], 'the event id'), textFrom(opt), { force: opt.force === 'true' }));
      return 0;
    case 'send':
      print(await act.sendNew({ to: need(opt.to, '--to'), subject: need(opt.subject, '--subject'), text: textFrom(opt), ...(opt.again === 'true' ? { again: true } : {}) }));
      return 0;
    case 'done':
      print(act.eventDone(need(rest[0], 'the event id'), need(rest.slice(1).join(' '), 'a short note')));
      return 0;
    case 'notes': {
      if (rest[0] === 'close') {
        const { addresses } = act.closeNote(need(rest[1], 'the event id or the address'));
        print(`Closed. Relay may answer and book for ${addresses.join(', ')} again. The mail of that note stays yours to answer.`);
        return 0;
      }
      const notes = act.readNotes(Number(opt.limit ?? 20));
      if (notes.length === 0) print('No notes.');
      for (const n of notes) print(`${riyadhStamp(new Date(n.at))}  ${n.solved ? 'SOLVED, nothing to do: ' : ''}${n.text}${n.event ? `  (${n.event})` : ''}`);
      // An open one stays in sight however old it is.
      for (const s of openStops()) print(`OPEN, Relay only drafts to ${s.addresses.join(', ')} and books nothing. Close it with: ./relay notes close ${s.event}`);
      return 0;
    }
    case 'blocked': {
      const b = act.blockedList();
      if (b.people.length === 0 && b.organisations.length === 0) print('Nobody is marked "do not contact".');
      for (const o of b.organisations) print(`Whole organisation: ${o.name || o.domains.join(', ')}\n  every address at: ${o.domains.join(', ') || 'no work domain known: only the listed addresses'}\n  marked in: ${o.where}`);
      for (const p of b.people) {
        const byName = p.name && !p.nameUsed ? '\n  blocked at these addresses only: the name is on rows of several organisations, so it may be more than one person' : '';
        print(`${p.name || '(no name)'}\n  addresses: ${p.addresses.join(', ') || 'none found: blocked by name only'}\n  marked in: ${p.where.join('; ')}${byName}`);
      }
      for (const u of b.unusable) print(`NOT BLOCKING ANYONE: the mark at ${u}${u.includes('(') ? '' : ' has no email address and no full name with it'}.`);
      if (b.notices.length > 0) print(`\nPassed over or used only in part:\n${b.notices.map((n) => `  ${n}.`).join('\n')}`);
      print('\nTo block someone: write DO NOT CONTACT in any cell of their row, in any table of the outreach folder. To lift it, take the words out.');
      return 0;
    }
    case 'lookup':
      for (const l of act.prospectLookup(rest.join(' '))) print(l);
      return 0;
    case 'mode': {
      if (!rest[0]) {
        print(readMode());
        return 0;
      }
      if (rest[0] !== 'watch' && rest[0] !== 'live') throw new RelayError('usage', 'The mode is watch or live.');
      writeMode(rest[0]);
      print(rest[0] === 'live' ? 'Relay is LIVE: replies and queue emails are really sent.' : 'Relay is in watch mode: nothing is sent, drafts are kept in ~/.relay/outbox.');
      return 0;
    }
    case 'queue': {
      const rows = need(opt.rows, '--rows, for example --rows 51-100,1-50');
      if (rest[0] === 'plan') {
        await withImap((c) => refreshSentIndex(c));
        print(act.queuePlan(rows));
        return 0;
      }
      if (rest[0] === 'send') {
        const max = Number(need(opt.max, '--max <number of emails>'));
        if (!Number.isInteger(max) || max < 1 || max > 60) throw new RelayError('usage', '--max is 1 to 60.');
        const r = await sendQueue({ ranges: parseRanges(rows), max, log }).catch((e: unknown) => {
          // A queue run often has nobody watching it: marks that cannot be read are told to the founder, not only logged.
          if (describe(e).code === 'cannot_read') act.tellMarksUnreadable(describe(e).message);
          throw e;
        });
        print(r);
        return r.ok ? 0 : 1;
      }
      throw new RelayError('usage', 'Use: relay queue plan --rows ...   or   relay queue send --rows ... --max N');
    }
    case 'backfill': {
      const days = Number(opt.days ?? 3);
      if (!(days >= 1 && days <= 60)) throw new RelayError('usage', '--days is 1 to 60.');
      const r = await backfill(days);
      print(`Read ${r.read} inbox emails of the last ${days} days: ${Object.entries(r.counts).map(([k, v]) => `${v} ${k}`).join(', ') || 'none'}.`);
      for (const e of r.events) print(`  ${e.kind.padEnd(16)} ${e.receivedAt ? riyadhStamp(new Date(e.receivedAt)) : ''}  ${e.name || e.from} <${e.from}>  | ${e.subject.slice(0, 70)}  (${e.reason})`);
      // --ignored also lists the mail Relay left alone, to check by eye that no real reply was missed.
      if (opt.ignored) for (const m of r.ignored) print(`  ${'ignore'.padEnd(16)} ${m.at ? riyadhStamp(new Date(m.at)) : ''}  ${m.name || m.from} <${m.from}>  | ${m.subject.slice(0, 70)}  (${m.reason})`);
      return 0;
    }
    case 'wake': {
      const r = await runWake(log);
      print(r);
      return r.ran && !r.ok ? 1 : 0;
    }
    case 'version':
      print(execFileSync(process.execPath, ['-p', `require(${JSON.stringify(path.join(TOOL_ROOT, 'package.json'))}).version`], { encoding: 'utf8' }).trim());
      return 0;
    default:
      throw new RelayError('usage', `Unknown command "${command}". See: relay help`);
  }
}

main().then(
  (code) => {
    // The watcher never returns; every other command ends here.
    process.exitCode = code;
  },
  (e) => {
    const d = describe(e);
    console.error(`${d.code}: ${d.message}`);
    process.exitCode = d.code === 'usage' ? 2 : 1;
  },
);
