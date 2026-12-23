// The one place that knows what a valid setting is. HQ's setup screens, scripts/render.mjs and
// /setup-kit all use these checks, so that a setting means the same everywhere.
// No dependencies. Nothing happens on import.
//
// Every setting ends up inside the autopilot's instructions, so the checks are also a safety wall:
// no line breaks, no hidden characters, no template or comment marks, and exact forms where there is one.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const KIT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/* ------------------------------------------------------------------ */
/* Rules the screens show and the checks enforce (plain data only)     */
/* ------------------------------------------------------------------ */

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];

function deepFreeze(value) {
  if (value && typeof value === 'object') {
    for (const inner of Object.values(value)) deepFreeze(inner);
    Object.freeze(value);
  }
  return value;
}

const CAPS = { emailsPer24h: 200, emailsPerRun: 50, linkedinNewPerDay: 20, linkedinNewPerRun: 10, bookingsPer24h: 20 };
/** The most that is still usual: above it the founder is warned. */
const NORMAL = { emailsPer24h: 100, emailsPerRun: 15, linkedinNewPerDay: 15, linkedinNewPerRun: 5, bookingsPer24h: 6 };
/**
 * Half of that, and what the kit ships with (the same as in kit.config.example.json): a sender who
 * starts fast gets blocked, and the founder can raise the limits later.
 */
const CAREFUL = Object.fromEntries(Object.entries(NORMAL).map(([key, value]) => [key, Math.floor(value / 2)]));

export const RULES = deepFreeze({
  /** The most characters per setting. "*" stands for the place in a list. */
  maxLength: {
    'founder.fullName': 80,
    'founder.firstName': 80,
    'founder.signature': 200,
    'founder.background': 200,
    'founder.studentLine': 200,
    'email.gmail': 200,
    'email.university': 200,
    'email.subjectMarker': 80,
    'venture.name': 80,
    'venture.oneLiner': 400,
    'venture.researchTopic': 400,
    'venture.shortTopic': 80,
    'venture.doNotPitchBeforeCall': 400,
    'venture.whoCounts': 400,
    'venture.segments.*.label': 80,
    'venture.segments.*.examples': 200,
    'venture.declineAsk': 400,
    'venture.assumptions.*': 400,
    outreachFolder: 300,
    'neverRead.*': 300,
    'neverWriteTo.*': 200,
    'programme.name': 80,
    'programme.stageName': 80,
    'programme.portalUrl': 200,
    'programme.confirmationEmail': 200,
    'witness.name': 80,
    'witness.org': 80,
    'witness.email': 200,
    'models.autopilot': 60,
    'models.briefs': 60,
    'calendar.ignoreCalendars.*': 200,
    'calendar.freeBusyOnlyCalendars.*': 200,
  },
  /** Whole numbers: the lowest and the highest each may be. */
  numbers: {
    'programme.interviewsNeeded': { min: 1, max: 100 },
    'calls.minutes': { min: 10, max: 180 },
    'calls.gapMinutes': { min: 0, max: 240 },
    'calls.minLeadHours': { min: 0, max: 336 },
    'calls.windowDays': { min: 1, max: 60 },
    'limits.emailsPer24h': { min: 1, max: CAPS.emailsPer24h },
    'limits.emailsPerRun': { min: 1, max: CAPS.emailsPerRun },
    'limits.linkedinNewPerDay': { min: 0, max: CAPS.linkedinNewPerDay },
    'limits.linkedinNewPerRun': { min: 0, max: CAPS.linkedinNewPerRun },
    'limits.bookingsPer24h': { min: 1, max: CAPS.bookingsPer24h },
    'schedule.fullRunEveryHours': { min: 1, max: 24 },
  },
  /** How many entries a list may hold. */
  items: {
    'venture.segments': { min: 1, max: 6 },
    'venture.assumptions': { min: 1, max: 5 },
    'calls.days': { min: 1, max: 7 },
    neverRead: { min: 0, max: 10 },
    neverWriteTo: { min: 0, max: 100 },
    'calendar.ignoreCalendars': { min: 0, max: 50 },
    'calendar.freeBusyOnlyCalendars': { min: 0, max: 50 },
  },
  /** Nothing may pass these, whatever the settings file says. */
  caps: CAPS,
  limitPresets: [
    {
      id: 'careful',
      label: 'Careful',
      detail: `Half the normal amounts: up to ${CAREFUL.emailsPer24h} emails a day and ${CAREFUL.linkedinNewPerDay} new LinkedIn contacts a day.`,
      limits: CAREFUL,
    },
    {
      id: 'normal',
      label: 'Normal',
      detail: `Up to ${NORMAL.emailsPer24h} emails a day and ${NORMAL.linkedinNewPerDay} new LinkedIn contacts a day.`,
      limits: NORMAL,
    },
  ],
  timetablePresets: [
    { id: 'half-hour', label: 'Every 30 minutes, 08:00 to 21:59', cron: '*/30 8-21 * * *' },
    { id: 'hour', label: 'Every hour, 08:00 to 21:59', cron: '0 8-21 * * *' },
    { id: 'two-hours', label: 'Every 2 hours, 08:00 to 21:59', cron: '0 8-21/2 * * *' },
  ],
  minMinutesBetweenRuns: 15,
  days: DAYS,
  efforts: EFFORTS,
  portalSubmit: ['founder', 'autopilot'],
  transcripts: ['manual', 'wispr-flow'],
  /** What each setting is called on screens and in messages. */
  labels: {
    '': 'Settings file',
    'founder.fullName': 'Full name',
    'founder.firstName': 'First name',
    'founder.signature': 'Email signature',
    'founder.background': 'Who you are',
    'founder.studentLine': 'Student line',
    'email.gmail': 'Gmail address',
    'email.university': 'University email',
    'email.subjectMarker': 'Email subject words',
    'email.sendFromUniversity': 'Send from the university address',
    'venture.name': 'Project name',
    'venture.oneLiner': 'Project in one line',
    'venture.researchTopic': 'Research topic',
    'venture.shortTopic': 'Short topic',
    'venture.doNotPitchBeforeCall': 'What not to mention before a call',
    'venture.whoCounts': 'Who counts as a useful person',
    'venture.segments': 'Groups of people',
    'venture.segments.*.code': 'Group letter',
    'venture.segments.*.label': 'Group name',
    'venture.segments.*.examples': 'Group examples',
    'venture.declineAsk': 'What to ask someone who says no',
    'venture.assumptions': 'Assumptions',
    'venture.assumptions.*': 'Assumption',
    outreachFolder: 'Project files folder',
    neverRead: 'Folders never to be read',
    'neverRead.*': 'Folder never to be read',
    neverWriteTo: 'Never write to',
    'neverWriteTo.*': 'Address or domain never to write to',
    'programme.name': 'Programme name',
    'programme.stageName': 'Stage name',
    'programme.portalUrl': 'Portal address',
    'programme.interviewsNeeded': 'Interviews needed',
    'programme.dueDate': 'Due date',
    'programme.confirmationEmail': 'Confirmation email address',
    'programme.writtenAnswers': 'Interviews in writing',
    'witness.name': 'Witness name',
    'witness.org': 'Witness organisation',
    'witness.email': 'Witness email',
    'calls.days': 'Call days',
    'calls.start': 'Calls from',
    'calls.end': 'Calls until',
    'calls.minutes': 'Call length in minutes',
    'calls.gapMinutes': 'Minutes between calls',
    'calls.minLeadHours': 'Hours of notice',
    'calls.windowDays': 'Days ahead for booking',
    'channels.linkedin': 'LinkedIn',
    'channels.email': 'Email',
    'channels.whatsapp': 'WhatsApp',
    'channels.apollo': 'Apollo',
    'limits.emailsPer24h': 'Emails per day',
    'limits.emailsPerRun': 'Emails per run',
    'limits.linkedinNewPerDay': 'New LinkedIn contacts per day',
    'limits.linkedinNewPerRun': 'New LinkedIn contacts per run',
    'limits.bookingsPer24h': 'Calls booked per day',
    'schedule.cron': 'Timetable',
    'schedule.fullRunEveryHours': 'Hours between full runs',
    'models.autopilot': 'Autopilot model',
    'models.briefs': 'Call script model',
    'models.briefsEffort': 'Call script effort',
    'afterCall.portalSubmit': 'Who presses Submit',
    'afterCall.transcripts': 'Transcripts',
    hq: 'Uses HQ',
    'calendar.ignoreCalendars': 'Calendars to ignore',
    'calendar.ignoreCalendars.*': 'Calendar to ignore',
    'calendar.freeBusyOnlyCalendars': 'Calendars that only show busy times',
    'calendar.freeBusyOnlyCalendars.*': 'Calendar that only shows busy times',
  },
});

/** Every sentence the checks can say. Each is short, says what to do, and never repeats what was typed. */
export const MESSAGES = Object.freeze({
  notSettings: 'The settings file is not in the right form. Run setup again.',
  missing: 'Fill this in.',
  notText: 'Type this as text.',
  tooLong: (max) => `Shorten this to ${max} characters or fewer.`,
  oneLine: 'Keep this on one line: remove line breaks and tabs.',
  hidden: 'Remove the hidden characters: delete this and type it again.',
  braces: 'Remove the double curly brackets {{ }}. They cannot be used here.',
  comment: 'Remove <!-- and -->. They cannot be used here.',
  startMark: 'Start with a letter or a number, not with a symbol or a list number.',
  example: 'This is still the made-up example. Type your own.',
  yesNo: 'Choose yes or no.',
  wholeNumber: (min, max) => `Type a whole number from ${min} to ${max}.`,
  list: 'This must be a list.',
  manyItems: (max) => `Keep this list to ${max} or fewer.`,
  email: 'Type a full email address, like name@example.com.',
  neverWriteToEntry: 'Type an email address, like name@example.com, or @ and a domain, like @example.com.',
  witnessSelf: 'The witness cannot be you. Type the other person’s email, or empty both witness fields.',
  dueFar: 'This date is more than six months away, and outreach goes on until then. Check the year.',
  callsOdd: 'Calls before 07:00 or after 22:00 are unusual. Check the hours.',
  timetableNight: 'This timetable also runs between midnight and 06:00. Messages sent at night look automated.',
  folderStandard: 'Choose a folder of its own, not a main one such as Documents or Desktop, for example ~/FounderProject.',
  folderHoldsKit: 'This folder holds the kit itself. Choose a folder of its own for your project files.',
  folderHoldsClosed: 'This folder holds a folder that is never to be read. Choose another one.',
  folderSynced: (service) =>
    `${service} gets a copy of this folder, with people’s details in it. Use HQ on one Mac only: two would undo each other’s settings.`,
  folderNotEmpty: 'This folder already holds other files, and the kit works inside it. A new, empty folder is safer.',
  sameEmails: 'Your Gmail and university addresses must be two different addresses.',
  notGmail: 'This is not a @gmail.com address. The kit reads your mail in Gmail, so check it.',
  notUniversity: 'This is not a KFUPM address. Check that it is your university email.',
  segmentCount: 'Add 1 to 6 groups of people.',
  segmentShape: 'Give this group a name and examples.',
  segmentCode: 'Letter the groups A, B, C and so on, in order.',
  assumptionCount: 'Write 1 to 5 assumptions you want your interviews to test.',
  date: 'Type the date as year-month-day, for example 2027-03-31.',
  pastDate: 'This date has passed. Type the date your interviews are due.',
  url: 'Type the full web address, starting with https://.',
  days: 'Choose at least one call day, each day once.',
  time: 'Type the time as hours and minutes, for example 09:00.',
  endBeforeStart: 'The end of the call hours must be later than the start.',
  windowTooShort: 'Leave room for at least one call between the start and the end.',
  emailsPerRun: 'Emails per run cannot be more than emails per day.',
  linkedinPerRun: 'New LinkedIn contacts per run cannot be more than per day.',
  manyEmails: (normal) => `More than ${normal} emails a day can get your Gmail blocked. Lower it unless you are sure.`,
  manyLinkedin: (normal) => `More than ${normal} new LinkedIn contacts a day can get your account restricted.`,
  linkedinOn: 'LinkedIn does not allow automated use. Your account can be warned or restricted.',
  allOff: 'LinkedIn, email and WhatsApp are all off, so nothing will be sent.',
  timetableForm: 'Choose one of the timetables, for example every 30 minutes.',
  timetableOften: 'Choose a timetable that runs at most once every 15 minutes.',
  model: 'Type a model name, for example claude-sonnet-5-6 or opus.',
  effort: 'Choose low, medium, high, xhigh or max.',
  portalSubmit: 'Choose who presses Submit: you or the autopilot.',
  transcripts: 'Choose where transcripts come from: you add them, or Wispr Flow.',
  autoSubmit: 'Nobody reads the text before it is submitted, and you answer for every word of it.',
  witnessName: 'Add the name of your witness too, or clear the witness email.',
  witnessEmail: 'Add the email of your witness too, or clear the witness name.',
  witnessOrg: 'Say which organisation the witness is from.',
  folderMissing: 'Choose a folder for your project files, for example ~/FounderProject.',
  folderFull: 'Write the folder in full, starting with ~/ or /Users/.',
  folderChars: 'Use a folder without quote marks, $, backticks or backslashes in its name.',
  folderOutside: 'Choose a folder inside your home folder.',
  folderIsHome: 'Choose a folder inside your home folder, not the home folder itself.',
  folderLibrary: 'Choose a folder outside Library, for example ~/FounderProject.',
  folderHidden: 'Choose a folder you can see in Finder, not a hidden one.',
  folderLink: 'This folder is a shortcut to another place. Choose a real folder.',
  folderFile: 'A file already has this name. Choose another folder name.',
  folderKit: "Choose a folder outside the kit's own folder, so updates never touch your files.",
  folderNever: 'This folder is inside one marked never to be read. Choose another.',
});

/** The name of a setting for people: "venture.segments.1.label" is "Group name 2". */
export function fieldLabel(key) {
  const place = /\.(\d+)(?=\.|$)/.exec(key);
  const pattern = key.replace(/\.\d+(?=\.|$)/g, '.*');
  const label = RULES.labels[pattern] ?? key;
  return place ? `${label} ${Number(place[1]) + 1}` : label;
}

/* ------------------------------------------------------------------ */
/* The settings file                                                   */
/* ------------------------------------------------------------------ */

/** KIT_CONFIG, else ~/.founders-kit/config.json. */
export function configPath(env = process.env) {
  if (env.KIT_CONFIG) return path.resolve(env.KIT_CONFIG);
  return path.join(env.HOME || os.homedir(), '.founders-kit', 'config.json');
}

export function loadExample(kitRoot = KIT_ROOT) {
  return JSON.parse(fs.readFileSync(path.join(kitRoot, 'kit.config.example.json'), 'utf8'));
}

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/** Settings that describe the person or their programme: an update never fills them with the made-up ones. */
const isPersonal = (key) =>
  /^(founder|venture|outreachFolder|neverRead)(\.|$)/.test(key) || /^email\.(gmail|university)$/.test(key) || /^programme\.(name|portalUrl|interviewsNeeded|dueDate|confirmationEmail)$/.test(key);

/** A missing setting that is not personal takes the example's value, so an older file keeps working. */
export function completeConfig(config, example) {
  const filled = [];
  if (!isObject(config)) return { config, filled };
  const out = structuredClone(config);
  const fill = (target, source, prefix) => {
    for (const [name, value] of Object.entries(source)) {
      const key = prefix ? `${prefix}.${name}` : name;
      if (isPersonal(key)) continue;
      const present = Object.hasOwn(target, name) && target[name] !== undefined;
      if (isObject(value)) {
        if (!present) target[name] = {};
        if (isObject(target[name])) fill(target[name], value, key);
      } else if (!present) {
        target[name] = structuredClone(value);
        filled.push(key);
      }
    }
  };
  fill(out, example, '');
  // A space typed beside a folder or an address must not switch its protection off.
  for (const key of ['neverRead', 'neverWriteTo']) {
    if (Array.isArray(out[key])) out[key] = out[key].map((entry) => (typeof entry === 'string' ? entry.trim() : entry));
  }
  return { config: out, filled };
}

/* ------------------------------------------------------------------ */
/* Dates, folders and timetables                                       */
/* ------------------------------------------------------------------ */

/** Today in Riyadh as "YYYY-MM-DD". */
export function riyadhToday(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

function realDate(text) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!m) return false;
  const date = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return date.toISOString().slice(0, 10) === text;
}

function monthsAfter(day, months) {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + months);
  return date.toISOString().slice(0, 10);
}

function hostOf(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

/** The full path of a folder as typed ("~" is `home`), or null when it is no full path. */
export function expandFolder(value, home) {
  if (typeof value !== 'string' || value === '') return null;
  const full = value === '~' || value.startsWith('~/') ? path.join(home, value.slice(1)) : value;
  return path.isAbsolute(full) ? path.resolve(full) : null;
}

/** True when `child` is `parent` or inside it. macOS does not tell capital letters apart in file names. */
function within(child, parent) {
  const a = child.toLowerCase();
  const b = parent.toLowerCase().replace(/\/+$/, '');
  return a === b || a.startsWith(`${b}/`);
}

function defaultLstat(file) {
  try {
    return fs.lstatSync(file);
  } catch {
    return null;
  }
}

function defaultReaddir(folder) {
  try {
    return fs.readdirSync(folder);
  } catch {
    return null;
  }
}

function defaultRealpath(file) {
  try {
    return fs.realpathSync(file);
  } catch {
    return null;
  }
}

/** Where a path really is: the real place of its deepest existing part, then the rest as written. */
function realPlace(full, realpath) {
  let head = full;
  const rest = [];
  for (;;) {
    const real = realpath(head);
    if (real !== null) return path.join(real, ...rest);
    const parent = path.dirname(head);
    if (parent === head) return full;
    rest.unshift(path.basename(head));
    head = parent;
  }
}

/** The folders of a Mac that hold everything else: the kit never works in one of these themselves. */
const MAIN_FOLDERS = ['Desktop', 'Documents', 'Downloads', 'Library', 'Pictures', 'Movies', 'Music', 'Public', 'Applications', 'Sites', 'Library/Mobile Documents/com~apple~CloudDocs'];

function folderProblem(full, { home, kitRoot, lstat, realpath, neverRead }) {
  const base = path.resolve(home);
  if (!within(full, base)) return MESSAGES.folderOutside;
  if (full.length === base.length) return MESSAGES.folderIsHome;
  const parts = full.slice(base.length + 1).split('/');
  const same = (a, b) => within(a, b) && within(b, a);
  // "Library" itself has its own sentence just below.
  if (MAIN_FOLDERS.some((name) => name !== 'Library' && same(full, path.join(base, name)))) return MESSAGES.folderStandard;
  if (parts[0].toLowerCase() === 'library') return MESSAGES.folderLibrary;
  if (parts.some((part) => part.startsWith('.'))) return MESSAGES.folderHidden;
  let walked = base;
  for (const [index, part] of parts.entries()) {
    walked = path.join(walked, part);
    const found = lstat(walked);
    if (!found) break;
    const last = index === parts.length - 1;
    if (found.isSymbolicLink()) {
      if (last) return MESSAGES.folderLink;
    } else if (!found.isDirectory()) return MESSAGES.folderFile;
  }
  // A shortcut higher up must not lead out of the home folder, into Library or into the kit.
  const real = realPlace(full, realpath);
  const realHome = realPlace(base, realpath);
  if (!within(real, realHome) || within(real, path.join(realHome, 'Library'))) return MESSAGES.folderLink;
  if (kitRoot && (within(full, path.resolve(kitRoot)) || within(real, realPlace(path.resolve(kitRoot), realpath)))) return MESSAGES.folderKit;
  if (neverRead.some((folder) => within(full, folder) || within(real, realPlace(folder, realpath)))) return MESSAGES.folderNever;
  // The other way round: a folder around the kit, or around something closed, would take it in.
  const around = (inner) => within(inner, full) || within(realPlace(inner, realpath), real);
  if (kitRoot && around(path.resolve(kitRoot))) return MESSAGES.folderHoldsKit;
  if (neverRead.some(around)) return MESSAGES.folderHoldsClosed;
  return null;
}

/** How the folders of the other services are called. iCloud's own folder lies in Library and is refused. */
const SYNCED = [
  ['Dropbox', /^dropbox( \(.*\))?$/i],
  ['OneDrive', /^onedrive(-.*| - .*)?$/i],
  ['Google Drive', /^google ?drive(-.*| \(.*\))?$/i],
];

/** The service that copies this folder to other computers, as far as its place tells, or null. */
function syncedBy(full, { home, lstat, realpath }) {
  const cloud = path.join(home, 'Library', 'Mobile Documents', 'com~apple~CloudDocs');
  for (const [place, base] of [[full, home], [realPlace(full, realpath), realPlace(home, realpath)]]) {
    const parts = place.slice(base.length + 1).split('/');
    for (const [service, name] of SYNCED) if (parts.some((part) => name.test(part))) return service;
    // iCloud holds one of these two folders when it keeps Desktop and Documents.
    if (/^(desktop|documents)$/i.test(parts[0]) && ['Desktop', 'Documents'].some((name) => lstat(path.join(cloud, name)))) return 'iCloud Drive';
  }
  return null;
}

/** What may lie in a folder without being the person's own: nothing, or what the kit puts there. */
const HARMLESS = new Set(['.DS_Store', '.localized', 'dashboard-control.md', 'dashboard-ack.md', 'dashboard-feed.json']);

/** True when the chosen folder holds files that are not the kit's. A folder with .kit is set up already. */
function holdsOtherFiles(full, { kitRoot, readdir }) {
  const names = readdir(full);
  if (!names || names.includes('.kit')) return false;
  const ours = new Set((readdir(path.join(kitRoot, 'outreach', 'templates')) ?? []).map((name) => name.replace('.template.', '.')));
  return names.some((name) => !HARMLESS.has(name) && !ours.has(name));
}

/** "8-21/2", "*\/30", "0,30": the numbers one field of a timetable stands for, or null. */
function cronField(text, min, max) {
  const found = new Set();
  for (const item of text.split(',')) {
    const m = /^(?:(\*)|(\d{1,2})(?:-(\d{1,2}))?)(?:\/(\d{1,2}))?$/.exec(item);
    if (!m) return null;
    const from = m[1] ? min : Number(m[2]);
    const to = m[1] ? max : m[3] !== undefined ? Number(m[3]) : from;
    const step = m[4] === undefined ? 1 : Number(m[4]);
    if (m[4] !== undefined && !m[1] && m[3] === undefined) return null;
    if (from < min || to > max || from > to || step < 1) return null;
    for (let n = from; n <= to; n += step) found.add(n);
  }
  return [...found].sort((a, b) => a - b);
}

/** A timetable HQ and the Claude app understand: "minute hour * * weekdays". Null when it is not one. */
function readTimetable(text) {
  if (typeof text !== 'string') return null;
  const fields = text.split(' ');
  if (fields.length !== 5 || fields[2] !== '*' || fields[3] !== '*') return null;
  const minutes = cronField(fields[0], 0, 59);
  const hours = cronField(fields[1], 0, 23);
  const week = fields[4] === '*' ? null : cronField(fields[4], 0, 7);
  if (!minutes || !hours || (fields[4] !== '*' && !week)) return null;
  const weekdays = week ? [...new Set(week.map((d) => d % 7))].sort((a, b) => a - b) : null;
  const times = hours.flatMap((h) => minutes.map((m) => h * 60 + m));
  let gap = 24 * 60 - times[times.length - 1] + times[0];
  for (let i = 1; i < times.length; i += 1) gap = Math.min(gap, times[i] - times[i - 1]);
  return { fields, minutes, hours, weekdays: weekdays && weekdays.length < 7 ? weekdays : null, times, gap };
}

const clock = (minutes) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

/** The timetable in words, such as "every 30 minutes, 08:00 to 21:59". Null when it is not a timetable. */
export function describeTimetable(cron) {
  const read = readTimetable(cron);
  if (!read) return null;
  const { fields, minutes, hours, weekdays, times } = read;
  const [minuteText, hourText] = fields;
  let words = null;
  let window = null;
  const range = /^(\d{1,2})-(\d{1,2})(?:\/(\d{1,2}))?$/.exec(hourText);
  const stepped = /^\*\/(\d{1,2})$/.exec(hourText);
  if (hourText === '*' || stepped) window = 'all day';
  else if (range) window = `${clock(Number(range[1]) * 60)} to ${clock(Number(range[2]) * 60 + 59)}`;
  if (window) {
    const hourStep = range ? Number(range[3] ?? 1) : stepped ? Number(stepped[1]) : 1;
    const everyN = /^\*\/(\d{1,2})$/.exec(minuteText);
    const evenly = minutes.length > 1 && 60 % minutes.length === 0 && minutes.every((m, i) => m === minutes[0] + (i * 60) / minutes.length);
    if (hourStep === 1 && everyN && 60 % Number(everyN[1]) === 0) words = `every ${everyN[1]} minutes`;
    else if (hourStep === 1 && evenly) words = `every ${60 / minutes.length} minutes`;
    else if (minutes.length === 1 && (range || 24 % hourStep === 0)) words = hourStep === 1 ? 'every hour' : `every ${hourStep} hours`;
    if (words) words = `${words}, ${window}`;
  }
  if (!words) {
    if (times.length === 1) words = `once a day at ${clock(times[0])}`;
    else if (times.length <= 6) words = `at ${times.slice(0, -1).map(clock).join(', ')} and ${clock(times[times.length - 1])}`;
    else words = `${times.length} times a day from ${clock(hours[0] * 60 + minutes[0])} to ${clock(times[times.length - 1])}`;
  }
  if (weekdays) words = `${words}, on ${weekdays.map((d) => DAY_NAMES[d]).join(', ')}`;
  return words;
}

/** The longest wait between two runs of one day, in minutes; with one run a day, a whole day. Null when it is not a timetable. */
export function minutesBetweenRuns(cron) {
  const read = readTimetable(cron);
  if (!read) return null;
  const { times } = read;
  return times.length === 1 ? 24 * 60 : Math.max(...times.slice(1).map((time, i) => time - times[i]));
}

/* ------------------------------------------------------------------ */
/* The checks                                                          */
/* ------------------------------------------------------------------ */

/** Count as letters or symbols, and show nothing. */
const BLANK_GLYPHS = /[\u115f\u1160\u2800\u3164\uffa0]/g;
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
// Characters that cannot be seen, or that turn text around: a reader and the model would not see the same words.
const HIDDEN = /[\u00ad\u180e\u200b\u202a-\u202e\u2060-\u2064\u2066-\u206f\ufeff\u{e0000}-\u{e007f}\p{Cs}]/u;
/** A start that would make a value look like a heading or a list item of the autopilot's instructions. */
const START_MARK = /^\s*(?:[#*+>|`=~_-]|\d{1,9}[.)](?:\s|$))/;
const EMAIL = /^[A-Za-z0-9_%+-]+(?:\.[A-Za-z0-9_%+-]+)*@(?:[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\.)+[A-Za-z]{2,}$/;
/** A whole domain: "@example.com". */
const DOMAIN = /^@(?:[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\.)+[A-Za-z]{2,}$/;
const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const MODEL = /^[A-Za-z0-9][A-Za-z0-9._:[\]-]*$/;

function get(config, key) {
  let value = config;
  for (const part of key.split('.')) {
    if (value === null || typeof value !== 'object' || !Object.hasOwn(value, part)) return undefined;
    value = value[part];
  }
  return value;
}

const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.trim().toLowerCase() === b.trim().toLowerCase();

/** What is wrong with one piece of typed text, or null. */
function textProblem(value, max, { startMark = true } = {}) {
  if (typeof value !== 'string') return value === undefined || value === null ? MESSAGES.missing : MESSAGES.notText;
  if (CONTROL.test(value)) return MESSAGES.oneLine;
  if (HIDDEN.test(value)) return MESSAGES.hidden;
  if (value.trim() === '') return MESSAGES.missing;
  if (value.includes('{{') || value.includes('}}')) return MESSAGES.braces;
  if (value.includes('<!--') || value.includes('-->')) return MESSAGES.comment;
  if (max && [...value].length > max) return MESSAGES.tooLong(max);
  if (startMark && START_MARK.test(value)) return MESSAGES.startMark;
  // Direction marks and the Korean "filler" letters show nothing: a name made of them signs as nobody.
  if (!/[\p{L}\p{N}\p{P}\p{S}]/u.test(value.replace(BLANK_GLYPHS, ''))) return MESSAGES.missing;
  return null;
}

/**
 * Checks a complete settings object.
 * `kitRoot`, `home` and `today` ("YYYY-MM-DD" or a Date) have sensible defaults. Tests may pass
 * `example`, `lstat` (path -> stats or null), `realpath` (path -> path or null) and `readdir`
 * (path -> names or null).
 */
export function validateConfig(config, options = {}) {
  const { kitRoot = KIT_ROOT, home = os.homedir(), lstat = defaultLstat, realpath = defaultRealpath, readdir = defaultReaddir } = options;
  const today = options.today instanceof Date ? riyadhToday(options.today) : (options.today ?? riyadhToday());
  const problems = [];
  const warnings = [];
  const bad = new Set();
  const problem = (key, message) => {
    if (bad.has(key)) return;
    bad.add(key);
    problems.push({ key, message });
  };
  const warn = (key, message) => warnings.push({ key, message });

  if (!isObject(config)) {
    problem('', MESSAGES.notSettings);
    return { problems, warnings };
  }
  const example = options.example ?? loadExample(kitRoot);
  const maxFor = (key) => RULES.maxLength[key.replace(/\.\d+(?=\.|$)/g, '.*')];

  /** Checks one text setting and returns it when it is good, else undefined. */
  const text = (key, { optional = false, startMark = true, value = get(config, key) } = {}) => {
    if (optional && value === '') return '';
    const message = textProblem(value, maxFor(key), { startMark });
    if (message) {
      problem(key, message);
      return undefined;
    }
    return value;
  };
  /** Text that is personal: the example's made-up value is refused. */
  const own = (key) => {
    const value = text(key);
    if (value !== undefined && same(value, get(example, key))) problem(key, MESSAGES.example);
    return value;
  };
  const list = (key) => {
    const value = get(config, key);
    const { min, max } = RULES.items[key];
    if (!Array.isArray(value)) {
      problem(key, value === undefined ? MESSAGES.missing : MESSAGES.list);
      return null;
    }
    if (value.length > max) problem(key, MESSAGES.manyItems(max));
    if (value.length < min) problem(key, MESSAGES.missing);
    return value;
  };
  const oneOf = (key, allowed, message) => {
    const value = get(config, key);
    if (value === undefined) problem(key, MESSAGES.missing);
    else if (!allowed.includes(value)) problem(key, message);
  };
  const yesNo = (key) => {
    const value = get(config, key);
    if (value === undefined) problem(key, MESSAGES.missing);
    else if (typeof value !== 'boolean') problem(key, MESSAGES.yesNo);
  };
  const number = (key) => {
    const value = get(config, key);
    const { min, max } = RULES.numbers[key];
    if (value === undefined) problem(key, MESSAGES.missing);
    else if (!Number.isInteger(value) || value < min || value > max) problem(key, MESSAGES.wholeNumber(min, max));
    else return value;
    return undefined;
  };
  const address = (key, value = get(config, key)) => {
    if (value === undefined || value === '') problem(key, MESSAGES.missing);
    else if (typeof value !== 'string' || value.length > maxFor(key) || !EMAIL.test(value)) problem(key, MESSAGES.email);
    else return value;
    return undefined;
  };

  /* The founder */
  own('founder.fullName');
  // A first name, a subject or a student line can rightly be the same as the example's: many people
  // study mechanical engineering. They count as the made-up one only beside the made-up full name.
  const madeUp = same(get(config, 'founder.fullName'), get(example, 'founder.fullName'));
  for (const key of ['founder.firstName', 'founder.background', 'founder.studentLine']) {
    if (madeUp) own(key);
    else text(key);
  }
  own('founder.signature');

  /* Email */
  const gmail = address('email.gmail');
  if (gmail && same(gmail, get(example, 'email.gmail'))) problem('email.gmail', MESSAGES.example);
  else if (gmail && !/@(gmail|googlemail)\.com$/i.test(gmail)) warn('email.gmail', MESSAGES.notGmail);
  const university = address('email.university');
  if (university && same(university, get(example, 'email.university'))) problem('email.university', MESSAGES.example);
  else if (university && !/[@.]kfupm\.edu\.sa$/i.test(university)) warn('email.university', MESSAGES.notUniversity);
  if (gmail && university && same(gmail, university)) problem('email.university', MESSAGES.sameEmails);
  text('email.subjectMarker');
  yesNo('email.sendFromUniversity');

  /* People who are not interview partners. A file from before this setting has no list: that is none. */
  if (get(config, 'neverWriteTo') !== undefined) {
    for (const [i, entry] of (list('neverWriteTo') ?? []).slice(0, RULES.items.neverWriteTo.max).entries()) {
      const value = typeof entry === 'string' ? entry.trim() : '';
      const good = value.length <= maxFor('neverWriteTo.*') && (EMAIL.test(value) || DOMAIN.test(value));
      if (!good) problem(`neverWriteTo.${i}`, MESSAGES.neverWriteToEntry);
    }
  }

  /* The venture */
  for (const name of ['name', 'oneLiner', 'researchTopic', 'shortTopic', 'doNotPitchBeforeCall', 'whoCounts', 'declineAsk']) own(`venture.${name}`);
  const segments = get(config, 'venture.segments');
  if (!Array.isArray(segments) || segments.length < 1 || segments.length > RULES.items['venture.segments'].max) {
    problem('venture.segments', MESSAGES.segmentCount);
  }
  if (Array.isArray(segments)) {
    for (const [i, segment] of segments.slice(0, 26).entries()) {
      const key = `venture.segments.${i}`;
      if (!isObject(segment)) {
        problem(key, MESSAGES.segmentShape);
        continue;
      }
      if (segment.code !== String.fromCharCode(65 + i)) problem(`${key}.code`, MESSAGES.segmentCode);
      const label = text(`${key}.label`);
      const examples = text(`${key}.examples`);
      // A group name such as "researchers and officials" can be anyone's: only the whole made-up group is refused.
      const made = (get(example, 'venture.segments') ?? []).some((e) => same(label, e.label) && same(examples, e.examples));
      if (made) problem(`${key}.label`, MESSAGES.example);
    }
  }
  const assumptions = get(config, 'venture.assumptions');
  if (!Array.isArray(assumptions) || assumptions.length < 1 || assumptions.length > RULES.items['venture.assumptions'].max) {
    problem('venture.assumptions', MESSAGES.assumptionCount);
  }
  if (Array.isArray(assumptions)) {
    for (const i of assumptions.slice(0, 20).keys()) {
      const value = text(`venture.assumptions.${i}`);
      if (value !== undefined && (get(example, 'venture.assumptions') ?? []).some((e) => same(value, e))) {
        problem(`venture.assumptions.${i}`, MESSAGES.example);
      }
    }
  }

  /* Folders */
  /** A folder as typed: its full path when the text is usable, else null. */
  const folder = (key, typed) => {
    // A space beside the path would switch its protection off without anyone seeing it.
    const value = typeof typed === 'string' ? typed.trim() : typed;
    const message = textProblem(value, maxFor(key), { startMark: false });
    if (message) {
      problem(key, message === MESSAGES.missing ? MESSAGES.folderMissing : message);
      return null;
    }
    if (/["$`\\]/.test(value)) {
      problem(key, MESSAGES.folderChars);
      return null;
    }
    const full = expandFolder(value, home);
    if (full === null) problem(key, MESSAGES.folderFull);
    return full;
  };
  const neverRead = list('neverRead') ?? [];
  const closed = neverRead
    .slice(0, RULES.items.neverRead.max)
    .map((value, i) => folder(`neverRead.${i}`, value))
    .filter((full) => full !== null);
  const outreach = folder('outreachFolder', get(config, 'outreachFolder'));
  if (outreach !== null) {
    const message = folderProblem(outreach, { home, kitRoot, lstat, realpath, neverRead: closed });
    if (message) problem('outreachFolder', message);
    else {
      const service = syncedBy(outreach, { home, lstat, realpath });
      if (service) warn('outreachFolder', MESSAGES.folderSynced(service));
      if (holdsOtherFiles(outreach, { kitRoot, readdir })) warn('outreachFolder', MESSAGES.folderNotEmpty);
    }
  }

  /* Programme */
  own('programme.name');
  text('programme.stageName');
  const url = get(config, 'programme.portalUrl');
  let goodUrl = false;
  if (typeof url === 'string' && url.length <= maxFor('programme.portalUrl') && /^https:\/\/[^\s"'`<>\\$]+$/.test(url) && !CONTROL.test(url) && !HIDDEN.test(url) && !url.includes('{{') && !url.includes('}}')) {
    try {
      const parsed = new URL(url);
      goodUrl = parsed.hostname.includes('.') && parsed.username === '' && parsed.password === '';
    } catch {
      goodUrl = false;
    }
  }
  if (!goodUrl) problem('programme.portalUrl', url === undefined || url === '' ? MESSAGES.missing : MESSAGES.url);
  // The example's portal and address are made up: nobody's interviews and signed forms belong there.
  else if (hostOf(url) === hostOf(get(example, 'programme.portalUrl'))) problem('programme.portalUrl', MESSAGES.example);
  number('programme.interviewsNeeded');
  const due = get(config, 'programme.dueDate');
  if (due === undefined || due === '') problem('programme.dueDate', MESSAGES.missing);
  else if (typeof due !== 'string' || !realDate(due)) problem('programme.dueDate', MESSAGES.date);
  else if (due < today) problem('programme.dueDate', MESSAGES.pastDate);
  else if (due > monthsAfter(today, 6)) warn('programme.dueDate', MESSAGES.dueFar);
  const confirmation = address('programme.confirmationEmail');
  if (confirmation && same(confirmation, get(example, 'programme.confirmationEmail'))) problem('programme.confirmationEmail', MESSAGES.example);
  yesNo('programme.writtenAnswers');

  /* Witness: both the name and the email, or neither. */
  const witnessName = text('witness.name', { optional: true });
  const witnessEmail = get(config, 'witness.email');
  if (witnessEmail !== '') address('witness.email');
  if (same(witnessEmail, gmail) || same(witnessEmail, university)) problem('witness.email', MESSAGES.witnessSelf);
  if (witnessEmail === '' && witnessName) problem('witness.email', MESSAGES.witnessEmail);
  if (witnessName === '' && typeof witnessEmail === 'string' && witnessEmail !== '') problem('witness.name', MESSAGES.witnessName);
  const org = text('witness.org', { optional: true });
  if (org === '' && witnessEmail) problem('witness.org', MESSAGES.witnessOrg);

  /* Calls */
  const days = get(config, 'calls.days');
  if (!Array.isArray(days) || days.length === 0 || new Set(days).size !== days.length || !days.every((d) => DAYS.includes(d))) {
    problem('calls.days', MESSAGES.days);
  }
  const [start, end] = ['calls.start', 'calls.end'].map((key) => {
    const value = get(config, key);
    if (typeof value === 'string' && TIME.test(value)) return Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
    problem(key, value === undefined || value === '' ? MESSAGES.missing : MESSAGES.time);
    return null;
  });
  const minutes = number('calls.minutes');
  number('calls.gapMinutes');
  number('calls.minLeadHours');
  number('calls.windowDays');
  if (start !== null && end !== null) {
    if (end <= start) problem('calls.end', MESSAGES.endBeforeStart);
    else if (minutes !== undefined && end - start < minutes) problem('calls.end', MESSAGES.windowTooShort);
  }
  if (start !== null && start < 7 * 60) warn('calls.start', MESSAGES.callsOdd);
  if (end !== null && end > 22 * 60) warn('calls.end', MESSAGES.callsOdd);

  /* Channels and limits */
  for (const name of ['linkedin', 'email', 'whatsapp', 'apollo']) yesNo(`channels.${name}`);
  const channels = config.channels ?? {};
  if (channels.linkedin === true) warn('channels.linkedin', MESSAGES.linkedinOn);
  if (channels.linkedin === false && channels.email === false && channels.whatsapp === false) warn('channels.email', MESSAGES.allOff);
  const perDay = number('limits.emailsPer24h');
  const perRun = number('limits.emailsPerRun');
  const newPerDay = number('limits.linkedinNewPerDay');
  const newPerRun = number('limits.linkedinNewPerRun');
  number('limits.bookingsPer24h');
  if (perDay !== undefined && perRun !== undefined && perRun > perDay) problem('limits.emailsPerRun', MESSAGES.emailsPerRun);
  if (newPerDay !== undefined && newPerRun !== undefined && newPerRun > newPerDay) problem('limits.linkedinNewPerRun', MESSAGES.linkedinPerRun);
  if (perDay > NORMAL.emailsPer24h) warn('limits.emailsPer24h', MESSAGES.manyEmails(NORMAL.emailsPer24h));
  if (newPerDay > NORMAL.linkedinNewPerDay) warn('limits.linkedinNewPerDay', MESSAGES.manyLinkedin(NORMAL.linkedinNewPerDay));

  /* Timetable and models */
  const cron = get(config, 'schedule.cron');
  const timetable = typeof cron === 'string' && cron.length <= 100 ? readTimetable(cron) : null;
  if (!timetable) problem('schedule.cron', cron === undefined || cron === '' ? MESSAGES.missing : MESSAGES.timetableForm);
  else if (timetable.gap < RULES.minMinutesBetweenRuns) problem('schedule.cron', MESSAGES.timetableOften);
  else if (timetable.hours.some((hour) => hour < 6)) warn('schedule.cron', MESSAGES.timetableNight);
  number('schedule.fullRunEveryHours');
  for (const key of ['models.autopilot', 'models.briefs']) {
    const value = get(config, key);
    if (value === undefined || value === '') problem(key, MESSAGES.missing);
    else if (typeof value !== 'string' || value.length > maxFor(key) || !MODEL.test(value)) problem(key, MESSAGES.model);
  }
  oneOf('models.briefsEffort', EFFORTS, MESSAGES.effort);

  /* After a call, HQ, calendars */
  oneOf('afterCall.portalSubmit', RULES.portalSubmit, MESSAGES.portalSubmit);
  if (get(config, 'afterCall.portalSubmit') === 'autopilot') warn('afterCall.portalSubmit', MESSAGES.autoSubmit);
  oneOf('afterCall.transcripts', RULES.transcripts, MESSAGES.transcripts);
  yesNo('hq');
  for (const key of ['calendar.ignoreCalendars', 'calendar.freeBusyOnlyCalendars']) {
    const values = list(key);
    // Calendar ids may start with "#", so the start of these is not checked.
    for (const i of (values ?? []).slice(0, RULES.items[key].max).keys()) text(`${key}.${i}`, { startMark: false });
  }

  return { problems, warnings };
}
