/**
 * Reads dashboard-feed.json, the autopilot's own short list of what the founder has to do and what
 * happened. Its text began in emails and web pages, so every string is cleaned and cut here, and
 * nothing in it is ever acted on: HQ shows it as plain text.
 */
import { plainHost } from '../../../shared/sites.ts';
import type { UpdateKind } from '../../../shared/types.ts';
import { PATHS } from '../config.ts';
import { Cache, exists, readText, shortId, signature, SourceError } from '../lib/files.ts';
import { clip } from '../lib/text.ts';
import { parseStamp } from '../lib/time.ts';

export const FEED_MAX_BYTES = 256 * 1024;
export const MAX_FEED_NEEDS = 12;
export const MAX_FEED_UPDATES = 30;
/** The longest title and detail of a need that the screens show whole. */
/** The one form of a need's "since" that HQ can hand back unchanged: "2027-01-05 09:00". */
const SINCE_TO_THE_MINUTE = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/;
export const NEED_TITLE_MAX = 80;
export const NEED_DETAIL_MAX = 220;

export interface FeedNeedRow {
  id: string;
  type: 'decide' | 'do';
  title: string;
  detail: string;
  since: Date | null;
  /** An https link, or "". */
  link: string;
  /**
   * For 'decide': true when HQ shows the whole question exactly as the autopilot wrote it (nothing
   * cut off, no hidden characters) and it has a time. Only then may Yes and No be offered: the
   * autopilot acts on what it wrote, so the founder must have seen all of it. Always false for 'do'.
   */
  answerable: boolean;
  /** True when the title or the detail held characters a person cannot see. HQ takes them out of what it shows. */
  unseen: boolean;
  /**
   * The whole need as the autopilot wrote it, every field, in a fixed order. A need's version is
   * taken from this, so a change to anything in it, shown or not, makes it a new question.
   */
  whole: string;
}

export interface FeedUpdateRow {
  id: string;
  type: UpdateKind;
  title: string;
  detail: string;
  person: string;
  at: Date | null;
  /** An https link, or "". */
  link: string;
  /** A brief's file name without its ending, or "". */
  brief: string;
}

export interface Feed {
  updated: Date | null;
  portal: { submitted: number; checked: Date | null } | null;
  needs: FeedNeedRow[];
  updates: FeedUpdateRow[];
}

export interface FeedRead {
  /** null when the file is missing or cannot be read. */
  feed: Feed | null;
  /** "" when the feed was read, else one plain sentence. */
  problem: string;
}

export const FEED_MISSING = "No feed yet. Needs and updates are worked out from the autopilot's notes.";

const ID = /^[a-z0-9-]{3,48}$/;
/**
 * Ids HQ makes itself: its own needs ("engine-", "portal-", "call-") and the notes and ticks of the
 * control file ("n-1a2b3c", "d-1a2b3c"). A feed id may not take their place or be mistaken for one.
 */
const RESERVED = /^(?:(?:engine|portal|call)-|[nd]-[0-9a-f]{6}$)/;
const BRIEF_ID = /^[A-Za-z0-9_-]{1,64}$/;
const UPDATE_TYPES: readonly UpdateKind[] = ['reply', 'booked', 'changed', 'brief', 'sent', 'problem', 'info'];

/**
 * Characters that a person cannot see and a model can still read: control and format characters
 * (direction marks, zero-width characters, soft hyphens, the Unicode "tag" letters), private-use and
 * unassigned code points, variation selectors, and letters that draw as blank space.
 */
const UNSEEN = /[\p{C}\u034f\u115f\u1160\u17b4\u17b5\u2800\u3164\uffa0\ufe00-\ufe0f\u{e0100}-\u{e01ef}]/u;
const UNSEEN_RUN = new RegExp(`${UNSEEN.source}+`, 'gu');

/** Unseen characters out, white space made single. Not cut. */
function visible(value: string): string {
  return value.replace(UNSEEN_RUN, ' ').replace(/\s+/g, ' ').trim();
}

/** Unseen characters out, white space made single, cut at a word. */
export function cleanLine(value: unknown, max: number): string {
  if (typeof value !== 'string') return '';
  return clip(visible(value), max);
}

/**
 * True when the screen shows this text whole: it fits in `max` and holds nothing unseen. Ordinary
 * line breaks and tabs do not count as unseen: they show as a space.
 */
export function shownWhole(value: unknown, max: number): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value !== 'string') return false;
  if (UNSEEN.test(value.replace(/[\t\n\r]/g, ' '))) return false;
  return visible(value).length <= max;
}

/** True for text that holds characters a person cannot see. Ordinary line breaks and tabs do not count. */
export function hasUnseen(value: unknown): boolean {
  return typeof value === 'string' && UNSEEN.test(value.replace(/[\t\n\r]/g, ' '));
}

/** The link in its standard form when it is a real https address with no name or password in it, else "". */
export function cleanLink(value: unknown): string {
  if (typeof value !== 'string') return '';
  const text = value.trim();
  if (text.length === 0 || text.length > 2000 || /[\s\u0000-\u001f\u007f]/.test(text) || UNSEEN.test(text)) return '';
  try {
    const url = new URL(text);
    if (url.protocol !== 'https:' || url.hostname === '' || url.username !== '' || url.password !== '') return '';
    // Handed on in its standard form only, and only when that form is a plain web address: one
    // whose host every URL parser reads the same way (shared/sites.ts).
    const standard = url.toString();
    return plainHost(standard) !== null ? standard : '';
  } catch {
    return '';
  }
}

function stamp(value: unknown): Date | null {
  return typeof value === 'string' ? parseStamp(value) : null;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The value as JSON with the keys of every object in order: the same content always gives the same text. */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (isObject(value)) {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/**
 * True when some object in this JSON text names a key twice. A JSON reader keeps one of the two
 * and says nothing, so what HQ shows and what the autopilot reads in the same file could differ.
 * Call it on text that is valid JSON.
 */
export function repeatsKey(text: string): boolean {
  // One entry for each object or list that is open: the keys seen so far, or null for a list.
  const open: Array<Set<string> | null> = [];
  let keyNext = false;
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '"') {
      let end = i + 1;
      while (end < text.length && text[end] !== '"') end += text[end] === '\\' ? 2 : 1;
      const keys = open[open.length - 1];
      if (keys && keyNext) {
        let key: unknown;
        try {
          key = JSON.parse(text.slice(i, end + 1));
        } catch {
          return true; // not a string this reader understands: say so and offer no answer
        }
        if (typeof key !== 'string' || keys.has(key)) return true;
        keys.add(key);
        keyNext = false;
      }
      i = end + 1;
      continue;
    }
    if (ch === '{') {
      open.push(new Set());
      keyNext = true;
    } else if (ch === '[') {
      open.push(null);
      keyNext = false;
    } else if (ch === '}' || ch === ']') {
      open.pop();
      keyNext = false;
    } else if (ch === ',') {
      keyNext = open[open.length - 1] != null;
    }
    i += 1;
  }
  return false;
}

/** The fields of a need that HQ knows and shows. */
const NEED_FIELDS = new Set(['id', 'type', 'title', 'detail', 'since', 'link']);

/**
 * True when a question holds nothing but what HQ shows the founder: its title, its detail and its time. A
 * link, a field HQ does not know (the "yes" and "no" button labels of an older feed among them),
 * or a key written twice could mean more to the autopilot than the founder saw, so such a question gets no
 * Yes and No.
 */
function nothingHidden(item: Record<string, unknown>): boolean {
  if (!Object.keys(item).every((key) => NEED_FIELDS.has(key))) return false;
  return item.link === undefined || item.link === '';
}

export function parseFeed(text: string): Feed {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SourceError('it is not valid JSON');
  }
  if (!isObject(raw)) throw new SourceError('it is not a JSON object');
  if (raw.version !== 1) throw new SourceError('its version is not 1');
  if (!Array.isArray(raw.needs)) throw new SourceError('it has no list of needs');
  if (!Array.isArray(raw.updates)) throw new SourceError('it has no list of updates');

  // A need and an update may share an id: they are different lists. Two of one list may not.
  const idFor = (used: Set<string>, given: unknown, ...derive: string[]): string | null => {
    const id = typeof given === 'string' && ID.test(given) && !RESERVED.test(given) ? given : shortId(...derive);
    if (used.has(id)) return null;
    used.add(id);
    return id;
  };
  const needIds = new Set<string>();
  const updateIds = new Set<string>();

  // A key written twice anywhere in the file: no question in it is offered Yes and No.
  const repeated = repeatsKey(text);

  // The autopilot looks an answer up by the need's id. An id that two of its needs share, anywhere in
  // its list, names no single question: none of them is offered Yes and No.
  const idCount = new Map<string, number>();
  for (const item of raw.needs) {
    if (isObject(item) && typeof item.id === 'string') idCount.set(item.id, (idCount.get(item.id) ?? 0) + 1);
  }

  const needs: FeedNeedRow[] = [];
  for (const item of raw.needs) {
    if (needs.length >= MAX_FEED_NEEDS) break;
    if (!isObject(item)) continue;
    if (item.type !== 'decide' && item.type !== 'do') continue;
    const title = cleanLine(item.title, NEED_TITLE_MAX);
    if (title === '') continue;
    const since = stamp(item.since);
    const id = idFor(needIds, item.id, 'feed-need', item.type, title, String(item.since ?? ''));
    if (id === null) continue;
    needs.push({
      id,
      type: item.type,
      title,
      detail: cleanLine(item.detail, NEED_DETAIL_MAX),
      since,
      link: cleanLink(item.link),
      // The autopilot's own id is needed too: it looks the answer up by that id.
      answerable:
        item.type === 'decide' &&
        since !== null &&
        // HQ writes the time back to the minute, and the autopilot applies an answer only when it is
        // the time it wrote. A time with seconds or other text would never match and the click would
        // be lost, so such a question gets no buttons.
        typeof item.since === 'string' &&
        SINCE_TO_THE_MINUTE.test(item.since) &&
        id === item.id &&
        idCount.get(id) === 1 &&
        !repeated &&
        nothingHidden(item) &&
        shownWhole(item.title, NEED_TITLE_MAX) &&
        shownWhole(item.detail, NEED_DETAIL_MAX),
      unseen: hasUnseen(item.title) || hasUnseen(item.detail),
      whole: canonical(item),
    });
  }

  const updates: FeedUpdateRow[] = [];
  for (const item of raw.updates) {
    if (updates.length >= MAX_FEED_UPDATES) break;
    if (!isObject(item)) continue;
    const title = cleanLine(item.title, 90);
    if (title === '') continue;
    const type = UPDATE_TYPES.find((kind) => kind === item.type) ?? 'info';
    const id = idFor(updateIds, item.id, 'feed-update', title, String(item.at ?? ''));
    if (id === null) continue;
    updates.push({
      id,
      type,
      title,
      detail: cleanLine(item.detail, 220),
      person: cleanLine(item.person, 80),
      at: stamp(item.at),
      link: cleanLink(item.link),
      brief: typeof item.brief === 'string' && BRIEF_ID.test(item.brief) ? item.brief : '',
    });
  }

  let portal: Feed['portal'] = null;
  if (isObject(raw.portal)) {
    const n = raw.portal.submitted;
    if (typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 999) {
      portal = { submitted: n, checked: stamp(raw.portal.checked) };
    }
  }
  return { updated: stamp(raw.updated), portal, needs, updates };
}

/** The short reason shown in "cannot be read (…)". */
function reasonOf(error: unknown): string {
  if (error instanceof SourceError) {
    if (/larger than HQ reads/.test(error.plain)) return `it is larger than ${FEED_MAX_BYTES / 1024} KB`;
    if (/macOS did not let HQ read/.test(error.plain)) return 'macOS did not let HQ read it';
    if (/not a file|second name/.test(error.plain)) return 'it is not an ordinary file';
    return error.plain.replace(/\.$/, '');
  }
  return 'unknown error';
}

const cache = new Cache<FeedRead>();

export function readFeed(): FeedRead {
  return cache.get(signature([PATHS.feedFile]), (): FeedRead => {
    if (!exists(PATHS.feedFile)) return { feed: null, problem: FEED_MISSING };
    try {
      return { feed: parseFeed(readText(PATHS.feedFile, FEED_MAX_BYTES)), problem: '' };
    } catch (error) {
      return {
        feed: null,
        problem: `dashboard-feed.json cannot be read (${reasonOf(error)}). Showing the autopilot's notes instead.`,
      };
    }
  });
}
