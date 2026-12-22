/** Small text helpers shared by the readers. */
import { knownSiteName, plainHost, siteOf } from '../../../shared/sites.ts';

/** Markdown emphasis and code marks removed: the screens show plain text. */
export function plain(text: string): string {
  return text
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/(^|[\s(])\*([^*\s][^*]*)\*(?=[\s).,;:]|$)/g, '$1$2')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

const ABBREVIATIONS = new Set([
  'prof', 'dr', 'mr', 'mrs', 'ms', 'eng', 'st', 'vs', 'etc', 'no', 'qno', 'approx', 'e.g', 'i.e', 'inc', 'ltd', 'co',
  'jan', 'feb', 'mar', 'apr', 'jun', 'jul', 'aug', 'sep', 'sept', 'oct', 'nov', 'dec', 'tel', 'ext', 'fig', 'ph.d',
]);

/**
 * The first sentence, cut at `max` characters on a word boundary. A sentence
 * shorter than `min` is joined with the next one, so a title says something.
 */
export function firstSentence(text: string, max = 140, min = 0): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  const stops = /[.!?](?=\s+["'(]?[A-Z0-9])/g;
  let end = clean.length;
  for (let m = stops.exec(clean); m !== null; m = stops.exec(clean)) {
    // "Dr. Karim", "Prof. Adam" and initials do not end a sentence.
    // Only the last few characters matter: looking at all the text before every full stop is slow on long text.
    const word = /([A-Za-z.]+)$/.exec(clean.slice(Math.max(0, m.index - 12), m.index))?.[1] ?? '';
    if (m[0] === '.' && (word.length === 1 || ABBREVIATIONS.has(word.toLowerCase()))) continue;
    if (m.index + 1 < min) continue;
    end = m.index + 1;
    break;
  }
  const out = clean.slice(0, end);
  return out.length > max ? clip(out, max) : out;
}

export function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,;:.(]+$/, '')}…`;
}

const TITLES = new Set(['dr', 'prof', 'eng', 'engr', 'mr', 'mrs', 'ms', 'sr', 'jr', 'st']);

/**
 * Words that make a sentence or an order, and that a name does not need. The small words that the
 * names of organisations are full of ("of", "the", "and", "for") are left out on purpose.
 */
const SENTENCE_WORDS = new Set([
  ...['do', 'does', 'did', 'dont', 'doesnt', 'didnt', 'not', 'never', 'always', 'is', 'isnt', 'are', 'arent', 'was', 'were', 'be', 'been'],
  ...['has', 'hasnt', 'have', 'had', 'will', 'wont', 'would', 'should', 'shall', 'can', 'cant', 'cannot', 'could', 'must', 'may', 'might'],
  ...['this', 'that', 'these', 'those', 'it', 'its', 'you', 'your', 'he', 'she', 'they', 'we', 'i', 'me', 'my', 'him', 'her', 'them', 'us', 'our'],
  ...['if', 'then', 'so', 'but', 'already', 'now', 'please', 'just', 'instead', 'before', 'after', 'again', 'only', 'also', 'here', 'there'],
  ...['call', 'calls', 'record', 'records', 'recording', 'recorded', 'skip', 'ignore', 'submit', 'submitted', 'join', 'cancel', 'cancelled', 'canceled'],
  ...['nobody', 'none', 'yes', 'no', 'done', 'stop', 'delete', 'send', 'click', 'open', 'read', 'tell', 'ask', 'all', 'any', 'every'],
  ...['when', 'what', 'who', 'why', 'how', 'to', 'declined', 'declines', 'moved', 'postponed', 'rescheduled', 'joins', 'witness'],
  ...['today', 'tomorrow', 'tonight', 'later'],
]);
/** Standing alone, none of these is somebody's name. */
const NEVER_A_NAME = new Set([
  ...['nobody', 'none', 'yes', 'no', 'done', 'skip', 'ignore', 'cancel', 'cancelled', 'canceled', 'stop', 'delete'],
  ...['submitted', 'recorded', 'recording', 'unknown', 'pending', 'tbc', 'tbd', 'na', 'postponed', 'moved', 'rescheduled', 'declined', 'witness'],
  ...['today', 'tomorrow'],
]);
/** Words that say what happened to a call. After the first comma or bracket of an organisation, one of them is enough. */
const STATUS_WORDS = new Set([
  ...['record', 'records', 'recording', 'recorded', 'declined', 'declines', 'cancel', 'cancelled', 'canceled', 'postponed', 'rescheduled', 'moved'],
  ...['witness', 'join', 'joins', 'skip', 'ignore', 'submit', 'submitted', 'not', 'never', 'dont', 'instead'],
]);
/** The small words inside a name that are written without a capital: "van", "bin", "de", "al". */
const PARTICLES = new Set([
  ...['al', 'el', 'bin', 'ibn', 'bint', 'abu', 'ben', 'van', 'von', 'de', 'da', 'del', 'di', 'la', 'le', 'du', 'der', 'den', 'dos', 'das'],
  ...['y', 'e', 'ter', 'ten', 'zu', 'af', 'av'],
]);

/** The words of a text, lower case, without apostrophes. Only the first 400 characters are read. */
function wordsOf(text: string): string[] {
  return text
    .slice(0, 400)
    .toLowerCase()
    .replace(/['’]/g, '')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

/**
 * True when a word of a name starts the way names do: with a capital letter, with a letter of a
 * script that has no capitals, or with one of the small words of names ("al-Sabri", "van", "d'Arcy").
 * "declined" and "to" do not.
 */
function startsLikeName(word: string): boolean {
  const first = /\p{L}/u.exec(word)?.[0];
  if (first === undefined) return false;
  if (first.toLowerCase() === first.toUpperCase() || first !== first.toLowerCase()) return true;
  const parts = word.toLowerCase().split(/[-'’.]+/).filter(Boolean);
  const head = parts[0] ?? '';
  if (parts.length === 1) return PARTICLES.has(head);
  // "al-Sabri", "d'Arcy": a small word or a single letter, then a part that starts like a name.
  const rest = word.slice(word.search(/[-'’]/) + 1);
  return (PARTICLES.has(head) || head.length === 1) && rest !== word && startsLikeName(rest);
}

/**
 * True when the text reads as a sentence or an order rather than as a name: two or more of the
 * words above, or one of the words that is never a name and nothing else. "Will Smith" and "Open
 * Harbour" are names; "Do not record this call" and "Dana has not" are not.
 */
export function readsAsSentence(text: string): boolean {
  const words = wordsOf(text);
  if (words.length === 1) return NEVER_A_NAME.has(words[0] as string);
  return words.filter((word) => SENTENCE_WORDS.has(word)).length >= 2;
}

/**
 * A person's name as HQ may put it inside a sentence of its own, or null when the text is anything
 * more than a name. Letters, spaces, hyphens and apostrophes pass; a dot passes only after a title
 * ("Dr.") or an initial ("J."); a part in brackets is dropped. At most six words and 60 characters.
 * Words that read as a sentence ("Do not record this call") are no name either, and neither is
 * a word that starts with a small letter, unless it is one of the small words of names ("van",
 * "bin", "al-"). So a cell of a file that carries more than a name never reads as HQ's own words.
 */
export function plainName(text: string): string | null {
  const name = text
    .replace(/\([^)]*\)?/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (name === '' || name.length > 60) return null;
  const words = name.split(' ');
  if (words.length > 6) return null;
  const fine = words.every(
    (word) =>
      /^\p{L}[\p{L}\p{M}'’-]*$/u.test(word) ||
      /^(?:\p{L}\.){1,3}$/u.test(word) ||
      (word.endsWith('.') && TITLES.has(word.slice(0, -1).toLowerCase())),
  );
  return fine && words.every(startsLikeName) && !readsAsSentence(name) ? name : null;
}

/** Every character that reads as a quotation mark, in any script or width. */
const QUOTATION_MARKS =
  /[\p{Pi}\p{Pf}"`´\u02ba\u02dd\u02ee\u05f4\u201a\u201e\u2032-\u2037\u275b-\u275e\u276e\u276f\u2e42\u300c-\u300f\u301d-\u301f\ufe41-\ufe44\uff02\uff07\uff62\uff63]/gu;

/** Text from a file, shown as a quotation inside one of HQ's sentences: one line, 60 characters at most, with no quotation mark of its own. */
export function quoted(text: string): string {
  const plain = text.slice(0, 400).replace(QUOTATION_MARKS, "'").replace(/\s+/g, ' ').trim();
  return `"${clip(plain, 60)}"`;
}

/**
 * An organisation's name as it may stand in a line that HQ writes: its first sentence only, since
 * a name does not run on into a second one, and in quotation marks when even that reads as a
 * sentence, or when what follows its first comma, colon, bracket or dash says what happened to a
 * call ("Org, recording declined"). So the cell cannot put words next to HQ's own that pass for
 * HQ's. Empty for an empty cell.
 */
export function organisationText(text: string, max = 80): string {
  const first = firstSentence(text.slice(0, 400), max).replace(/[.!?\s]+$/, '');
  if (first === '') return '';
  const cut = first.search(/[,;:([]|\s[-–—]\s/);
  const tail = cut === -1 ? [] : wordsOf(first.slice(cut));
  return readsAsSentence(first) || tail.some((word) => STATUS_WORDS.has(word)) ? quoted(first) : first;
}

export interface ParsedLink {
  url: string;
  host: string;
  /**
   * What to call the site: its known name ("Meet", "LinkedIn"), else the part of the host that
   * names who runs it ("session-check.example" for "linkedin.com.session-check.example").
   */
  label: string;
}

/** The call services HQ knows. Only a link to one of these is taken from a calendar event as a way to join. */
export { CALL_SERVICES } from '../../../shared/sites.ts';

/** The first http(s) link in a piece of text, or null. Other schemes are ignored. `portal`: the portal's host, to call it by name. */
export function findLink(text: string, portal: string | null = null): ParsedLink | null {
  const match = /https?:\/\/[^\s<>"')\]]+/i.exec(text);
  if (!match) return null;
  const raw = match[0].replace(/[.,;:!?]+$/, '');
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  // "https://linkedin.com@other.example/": the part before the @ is a name, not the site. Never a link here.
  if (url.username !== '' || url.password !== '') return null;
  // The link is handed on in its standard form only, and only when that form is a plain web
  // address: one whose host every URL parser reads the same way (shared/sites.ts). The name on
  // its button is read from that same form, so it names where the browser really goes.
  const standard = url.toString();
  const host = plainHost(standard);
  if (host === null) return null;
  return { url: standard, host, label: knownSiteName(host, portal) ?? siteOf(host) };
}

/** Lower-case letters and digits with dashes: "Al-Example" becomes "al-example". */
export function slug(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function count(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
}

/**
 * Control, direction and invisible characters and unusual spaces written out: "⟨U+202E⟩". Without this
 * a request could look like something else than what runs. New lines and tabs stay as they are.
 */
export function visible(text: string): string {
  return text.replace(/\r\n/g, '\n').replace(/(?! )[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Z}\u115F\u1160\u17B4\u17B5\u2800\u3164\uFFA0\u034F\u180B-\u180F\uFE00-\uFE0E\u{E0100}-\u{E01EF}]|(?<!\p{Extended_Pictographic})\uFE0F/gu, (c) =>
    c === '\n' || c === '\t' ? c : `⟨U+${(c.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}⟩`,
  );
}
