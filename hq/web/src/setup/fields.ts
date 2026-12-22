/** Which screen asks for which setting, and where a problem of the server belongs. */
import type { SetupProblem } from '../../../shared/setup.ts';
import { isDerived } from './derive.ts';

export type StepId = 'you' | 'project' | 'people' | 'programme' | 'running' | 'check' | 'more';

export interface Step {
  id: StepId;
  title: string;
  /** One sentence under the title. */
  sub: string;
}

/** The five screens, in order. */
export const STEPS: readonly Step[] = [
  { id: 'you', title: 'You', sub: 'The autopilot writes to people in your name. These lines tell it who you are.' },
  { id: 'project', title: 'Your project', sub: 'What you want to find out, and what stays with you until the call.' },
  { id: 'people', title: 'Who you want to talk to', sub: 'The autopilot looks for people in these groups and writes to them.' },
  { id: 'programme', title: 'Programme and calls', sub: 'What your programme asks for, and when you can take calls.' },
  { id: 'running', title: 'How it runs', sub: 'The choices already made here are a careful start. Change only what you want to.' },
];
export const CHECK: Step = { id: 'check', title: 'Check and save', sub: 'Read it once from top to bottom. “Change” takes you to the right place.' };
export const MORE: Step = { id: 'more', title: 'Settings you were not asked about', sub: 'You can leave all of these as they are.' };

export const stepOf = (id: StepId): Step => (id === 'check' ? CHECK : id === 'more' ? MORE : STEPS.find((s) => s.id === id)!);

const MORE_KEYS = new Set([
  'programme.stageName',
  'email.sendFromUniversity',
  'calls.gapMinutes',
  'calls.minLeadHours',
  'calls.windowDays',
  'schedule.fullRunEveryHours',
  'neverRead',
]);

/** The field that shows a setting: a problem with a whole list or a group's letter shows at its first field. */
export function fieldOf(key: string): string {
  if (key === 'venture.segments') return 'venture.segments.0.label';
  if (key === 'venture.assumptions') return 'venture.assumptions.0';
  const group = /^venture\.segments\.(\d+)(?:\.code)?$/.exec(key);
  if (group) return `venture.segments.${group[1]}.label`;
  if (key.startsWith('neverRead.')) return 'neverRead';
  if (key.startsWith('neverWriteTo.')) return 'neverWriteTo';
  if (key.startsWith('calls.days.')) return 'calls.days';
  return key;
}

/** The screen that holds a setting. "check" for what no screen asks: it is shown on top there. */
export function screenOf(key: string): StepId {
  const field = fieldOf(key);
  if (MORE_KEYS.has(field) || field.startsWith('models.')) return 'more';
  if (field === 'founder.study' || isDerived(field) || /^(founder|email)\./.test(field)) return 'you';
  if (/^venture\.(segments|assumptions|declineAsk)/.test(field)) return 'people';
  if (field.startsWith('venture.')) return 'project';
  if (/^(programme|calls|witness)\./.test(field) || field === 'neverWriteTo') return 'programme';
  if (/^(channels|limits|schedule|afterCall)\./.test(field) || field === 'outreachFolder') return 'running';
  return 'check';
}

/** The order of the fields on each screen: the first problem is the first one a reader comes to. */
const ORDER = [
  'founder.fullName', 'founder.study', 'email.gmail', 'email.university',
  'founder.firstName', 'founder.signature', 'founder.studentLine', 'founder.background', 'email.subjectMarker',
  'venture.name', 'venture.oneLiner', 'venture.doNotPitchBeforeCall', 'venture.researchTopic', 'venture.shortTopic', 'venture.whoCounts',
  'venture.segments', 'venture.declineAsk', 'venture.assumptions',
  'programme.name', 'programme.interviewsNeeded', 'programme.dueDate', 'programme.portalUrl', 'programme.confirmationEmail',
  'calls.days', 'calls.start', 'calls.end', 'calls.minutes', 'programme.writtenAnswers', 'witness.name', 'witness.email', 'witness.org', 'neverWriteTo',
  'channels', 'limits.emailsPer24h', 'limits.emailsPerRun', 'limits.linkedinNewPerDay', 'limits.linkedinNewPerRun', 'limits.bookingsPer24h',
  'schedule.cron', 'afterCall.portalSubmit', 'afterCall.transcripts', 'outreachFolder',
  'programme.stageName', 'email.sendFromUniversity', 'calls.gapMinutes', 'calls.minLeadHours', 'calls.windowDays',
  'schedule.fullRunEveryHours', 'models.autopilot', 'models.briefs', 'models.briefsEffort', 'neverRead',
];
function rank(field: string): number {
  const exact = ORDER.indexOf(field);
  const at = exact >= 0 ? exact : ORDER.findIndex((k) => field.startsWith(`${k}.`));
  const place = /\.(\d+)(?:\.(\w+))?$/.exec(field);
  return (at < 0 ? ORDER.length : at) + (place ? Number(place[1]) / 100 + (place[2] === 'examples' ? 0.005 : 0) : 0);
}
export const inOrder = (fields: string[]): string[] => [...fields].sort((a, b) => rank(a) - rank(b));

/** In a field with one entry on each line, the message says which line it is about. */
export const inLine = (index: number, message: string): string => `Line ${index + 1}: ${message}`;

/** Problems by the field that shows them. The first one said about a field stays. */
export function byField(problems: readonly SetupProblem[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of problems) {
    const field = fieldOf(p.key);
    const line = /^(?:neverRead|neverWriteTo)\.(\d+)$/.exec(p.key);
    if (!(field in out)) out[field] = line ? inLine(Number(line[1]), p.message) : p.message;
  }
  return out;
}

/** The first field with a problem, and its screen. Null when there is none. */
export function firstProblem(errors: Record<string, string>): { field: string; screen: StepId } | null {
  const [field] = inOrder(Object.keys(errors));
  return field === undefined ? null : { field, screen: screenOf(field) };
}
