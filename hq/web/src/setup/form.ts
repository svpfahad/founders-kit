/** What the setup screens hold while the person answers, and the draft that survives a reload. */
import type { KitConfig, KitLimits, KitRules } from '../../../../scripts/kit-config.mjs';
import { closedFolder, DEFAULT_FOLDER, fillDerived, isDerived, ownWords, studyFrom } from './derive.ts';
import { firstProblem, byField, STEPS, type StepId } from './fields.ts';
import { addresses, getIn, neverWriteTo, overlay, padLists, setIn } from './values.ts';
import type { SetupData } from '../../../shared/setup.ts';

/** first: the settings do not exist yet or must be corrected. edit: opened from Health. */
export type Mode = 'first' | 'edit';

export interface Form {
  values: KitConfig;
  /** What the person studies. Not a setting: it only fills the wording. */
  study: string;
  /** Settings HQ filled in that the person has changed by hand. HQ leaves them alone. */
  own: string[];
  step: StepId;
  /** How many of the five screens were finished. */
  done: number;
  /** "My own numbers" is chosen for the sending limits. */
  ownLimits: boolean;
}

export const limitKeys = ['emailsPer24h', 'emailsPerRun', 'linkedinNewPerDay', 'linkedinNewPerRun', 'bookingsPer24h'] as const satisfies ReadonlyArray<keyof KitLimits>;

export function presetOf(limits: KitLimits, rules: KitRules): 'careful' | 'normal' | null {
  return rules.limitPresets.find((p) => limitKeys.every((k) => p.limits[k] === limits[k]))?.id ?? null;
}

/** Fills what HQ writes itself: the wording, and the closed folder beside the outreach folder. */
export function refill(form: Form): Form {
  let values = fillDerived(form.values, form.study, form.own);
  if (!form.own.includes('neverRead')) {
    const closed = closedFolder(values.outreachFolder);
    if (closed.join('\n') !== values.neverRead.join('\n')) values = { ...values, neverRead: closed };
  }
  return values === form.values ? form : { ...form, values };
}

export function startForm(data: SetupData, mode: Mode): Form {
  let values = data.values;
  if (!values.outreachFolder.trim()) values = { ...values, outreachFolder: DEFAULT_FOLDER };
  const study = studyFrom(values);
  const own: string[] = ownWords(values, study);
  const closed = closedFolder(values.outreachFolder).join('\n');
  // An empty list on a first start only means that nobody chose yet. Later it is a choice.
  if (values.neverRead.join('\n') !== closed && (mode === 'edit' || values.neverRead.length > 0)) own.push('neverRead');
  const first = data.why === 'fix' ? firstProblem(byField(data.problems)) : null;
  const known = mode === 'edit' || data.why === 'fix';
  return refill({
    values: padLists(values),
    study,
    own,
    step: first?.screen ?? (mode === 'edit' ? 'check' : 'you'),
    done: known ? STEPS.length : 0,
    ownLimits: presetOf(values.limits, data.rules) === null,
  });
}

/** One field changed by the person. */
export function change(form: Form, field: string, value: unknown): Form {
  if (field === 'founder.study') return refill({ ...form, study: String(value) });
  const own = (isDerived(field) || field === 'neverRead') && !form.own.includes(field) ? [...form.own, field] : form.own;
  return refill({ ...form, own, values: setIn(form.values, field, value) });
}

/** The field was left. A line of the wording that was emptied is written by HQ again, and a list gets one entry on each line. */
export function leave(form: Form, field: string): Form {
  if (field === 'neverWriteTo' || field === 'neverRead') {
    const now = field === 'neverRead' ? form.values.neverRead : neverWriteTo(form.values);
    const tidied = field === 'neverRead' ? now.map((x) => x.trim()).filter(Boolean) : addresses(now);
    return tidied.join('\n') === now.join('\n') ? form : { ...form, values: setIn(form.values, field, tidied) };
  }
  if (!isDerived(field) || !form.own.includes(field) || String(getIn(form.values, field) ?? '').trim()) return form;
  return refill({ ...form, own: form.own.filter((k) => k !== field) });
}

/** The subject is only needed while HQ writes one of the lines that name it. */
export const studyNeeded = (form: Form): boolean => ['founder.signature', 'founder.background', 'founder.studentLine'].some((k) => !form.own.includes(k));

/* ------------------------------------------------------------------ */
/* The draft                                                           */
/* ------------------------------------------------------------------ */

const KEY = 'hq-setup-draft';
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

interface Draft {
  v: 1;
  mode: Mode;
  /** The saved settings this draft began from. */
  base: string;
  form: Form;
}

function pageStore(): Store | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

export function keepDraft(form: Form, data: SetupData, mode: Mode, store: Store | null = pageStore()): void {
  const draft: Draft = { v: 1, mode, base: JSON.stringify(data.values), form };
  try {
    store?.setItem(KEY, JSON.stringify(draft));
  } catch {
    /* the answers still live in the window */
  }
}

export function dropDraft(store: Store | null = pageStore()): void {
  try {
    store?.removeItem(KEY);
  } catch {
    /* nothing to clear */
  }
}

/** The draft of this window, or null. A draft of settings that were saved again since then is not used. */
export function readDraft(data: SetupData, mode: Mode, store: Store | null = pageStore()): Form | null {
  let draft: Partial<Draft> | null;
  try {
    draft = JSON.parse(store?.getItem(KEY) ?? 'null') as Partial<Draft> | null;
  } catch {
    return null;
  }
  if (!draft || draft.v !== 1 || draft.mode !== mode || !draft.form || typeof draft.form !== 'object') return null;
  if (mode === 'edit' && draft.base !== JSON.stringify(data.values)) return null;
  const f = draft.form;
  const steps: StepId[] = [...STEPS.map((s) => s.id), 'check', 'more'];
  const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  try {
    return refill({
      values: padLists(overlay(data.values, f.values)),
      study: typeof f.study === 'string' ? f.study : '',
      own: list(f.own),
      step: steps.includes(f.step) ? f.step : 'you',
      done: typeof f.done === 'number' ? Math.max(0, Math.min(STEPS.length, f.done)) : 0,
      ownLimits: f.ownLimits === true,
    });
  } catch {
    return null;
  }
}

/** True when saving would change something. */
export function changed(form: Form, start: Form): boolean {
  return JSON.stringify(padLists(form.values)) !== JSON.stringify(padLists(start.values));
}
