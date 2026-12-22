/** What the form starts from: the saved settings, or the kit's defaults with every personal field empty. */
import type { KitConfig } from '../../../../scripts/kit-config.mjs';

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const SEGMENT_CODES = ['A', 'B', 'C'];

/** The example's structure, with everything that describes a person or their programme left empty. */
export function emptyValues(example: KitConfig): KitConfig {
  const values = structuredClone(example);
  for (const key of Object.keys(values.founder) as Array<keyof KitConfig['founder']>) values.founder[key] = '';
  values.email.gmail = '';
  values.email.university = '';
  const venture = values.venture as unknown as Record<string, unknown>;
  for (const [key, value] of Object.entries(venture)) if (typeof value === 'string') venture[key] = '';
  values.venture.segments = SEGMENT_CODES.map((code) => ({ code, label: '', examples: '' }));
  values.venture.assumptions = ['', '', ''];
  values.outreachFolder = '';
  values.neverRead = [];
  values.programme.name = '';
  values.programme.portalUrl = '';
  values.programme.confirmationEmail = '';
  values.programme.dueDate = '';
  values.programme.interviewsNeeded = 0; // not a number the checks accept: the box is empty and has to be filled
  values.witness.name = '';
  values.witness.org = '';
  values.witness.email = '';
  values.hq = true;
  return values;
}

const LIST_MAX = 50;

/**
 * The saved settings in the shape of `empty`, so that the screens find every field whatever the
 * file holds. A value of the wrong kind gives the empty one. A key the shape lacks is kept.
 */
export function shapeLike(empty: unknown, saved: unknown): unknown {
  if (Array.isArray(empty)) {
    if (!Array.isArray(saved)) return empty;
    const first = empty[0] as unknown;
    return saved.slice(0, LIST_MAX).map((item) => {
      if (isObject(first)) return shapeLike(first, item);
      return typeof item === 'string' ? item : '';
    });
  }
  if (isObject(empty)) {
    const from = isObject(saved) ? saved : {};
    const out: Record<string, unknown> = { ...from };
    for (const [key, value] of Object.entries(empty)) out[key] = Object.hasOwn(from, key) ? shapeLike(value, from[key]) : value;
    return out;
  }
  return typeof saved === typeof empty ? saved : empty;
}
