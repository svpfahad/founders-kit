/** The settings in plain words, for "Check and save". */
import type { KitConfig, KitDay, KitRules } from '../../../../scripts/kit-config.mjs';
import { num, plural } from '../lib/time.ts';
import { presetOf } from './form.ts';

export const DAY_WORDS: Record<KitDay, string> = {
  Sun: 'Sunday', Mon: 'Monday', Tue: 'Tuesday', Wed: 'Wednesday', Thu: 'Thursday', Fri: 'Friday', Sat: 'Saturday',
};
const ORDER = Object.keys(DAY_WORDS) as KitDay[];
export const sortDays = (days: readonly KitDay[]): KitDay[] => ORDER.filter((d) => days.includes(d));

/** "Sunday to Thursday", "Sunday, Tuesday and Friday". */
export function daysInWords(days: readonly KitDay[]): string {
  const list = sortDays(days);
  if (list.length === 7) return 'Every day';
  const at = list.map((d) => ORDER.indexOf(d));
  if (list.length > 2 && at.every((n, i) => i === 0 || n === at[i - 1]! + 1)) return `${DAY_WORDS[list[0]!]} to ${DAY_WORDS[list.at(-1)!]}`;
  return joined(list.map((d) => DAY_WORDS[d]));
}

export function joined(words: string[]): string {
  return words.length < 2 ? (words[0] ?? '') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`;
}

/** "Wednesday 31 March 2027" from "2027-03-31". The text as it is when it is no date. */
export function dateInWords(ymd: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) return ymd;
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).toLocaleDateString('en-GB', {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
  }).replace(',', '');
}

/** Today in Riyadh, as "YYYY-MM-DD". */
export const riyadhToday = (now: number): string => new Date(now + 3 * 3_600_000).toISOString().slice(0, 10);

export const CHANNEL_WORDS = { email: 'Email', linkedin: 'LinkedIn', whatsapp: 'WhatsApp', apollo: 'Apollo' } as const;
export type Channel = keyof typeof CHANNEL_WORDS;
export const CHANNELS = Object.keys(CHANNEL_WORDS) as Channel[];

export function channelsInWords(channels: KitConfig['channels']): string {
  const on = CHANNELS.filter((c) => channels[c]).map((c) => CHANNEL_WORDS[c]);
  const off = CHANNELS.filter((c) => !channels[c]).map((c) => CHANNEL_WORDS[c]);
  const lines = [on.length ? `${joined(on)} on` : '', off.length ? `${joined(off)} off` : ''].filter(Boolean);
  return `${lines.join('. ')}.`;
}

/** Whether LinkedIn writes. later: HQ is set up, so its switch in Outreach decides, not these settings. */
export type LinkedinState = 'on' | 'off' | 'later';
export const linkedinState = (values: KitConfig, mode: 'first' | 'edit'): LinkedinState => (mode === 'edit' ? 'later' : values.channels.linkedin ? 'on' : 'off');

/** What a choice of limits means. LinkedIn is only named when it can write. */
export function presetInWords(preset: KitRules['limitPresets'][number], linkedin: LinkedinState): string {
  const { emailsPer24h, linkedinNewPerDay } = preset.limits;
  const amount =
    linkedin === 'on'
      ? `Up to ${num(emailsPer24h)} emails and ${num(linkedinNewPerDay)} new people on LinkedIn a day.`
      : linkedin === 'later'
        ? `Up to ${num(emailsPer24h)} emails a day, and ${num(linkedinNewPerDay)} new people on LinkedIn while it is on.`
        : `Up to ${num(emailsPer24h)} emails a day.`;
  return `${amount} ${preset.id === 'careful' ? 'Start here.' : 'Choose this once you have read what was sent and it sounds right.'}`;
}

/** Said on the last screen and beside "Start sending": nobody may believe that they approve each message. */
export const AFTER_START =
  'the autopilot finds people, writes to them, answers them and books calls by itself, in your name. You do not see a message before it goes out.';

export function limitsInWords(values: KitConfig, rules: KitRules, linkedin: LinkedinState): string {
  const { emailsPer24h, emailsPerRun, linkedinNewPerDay, linkedinNewPerRun, bookingsPer24h } = values.limits;
  const preset = presetOf(values.limits, rules);
  const name = preset ? `${rules.limitPresets.find((p) => p.id === preset)!.label}: ` : '';
  const there = `up to ${plural(linkedinNewPerDay, 'new person', 'new people')} a day (${num(linkedinNewPerRun)} per run).`;
  const more = linkedin === 'off' ? '' : linkedin === 'on' ? ` On LinkedIn ${there}` : ` On LinkedIn, while it is on, ${there}`;
  return `${name}up to ${plural(emailsPer24h, 'email', 'emails')} a day (${num(emailsPerRun)} per run) and ${plural(bookingsPer24h, 'booked call', 'booked calls')} a day.${more}`;
}

export const timetableInWords = (values: KitConfig, rules: KitRules): string =>
  rules.timetablePresets.find((p) => p.cron === values.schedule.cron)?.label ?? 'A timetable of your own';

export const SUBMIT_WORDS = { founder: 'I read and submit each entry myself', autopilot: 'The autopilot submits' } as const;
export const TRANSCRIPT_WORDS = { manual: 'I add the transcript myself', 'wispr-flow': 'The autopilot takes it from Wispr Flow' } as const;
