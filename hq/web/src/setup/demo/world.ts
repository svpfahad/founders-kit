/** A setup server in memory. Only bundled in demo builds. */
import type { KitConfig } from '../../../../../scripts/kit-config.mjs';
import type { SetupData, SetupProblem, SetupRowId } from '../../../../shared/setup.ts';
import { emitEvent } from '../../api.ts';
import { nowMs } from '../../lib/time.ts';
import type { SetupApi } from '../api.ts';
import { checkScreen } from '../checks.ts';
import { STEPS } from '../fields.ts';
import { getIn, setIn } from '../values.ts';
import { riyadhToday } from '../words.ts';
import { CALENDAR_SKIPPED, checklistData, dataWith, readyData, ROWS, task } from './data.ts';
import { EXAMPLE, RULES } from './rules.ts';

const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

export function checkAll(values: KitConfig): SetupProblem[] {
  const input = { values, study: '', studyNeeded: false, rules: RULES, today: riyadhToday(nowMs()) };
  const found = [...STEPS.map((s) => s.id), 'more' as const].flatMap((s) => Object.entries(checkScreen(s, input)).map(([key, message]) => ({ key, message })));
  for (const key of ['founder.fullName', 'email.gmail', 'venture.name', 'venture.oneLiner']) {
    if (getIn(values, key) === getIn(EXAMPLE, key)) found.push({ key, message: 'This is still the made-up example. Type your own.' });
  }
  if (/\/Library(\/|$)/.test(values.outreachFolder)) found.push({ key: 'outreachFolder', message: 'Choose a folder outside Library, for example ~/FounderProject.' });
  return found;
}

/** `refuse`: problems that saving answers with, whatever was typed. */
export function createWorld(begin: SetupData, refuse: SetupProblem[] | null = null): SetupApi {
  let data = begin;
  const tell = () => emitEvent({ type: 'changed', screens: ['home'] });
  /** Ticks one row, and opens the ones that waited for it. */
  const tick = (id: SetupRowId, done = true, detail?: string) => {
    const next = data.checklist.map((r) => {
      const words = ROWS.find((x) => x.id === r.id)!;
      return r.id === id ? { ...r, done, detail: detail ?? (done ? words.done : words.open) } : r;
    });
    const is = (x: SetupRowId) => next.some((r) => r.id === x && r.done);
    const all = next.filter((r) => r.id !== 'start').every((r) => r.done);
    data = {
      ...data,
      task: is('task') ? task(data.task.exists ? data.task : {}) : data.task,
      checklist: next.map((r) => ({ ...r, locked: !r.done && (r.id === 'first-run' ? !is('task') : r.id === 'start' ? !all : false) })),
    };
    tell();
  };
  return {
    get: async () => structuredClone(data),
    check: async (values) => {
      await wait(150);
      return { problems: checkAll(values), warnings: [] };
    },
    save: async (values) => {
      await wait(700);
      const problems = refuse ?? checkAll(values);
      if (problems.length) return problems;
      data = { ...data, values: setIn(values, 'hq', true) };
      return null;
    },
    accounts: async (done) => tick('accounts', done),
    skipCalendar: async () => {
      await wait(400);
      tick('calendar', true, CALENDAR_SKIPPED);
    },
    updateTask: async () => {
      await wait(400);
      data = { ...data, task: { ...data.task, upToDate: true } };
      if (data.state === 'checklist') tick('task');
    },
    start: async () => {
      await wait(400);
      data = { ...data, state: 'ready', welcome: true };
      tick('start');
    },
    close: async (what) => {
      data = what === 'welcome' ? { ...data, welcome: false } : { ...data, state: 'ready' };
    },
    openClaude: async () => {
      setTimeout(() => tick('claude'), 900);
      return true;
    },
    openChrome: async () => {
      setTimeout(() => tick('chrome'), 900);
      return true;
    },
  };
}

/** For HQ's own demo: "?setup=first", "?setup=checklist", "?setup=started", "?setup=outdated". Without it HQ is set up. */
export function worldFromAddress(): SetupApi {
  const pick = new URLSearchParams(window.location.search).get('setup');
  if (pick === 'first') return createWorld(dataWith({}));
  if (pick === 'checklist') return createWorld(checklistData(0));
  if (pick === 'started') return createWorld(readyData({ welcome: true }));
  if (pick === 'outdated') return createWorld(readyData({ task: task({ upToDate: false }) }));
  return createWorld(readyData());
}
