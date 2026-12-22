/** Made-up settings and setup states. Only bundled in demo builds. */
import type { KitConfig } from '../../../../../scripts/kit-config.mjs';
import type { SetupData, SetupRow, SetupRowId, SetupTask } from '../../../../shared/setup.ts';
import { nowMs } from '../../lib/time.ts';
import { EXAMPLE, RULES } from './rules.ts';

/* ------------------------------------------------------------------ */
/* Settings                                                            */
/* ------------------------------------------------------------------ */

/** The kit's defaults with every field about the founder and their programme empty: what a first start begins from. */
export const BLANK: KitConfig = {
  ...EXAMPLE,
  founder: { fullName: '', firstName: '', signature: '', background: '', studentLine: '' },
  email: { ...EXAMPLE.email, gmail: '', university: '' },
  venture: { name: '', oneLiner: '', researchTopic: '', shortTopic: '', doNotPitchBeforeCall: '', whoCounts: '', segments: [], declineAsk: '', assumptions: [] },
  programme: { ...EXAMPLE.programme, name: '', portalUrl: '', interviewsNeeded: 0, dueDate: '', confirmationEmail: '' },
  outreachFolder: '',
  neverRead: [],
};

export const FILLED: KitConfig = {
  ...EXAMPLE,
  founder: {
    fullName: 'Noura Sample',
    firstName: 'Noura',
    signature: 'Noura Sample, Industrial Engineering, KFUPM',
    background: "an industrial engineering student at KFUPM and a founder in a startup programme",
    studentLine: 'an industrial engineering student at KFUPM in Saudi Arabia',
  },
  email: { ...EXAMPLE.email, gmail: 'noura.sample@gmail.com', university: 's200000001@kfupm.edu.sa' },
  venture: {
    name: 'Fresh Table',
    oneLiner: 'an app that helps small restaurants throw away less food',
    researchTopic: 'how small restaurants decide what to buy each day',
    shortTopic: 'restaurant buying',
    doNotPitchBeforeCall: 'the app and how it works',
    whoCounts: 'anyone who owns, runs or supplies a small restaurant in Saudi Arabia',
    segments: [
      { code: 'A', label: 'restaurant owners', examples: 'cafés, bakeries, small grills' },
      { code: 'B', label: 'suppliers', examples: 'vegetable markets, bakeries that deliver' },
      { code: 'C', label: 'people who know the trade', examples: 'food inspectors, hospitality teachers' },
    ],
    declineAsk: 'a colleague who does the buying',
    assumptions: ['Small restaurants throw food away every day because they guess what to buy', 'Owners would check a phone before they order'],
  },
  programme: { ...EXAMPLE.programme, name: 'Sample Founders Programme', portalUrl: 'https://portal.sample-programme.example/interviews', confirmationEmail: 'forms@sample-programme.example' },
  outreachFolder: '~/FounderProject/stage-02-customer-discovery',
  neverRead: ['~/FounderProject/programme'],
  neverWriteTo: ['supervisor@example.edu', '@example.org'],
};

const WORD = 'Wastewaterreuseandirrigationcooperative';
export const WORST: KitConfig = {
  ...FILLED,
  founder: {
    fullName: 'عبد الرحمن بن عبد العزيز المثال الطويل جدًا من المنطقة الشرقية',
    firstName: 'عبد الرحمن',
    signature: 'عبد الرحمن بن عبد العزيز المثال الطويل جدًا, Petroleum and Geosystems Engineering, KFUPM',
    background: "a petroleum and geosystems engineering student at KFUPM and a founder in a startup programme, together with two friends from the same department",
    studentLine: 'طالب هندسة بترول في جامعة الملك فهد للبترول والمعادن في الظهران',
  },
  email: { ...FILLED.email, gmail: 'abdulrahman.abdulaziz.almithal.altaweel.jiddan.example.address@gmail.com', university: 's200000002.with.a.very.long.alias@students.kfupm.edu.sa' },
  venture: {
    name: `${WORD} for the whole Eastern Province`,
    oneLiner: 'محطة صغيرة تعالج المياه الرمادية في المزارع وتعيد استخدامها في الري. '.repeat(5).trim(),
    researchTopic: `how farms, golf courses and ${WORD.toLowerCase().repeat(2)} decide where their irrigation water comes from, what they pay for it, and what happens when it is too salty to use on the crops they planned for the season`,
    shortTopic: 'water for irrigation on farms and golf courses in the Eastern Province',
    doNotPitchBeforeCall: 'فكرة المحطة نفسها وطريقة عملها',
    whoCounts: 'anyone who owns, runs, maintains, supplies, inspects, finances or researches irrigation and water treatment for farms, parks, golf courses or housing projects anywhere in Saudi Arabia or the wider Gulf',
    segments: ['مزارعون وأصحاب مشاريع زراعية', `${WORD} managers`, 'officials', 'researchers at universities and water centres across the region'].map((label, i) => ({
      code: 'ABCD'[i]!,
      label,
      examples: i % 2 ? 'x' : 'مزارع النخيل، البيوت المحمية، ملاعب الغولف، مشاريع الإسكان الكبيرة في المنطقة الشرقية',
    })),
    declineAsk: 'a colleague who looks after water, pumps, wells, treatment or irrigation on any of their sites, or whoever did that work before them',
    assumptions: [
      'المزارع الصغيرة تخسر جزءًا من محصولها كل سنة لأن المياه مالحة أكثر من اللازم',
      `${WORD.repeat(3)} would pay for a unit they can maintain themselves`,
      'Suppliers would stock, sell and install a new kind of unit even when their present supplier objects, and they would do so within the first year of being asked',
    ],
  },
  programme: {
    name: 'Founders and Innovation Programme with a Deliberately Very Long Name',
    stageName: 'Customer Discovery and Problem Validation',
    portalUrl: 'https://portal.a-very-long-programme-name.example.org/founders/cohort-2027/customer-interviews/overview',
    interviewsNeeded: 100,
    dueDate: EXAMPLE.programme.dueDate,
    confirmationEmail: 'interview.confirmation.forms@a-very-long-programme-name.example.org',
    writtenAnswers: true,
  },
  outreachFolder: `~/Documents/University/${WORD}/My founder project with a long title/stage-02-customer-discovery-second-attempt`,
  neverRead: [`~/Documents/University/${WORD}/My founder project with a long title/programme`, '~/Documents/Private'],
  neverWriteTo: ['prof.abdulrahman.with.a.very.long.address.example.placeholder@students.example.edu', '@a-very-long-department-name-of-one-organisation.example.org', ...Array.from({ length: 9 }, (_, i) => `teacher${i + 1}@example.edu`)],
  witness: { name: 'Omar bin Abdulrahman Example-Placeholder', org: 'Example Hub', email: 'omar.abdulrahman.example.placeholder@example.com' },
};

/* ------------------------------------------------------------------ */
/* The checklist                                                       */
/* ------------------------------------------------------------------ */

export const ROWS: Array<{ id: SetupRowId; title: string; open: string; done: string }> = [
  { id: 'claude', title: 'The Claude app is open', open: 'Open the Claude app. The autopilot runs inside it.', done: 'Open.' },
  { id: 'chrome', title: 'Chrome is open', open: 'Open Google Chrome. The autopilot works in it.', done: 'Open, and linked to Claude.' },
  { id: 'accounts', title: 'You are signed in, in Chrome', open: 'Install Claude in Chrome. In Chrome, sign in to Gmail and the portal. Then tick this.', done: 'You ticked this.' },
  { id: 'calendar', title: 'HQ may read your calendar', open: 'macOS has not asked you yet. Click Allow calendar.', done: 'HQ can read your calendar.' },
  { id: 'task', title: "The autopilot's task is ready", open: 'Copy the message for Claude, paste it into a new chat in the Claude app, and let Claude make the task.', done: 'Ready: the task is on and has your instructions.' },
  { id: 'people', title: 'First people to write to', open: 'Claude adds them in the same chat that makes the task. Nothing to do here.', done: '24 people are in your lists.' },
  { id: 'first-run', title: "The autopilot's first run", open: 'Waiting for the first run. It only reports that it is there. Nothing is sent while paused.', done: 'The autopilot answered: today, 13:30.' },
  { id: 'start', title: 'Start sending', open: 'Everything is ready. The autopilot stays paused until you press this.', done: 'Sending is on.' },
];

/** As the server says it (server/src/setup/messages.ts). */
export const CALENDAR_SKIPPED = 'HQ goes on without your calendar, so it cannot compare your calls with it. You can allow it later on the Health screen.';

export function rowsWith(done: number): SetupRow[] {
  return ROWS.map((r, i) => {
    const isDone = i < done;
    const locked = !isDone && ((r.id === 'first-run' && done < 5) || (r.id === 'start' && done < 7));
    return { id: r.id, title: r.title, detail: isDone ? r.done : locked ? (r.id === 'start' ? 'Finish the rows above first.' : 'Comes after the task is ready.') : r.open, done: isDone, locked };
  });
}

export const task = (part: Partial<SetupTask> = {}): SetupTask => ({
  exists: true, upToDate: true, sameTimetable: true, automatic: true, nextRunAt: new Date(nowMs() + 12 * 60_000).toISOString(), ...part,
});

export function dataWith(part: Partial<SetupData>): SetupData {
  return {
    state: 'needed',
    why: 'first',
    values: BLANK,
    example: EXAMPLE,
    rules: RULES,
    problems: [],
    kitMissing: '',
    notice: null,
    checklist: [],
    task: task({ exists: false, upToDate: false, sameTimetable: false, automatic: null, nextRunAt: null }),
    messages: {
      finish: 'Please finish the setup of my Founders Kit. Read /Users/noura/founders-kit/.claude/skills/setup-kit/SKILL.md and follow the part "After HQ\'s setup screens".',
      refresh: 'Refresh my Founders Kit autopilot. Read /Users/noura/founders-kit/.claude/skills/setup-kit/SKILL.md and follow the part "Refresh".',
    },
    welcome: false,
    ...part,
  };
}

export const checklistData = (done: number, values = FILLED): SetupData =>
  dataWith({ state: 'checklist', why: null, values, checklist: rowsWith(done), ...(done >= 5 ? { task: task() } : {}) });
export const readyData = (part: Partial<SetupData> = {}): SetupData => dataWith({ state: 'ready', why: null, values: FILLED, checklist: rowsWith(8), task: task(), ...part });
