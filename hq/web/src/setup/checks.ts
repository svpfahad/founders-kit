/**
 * The checks that are cheap enough to run here, so that a mistake shows as soon as the person leaves
 * the field. They say the same sentences as scripts/kit-config.mjs (a test compares them), which has the last word.
 */
import type { KitConfig, KitRules } from '../../../../scripts/kit-config.mjs';
import { inLine, inOrder, screenOf, type StepId } from './fields.ts';
import { addresses, getIn, neverWriteTo, pattern, textAt } from './values.ts';

const EMAIL = /^[A-Za-z0-9_%+-]+(?:\.[A-Za-z0-9_%+-]+)*@(?:[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\.)+[A-Za-z]{2,}$/;

/** A whole domain: "@example.com". */
const DOMAIN = /^@(?:[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\.)+[A-Za-z]{2,}$/;

export const SAY = {
  missing: 'Fill this in.',
  tooLong: (max: number) => `Shorten this to ${max} characters or fewer.`,
  braces: 'Remove the double curly brackets {{ }}. They cannot be used here.',
  manyItems: (max: number) => `Keep this list to ${max} or fewer.`,
  neverWriteToEntry: 'Type an email address, like name@example.com, or @ and a domain, like @example.com.',
  email: 'Type a full email address, like name@example.com.',
  sameEmails: 'Your Gmail and university addresses must be two different addresses.',
  notGmail: 'This is not a @gmail.com address. The kit reads your mail in Gmail, so check it.',
  notUniversity: 'This is not a KFUPM address. Check that it is your university email.',
  wholeNumber: (min: number, max: number) => `Type a whole number from ${min} to ${max}.`,
  segmentCount: 'Add 1 to 6 groups of people.',
  assumptionCount: 'Write 1 to 5 assumptions you want your interviews to test.',
  pastDate: 'This date has passed. Type the date your interviews are due.',
  days: 'Choose at least one call day, each day once.',
  endBeforeStart: 'The end of the call hours must be later than the start.',
  windowTooShort: 'Leave room for at least one call between the start and the end.',
  emailsPerRun: 'Emails per run cannot be more than emails per day.',
  linkedinPerRun: 'New LinkedIn contacts per run cannot be more than per day.',
  witnessName: 'Add the name of your witness too, or clear the witness email.',
  witnessEmail: 'Add the email of your witness too, or clear the witness name.',
  witnessOrg: 'Say which organisation the witness is from.',
  url: 'Type the full web address, starting with https://.',
  folderMissing: 'Choose a folder for your project files, for example ~/FounderProject.',
};

/** A whole web address, by the kit's own rule: https, a real name as the host, no name or password in it. */
function webAddress(text: string): boolean {
  if (!/^https:\/\/[^\s"'`<>\\$]+$/.test(text) || text.includes('{{') || text.includes('}}')) return false;
  try {
    const url = new URL(text);
    return url.hostname.includes('.') && url.username === '' && url.password === '';
  } catch {
    return false;
  }
}

export interface CheckInput {
  values: KitConfig;
  study: string;
  /** False when the wording is the person's own, so that the subject is not needed. */
  studyNeeded: boolean;
  rules: KitRules;
  /** "YYYY-MM-DD" */
  today: string;
}

/** Characters as the server counts them. */
export const lengthOf = (text: string): number => [...text.trim()].length;

export const maxOf = (rules: KitRules, field: string): number | null => (field === 'founder.study' ? 80 : (rules.maxLength[pattern(field)] ?? null));

const minutesOf = (hm: string): number => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3));

/** What is wrong with one field, or null. */
export function checkField(field: string, input: CheckInput): string | null {
  const { values, rules } = input;
  if (field === 'founder.study') {
    if (!input.study.trim()) return input.studyNeeded ? SAY.missing : null;
    return lengthOf(input.study) > 80 ? SAY.tooLong(80) : null;
  }
  if (field === 'calls.days') return values.calls.days.length ? null : SAY.days;

  const range = rules.numbers[field];
  if (range) {
    const n = getIn(values, field);
    if (typeof n !== 'number' || !Number.isInteger(n) || n < range.min || n > range.max) return SAY.wholeNumber(range.min, range.max);
    if (field === 'limits.emailsPerRun' && n > values.limits.emailsPer24h) return SAY.emailsPerRun;
    if (field === 'limits.linkedinNewPerRun' && n > values.limits.linkedinNewPerDay) return SAY.linkedinPerRun;
    return null;
  }
  if (field === 'neverRead' || field === 'neverWriteTo') {
    const write = field === 'neverWriteTo';
    const list = write ? addresses(neverWriteTo(values)) : values.neverRead.map((f) => f.trim()).filter(Boolean);
    const most = rules.items[field]?.max ?? Infinity;
    if (list.length > most) return SAY.manyItems(most);
    const longest = maxOf(rules, `${field}.0`) ?? (write ? 200 : 300);
    const wrong = list.findIndex((entry) => entry.length > longest || (write && !EMAIL.test(entry) && !DOMAIN.test(entry)));
    return wrong < 0 ? null : inLine(wrong, write ? SAY.neverWriteToEntry : SAY.tooLong(longest));
  }

  const max = maxOf(rules, field);
  const text = textAt(values, field).trim();
  if (field === 'programme.dueDate') return !text ? SAY.missing : text < input.today ? SAY.pastDate : null;
  if (field === 'calls.end') {
    const room = minutesOf(text) - minutesOf(values.calls.start);
    return room <= 0 ? SAY.endBeforeStart : room < values.calls.minutes ? SAY.windowTooShort : null;
  }
  if (max === null) return null;

  if (text === '') {
    const group = /^venture\.segments\.(\d+)\.(label|examples)$/.exec(field);
    if (group) {
      const row = values.venture.segments[Number(group[1])];
      if (row && (row.label.trim() || row.examples.trim())) return SAY.missing;
      const none = values.venture.segments.every((s) => !s.label.trim() && !s.examples.trim());
      return none && field === 'venture.segments.0.label' ? SAY.segmentCount : null;
    }
    if (field.startsWith('venture.assumptions.')) {
      return field.endsWith('.0') && values.venture.assumptions.every((a) => !a.trim()) ? SAY.assumptionCount : null;
    }
    if (field === 'witness.name') return values.witness.email.trim() ? SAY.witnessName : null;
    if (field === 'witness.email') return values.witness.name.trim() ? SAY.witnessEmail : null;
    if (field === 'witness.org') return values.witness.email.trim() ? SAY.witnessOrg : null;
    return field === 'outreachFolder' ? SAY.folderMissing : SAY.missing;
  }
  if (field === 'programme.portalUrl') return lengthOf(text) <= max && webAddress(text) ? null : SAY.url;
  if (text.includes('{{') || text.includes('}}')) return SAY.braces;
  if (/^(email\.(gmail|university)|witness\.email|programme\.confirmationEmail)$/.test(field)) {
    if (lengthOf(text) > max || !EMAIL.test(text)) return SAY.email;
    if (field === 'email.university' && text.toLowerCase() === values.email.gmail.trim().toLowerCase()) return SAY.sameEmails;
    return null;
  }
  return lengthOf(text) > max ? SAY.tooLong(max) : null;
}

/** Worth a second look, but not wrong. */
export function noteFor(field: string, values: KitConfig): string | null {
  const text = textAt(values, field).trim();
  if (!EMAIL.test(text)) return null;
  if (field === 'email.gmail' && !/@(gmail|googlemail)\.com$/i.test(text)) return SAY.notGmail;
  if (field === 'email.university' && !/[@.]kfupm\.edu\.sa$/i.test(text)) return SAY.notUniversity;
  return null;
}

const FIXED = [
  'founder.fullName', 'founder.study', 'email.gmail', 'email.university',
  'founder.firstName', 'founder.signature', 'founder.studentLine', 'founder.background', 'email.subjectMarker',
  'venture.name', 'venture.oneLiner', 'venture.doNotPitchBeforeCall', 'venture.researchTopic', 'venture.shortTopic', 'venture.whoCounts', 'venture.declineAsk',
  'programme.interviewsNeeded', 'programme.dueDate', 'calls.days', 'calls.end', 'calls.minutes', 'witness.name', 'witness.email', 'witness.org', 'neverWriteTo',
  'limits.emailsPer24h', 'limits.emailsPerRun', 'limits.linkedinNewPerDay', 'limits.linkedinNewPerRun', 'limits.bookingsPer24h', 'outreachFolder',
  'programme.name', 'programme.stageName', 'programme.portalUrl', 'programme.confirmationEmail',
  'calls.gapMinutes', 'calls.minLeadHours', 'calls.windowDays', 'schedule.fullRunEveryHours', 'models.autopilot', 'models.briefs', 'neverRead',
];

/** Every mistake on one screen, by field. */
export function checkScreen(step: StepId, input: CheckInput): Record<string, string> {
  const rows = [
    ...input.values.venture.segments.flatMap((_, i) => [`venture.segments.${i}.label`, `venture.segments.${i}.examples`]),
    ...input.values.venture.assumptions.map((_, i) => `venture.assumptions.${i}`),
  ];
  const out: Record<string, string> = {};
  for (const field of inOrder([...FIXED, ...rows])) {
    if (screenOf(field) !== step) continue;
    let message = checkField(field, input);
    // An empty line of the wording comes from an empty answer above it: one message is enough.
    if (message === SAY.missing && /^founder\.(firstName|signature|studentLine|background)$/.test(field) && ('founder.fullName' in out || 'founder.study' in out)) message = null;
    if (message) out[field] = message;
  }
  return out;
}
