/** The wording HQ writes from a few answers, until the person changes it by hand. */
import type { KitConfig } from '../../../../scripts/kit-config.mjs';
import { setIn, textAt } from './values.ts';

export const DERIVED = ['founder.firstName', 'founder.signature', 'founder.background', 'founder.studentLine', 'email.subjectMarker'] as const;
export type DerivedKey = (typeof DERIVED)[number];

export const isDerived = (key: string): key is DerivedKey => (DERIVED as readonly string[]).includes(key);

/** First words that are only half a name: "Abdul Rahman", "عبد الله", "أبو بكر". */
const HALF_NAME = /^(abd|abdul|abdel|abdal|abu|عبد|أبو|ابو)$/i;

export function firstName(fullName: string): string {
  const words = fullName.trim().split(/\s+/).filter(Boolean);
  const [first = '', second] = words;
  return second !== undefined && HALF_NAME.test(first) ? `${first} ${second}` : first;
}

const SMALL = new Set(['a', 'an', 'and', 'at', 'for', 'in', 'of', 'on', 'the', 'to', 'with']);
/** Subjects that keep their capital inside a sentence. */
const PROPER = new Set(['arabic', 'english', 'islamic', 'saudi']);
/** "Mechanical", not "MIS" or "BSc". */
const isPlain = (word: string): boolean => /^\p{Lu}?\p{Ll}+$/u.test(word);

const eachWord = (text: string, fn: (word: string, index: number) => string): string => {
  let i = -1;
  return text.replace(/\p{L}[\p{L}\p{M}'’]*/gu, (word) => fn(word, ++i));
};

/** The subject alone, from "I study mechanical engineering" or "a mechanical engineering student". */
export function subject(study: string): string {
  return study
    .trim()
    .replace(/[.,;]+$/, '')
    .replace(/^(?:i\s+(?:study|am\s+studying)|i['’]m\s+studying|studying)\s+/i, '')
    .replace(/^an?\s+/i, '')
    .replace(/\s+students?$/i, '')
    .replace(/\s+/g, ' ');
}

/** "Mechanical Engineering", for the signature. */
export function asTitle(study: string): string {
  return eachWord(subject(study), (w, i) => (isPlain(w) && !(i > 0 && SMALL.has(w)) ? w[0]!.toUpperCase() + w.slice(1) : w));
}

/** "mechanical engineering", inside a sentence. */
export function asWords(study: string): string {
  return eachWord(subject(study), (w) => {
    if (!isPlain(w)) return w;
    return PROPER.has(w.toLowerCase()) ? w[0]!.toUpperCase() + w.slice(1) : w.toLowerCase();
  });
}

/** "a" or "an": by sound for letters read one by one ("an MIS student", "a CS student"). */
export function article(words: string): string {
  const first = /^\S+/.exec(words)?.[0] ?? '';
  if (/^\p{Lu}{2,}/u.test(first)) return /^[AEFHILMNORSX]/.test(first) ? 'an' : 'a';
  return /^(?:[aeio]|u(?!ni))/i.test(first) ? 'an' : 'a';
}

export function derive(fullName: string, study: string): Record<DerivedKey, string> {
  const name = fullName.trim().replace(/\s+/g, ' ');
  const words = asWords(study);
  const line = words ? `${article(words)} ${words} student at KFUPM` : '';
  return {
    'founder.firstName': firstName(name),
    'founder.signature': name && words ? `${name}, ${asTitle(study)}, KFUPM` : '',
    'founder.background': line && `${line} and a founder in a startup programme`,
    'founder.studentLine': line && `${line} in Saudi Arabia`,
    'email.subjectMarker': 'KFUPM student research',
  };
}

/** What the person studies, read back from a signature this form wrote. "" when it cannot be told. */
export function studyFrom(values: KitConfig): string {
  const { fullName, signature } = values.founder;
  const start = `${fullName}, `;
  const end = ', KFUPM';
  if (!fullName || !signature.startsWith(start) || !signature.endsWith(end) || signature.length <= start.length + end.length) return '';
  return signature.slice(start.length, -end.length);
}

/** The derived settings that already say something else than HQ would write: the person's own words. */
export function ownWords(values: KitConfig, study: string): DerivedKey[] {
  const written = derive(values.founder.fullName, study);
  return DERIVED.filter((key) => {
    const now = textAt(values, key).trim();
    return now !== '' && now !== written[key];
  });
}

/** Fills every derived setting that is not the person's own. */
export function fillDerived(values: KitConfig, study: string, own: readonly string[]): KitConfig {
  const written = derive(values.founder.fullName, study);
  let out = values;
  for (const key of DERIVED) {
    if (!own.includes(key) && textAt(out, key) !== written[key]) out = setIn(out, key, written[key]);
  }
  return out;
}

export const DEFAULT_FOLDER = '~/FounderProject/stage-02-customer-discovery';

/** The folder "programme" beside the outreach folder: the person's own programme papers stay closed. */
export function closedFolder(outreachFolder: string): string[] {
  const folder = outreachFolder.trim().replace(/\/+$/, '');
  const cut = folder.lastIndexOf('/');
  if (cut <= 0) return [];
  const parent = folder.slice(0, cut);
  return /^~$|^\/Users\/[^/]+$/.test(parent) ? [] : [`${parent}/programme`];
}
