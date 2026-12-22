/** Reading and changing the settings by their dotted names, and tidying what is typed. */
import type { KitConfig } from '../../../../scripts/kit-config.mjs';

export function getIn(values: unknown, key: string): unknown {
  let at: unknown = values;
  for (const part of key.split('.')) {
    if (at === null || typeof at !== 'object' || !Object.hasOwn(at, part)) return undefined;
    at = (at as Record<string, unknown>)[part];
  }
  return at;
}

/** The text of a setting, "" when it has none. */
export function textAt(values: unknown, key: string): string {
  const v = getIn(values, key);
  return typeof v === 'string' ? v : '';
}

/** A copy with one setting changed. Everything that did not change stays the same object. */
export function setIn<T>(values: T, key: string, value: unknown): T {
  const [first = '', ...rest] = key.split('.');
  const source = values as Record<string, unknown> | unknown[];
  const copy = (Array.isArray(source) ? [...source] : { ...source }) as Record<string, unknown>;
  copy[first] = rest.length ? setIn(copy[first] ?? {}, rest.join('.'), value) : value;
  return copy as T;
}

/** "venture.segments.1.label" is "venture.segments.*.label" in the rules. */
export const pattern = (key: string): string => key.replace(/\.\d+(?=\.|$)/g, '.*');

const BREAKS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g;
const HIDDEN = /[\u00ad\u180e\u200b\u202a-\u202e\u2060-\u2064\u2066-\u206f\ufeff\u{e0000}-\u{e007f}]/gu;

/**
 * What a paste brings along unseen. A line break becomes a space, and characters that draw nothing
 * or turn text around go: nobody could find and delete them by hand. The server still checks.
 */
export function tidy(raw: string): string {
  return raw.replace(BREAKS, ' ').replace(HIDDEN, '');
}

/** The whole number that was typed, also in Arabic digits. NaN when the field is empty. */
export function wholeNumber(raw: string): number {
  const digits = raw
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06f0-\u06f9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/\D/g, '')
    .slice(0, 5);
  return digits === '' ? Number.NaN : Number(digits);
}

export const letter = (index: number): string => String.fromCharCode(65 + index);

/** Rows the form shows at least, so that nobody has to press "Add" first. */
export const SHOWN_GROUPS = 2;
export const SHOWN_ASSUMPTIONS = 3;

const blank = (s: string): boolean => s.trim() === '';

/** Empty rows go behind the filled ones, and there are enough rows to type in. */
export function padLists(values: KitConfig): KitConfig {
  const groups = values.venture.segments.filter((s) => !blank(s.label) || !blank(s.examples));
  while (groups.length < SHOWN_GROUPS) groups.push({ code: '', label: '', examples: '' });
  const lines = values.venture.assumptions.filter((a) => !blank(a));
  while (lines.length < SHOWN_ASSUMPTIONS) lines.push('');
  return {
    ...values,
    venture: { ...values.venture, segments: groups.map((s, i) => ({ ...s, code: letter(i) })), assumptions: lines },
  };
}

/** The people who are never written to: one address or @domain each, however they were pasted. */
export const addresses = (list: readonly string[]): string[] =>
  list
    .flatMap((line) => tidy(line).split(/[,;،؛]/))
    .flatMap((entry) => {
      const pasted = /<([^<>]*@[^<>]*)>/.exec(entry); // "Omar Example <omar@example.com>"
      if (pasted) return [pasted[1]!.trim()];
      const words = entry.trim().split(/\s+/);
      return words.every((word) => word.includes('@')) ? words : [entry.trim()];
    })
    .filter(Boolean);
/** The list, also from settings of a kit that did not have it yet. */
export function neverWriteTo(values: unknown): string[] {
  const list = getIn(values, 'neverWriteTo');
  return Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : [];
}

function trimAll<T>(value: T): T {
  if (typeof value === 'string') return value.trim() as T;
  if (Array.isArray(value)) return value.map(trimAll) as T;
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, trimAll(v)])) as T;
  }
  return value;
}

/**
 * The settings as they are sent: trimmed, and without the rows that were left empty. Empty rows are
 * behind the filled ones (padLists), so a problem the server names by its place is about the same row.
 */
export function toSend(values: KitConfig): KitConfig {
  const v = trimAll(values);
  const groups = v.venture.segments.filter((s) => s.label !== '' || s.examples !== '');
  return {
    ...v,
    venture: { ...v.venture, segments: groups.map((s, i) => ({ ...s, code: letter(i) })), assumptions: v.venture.assumptions.filter(Boolean) },
    neverRead: v.neverRead.filter(Boolean),
    ...('neverWriteTo' in v ? { neverWriteTo: addresses(neverWriteTo(v)) } : {}),
  };
}

/**
 * Settings from a draft, laid over the ones the server sent. A setting the draft does not know, or
 * holds in another form, takes the server's: an update of HQ never breaks an older draft.
 */
export function overlay<T>(base: T, draft: unknown): T {
  if (Array.isArray(base)) return (Array.isArray(draft) ? draft : base) as T;
  if (base !== null && typeof base === 'object') {
    if (draft === null || typeof draft !== 'object' || Array.isArray(draft)) return base;
    const d = draft as Record<string, unknown>;
    return Object.fromEntries(Object.entries(base).map(([k, v]) => [k, Object.hasOwn(d, k) ? overlay(v, d[k]) : v])) as T;
  }
  return typeof draft === typeof base ? (draft as T) : base;
}
