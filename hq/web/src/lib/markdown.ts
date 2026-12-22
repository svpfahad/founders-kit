/**
 * Reads the markdown of Claude's replies into a tree. Pure: no DOM, no React, nothing is loaded.
 *
 * What comes out is only text and the names of a few shapes, so nothing in a reply can reach the
 * page as HTML: a "<script>" in it is a text node like any other.
 *
 * Every step is linear in the length of the text. There is no regular expression here that runs
 * over more than one short word or one line, none with nested repeats, and every stack that is
 * searched or that becomes nesting on the page has a fixed limit.
 *
 * `open` is for a reply that is still being written: what is unfinished at its end is closed or
 * held back, so that "**bo" is already bold, and half a link or half a table does not flash past.
 */

export type Inline =
  | { t: 'text'; v: string }
  | { t: 'code'; v: string }
  | { t: 'br' }
  | { t: 'strong'; c: Inline[] }
  | { t: 'em'; c: Inline[] }
  /** `url` is always http or https. `bare`: the reply showed the address itself, so there is no other text to show. */
  | { t: 'link'; url: string; bare: boolean; c: Inline[] }
  /** Never loaded. The screen shows the words and the address. */
  | { t: 'image'; alt: string; url: string };

export type Align = 'left' | 'center' | 'right' | null;

export type Block =
  | { t: 'heading'; level: number; c: Inline[] }
  | { t: 'para'; c: Inline[] }
  | { t: 'code'; lang: string; v: string }
  | { t: 'list'; ordered: boolean; start: number; items: Block[][] }
  | { t: 'quote'; c: Block[] }
  | { t: 'table'; align: Align[]; head: Inline[][]; rows: Inline[][][] }
  | { t: 'hr' };

/** A block at the top of the reply, with the text it was made from: the same text is the same block. */
export interface TopBlock {
  src: string;
  /** True for the last block of a reply that is still being written. */
  open: boolean;
  block: Block;
}

/** Lists and quotes inside each other: deeper ones are shown as plain lines. */
const MAX_NEST = 8;
/** Emphasis marks that can wait for their partner at one time. */
const MAX_MARKS = 24;
const MAX_URL = 4096;

/* ------------------------------------------------------------------ */
/* Blocks                                                              */
/* ------------------------------------------------------------------ */

export function parseMarkdown(text: string, opts: { open?: boolean } = {}): TopBlock[] {
  const open = opts.open === true;
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  if (open) holdBack(lines);
  const out: TopBlock[] = [];
  blocks(lines, 0, open, (block, from, to, last) => {
    out.push({ src: lines.slice(from, to).join('\n'), open: last, block });
  });
  return out;
}

const blank = (s: string): boolean => s.trim() === '';

/** Drops a last line that is only the first characters of something: "#", "-", "2.", "``", "|". */
function holdBack(lines: string[]): void {
  const last = (lines[lines.length - 1] ?? '').trim();
  if (last === '' || last.length > 4) return;
  if (/^[-*+_#>|`~]{1,3}$/.test(last) || /^\d{1,3}[.)]$/.test(last)) {
    // Three backticks or tildes are a whole fence, and may be the end of one.
    if (/^(?:```|~~~)$/.test(last)) return;
    lines.pop();
  }
}

/** Spaces at the start of a line, a tab counting up to the next stop of four. */
function indentOf(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    if (ch === 32) n += 1;
    else if (ch === 9) n += 4 - (n % 4);
    else break;
  }
  return n;
}

/** The line without its first `n` columns of space (fewer when it has fewer). */
function dedent(s: string, n: number): string {
  let col = 0;
  let i = 0;
  while (i < s.length && col < n) {
    const ch = s.charCodeAt(i);
    if (ch === 32) col += 1;
    else if (ch === 9) col += 4 - (col % 4);
    else break;
    i += 1;
  }
  return (col > n ? ' '.repeat(col - n) : '') + s.slice(i);
}

interface Fence {
  ch: string;
  n: number;
  info: string;
  indent: number;
}

function fenceAt(line: string): Fence | null {
  const s = line.trimStart();
  const ch = s[0];
  if (ch !== '`' && ch !== '~') return null;
  let n = 0;
  while (s[n] === ch) n += 1;
  if (n < 3) return null;
  const info = s.slice(n).trim();
  if (ch === '`' && info.includes('`')) return null;
  return { ch, n, info, indent: indentOf(line) };
}

function closesFence(line: string, f: Fence): boolean {
  const s = line.trim();
  if (s.length < f.n) return false;
  for (let i = 0; i < s.length; i++) if (s[i] !== f.ch) return false;
  return true;
}

function headingAt(line: string): { level: number; text: string } | null {
  const s = line.trim();
  let n = 0;
  while (n < 7 && s[n] === '#') n += 1;
  if (n === 0 || n > 6) return null;
  if (s.length > n && s[n] !== ' ' && s[n] !== '\t') return null;
  // A closing row of # is not part of the words.
  let end = s.length;
  while (end > n && s[end - 1] === '#') end -= 1;
  const text = end < s.length && (end === n || s[end - 1] === ' ') ? s.slice(n, end) : s.slice(n);
  return { level: n, text: text.trim() };
}

function isRule(line: string): boolean {
  let ch = '';
  let n = 0;
  for (let i = 0; i < line.length; i++) {
    const c = line[i] as string;
    if (c === ' ' || c === '\t') continue;
    if (c !== '-' && c !== '*' && c !== '_') return false;
    if (ch && c !== ch) return false;
    ch = c;
    n += 1;
  }
  return n >= 3;
}

interface Marker {
  ordered: boolean;
  ch: string;
  num: number;
  indent: number;
  /** Column where the words of the item start. */
  content: number;
  text: string;
}

function markerAt(line: string): Marker | null {
  const indent = indentOf(line);
  const s = line.trimStart();
  const first = s[0];
  let width = 0;
  let ordered = false;
  let ch = '';
  let num = 0;
  if (first === '-' || first === '*' || first === '+') {
    width = 1;
    ch = first;
  } else {
    while (width < 9 && s.charCodeAt(width) >= 48 && s.charCodeAt(width) <= 57) width += 1;
    if (width === 0) return null;
    ch = s[width] ?? '';
    if (ch !== '.' && ch !== ')') return null;
    num = Number(s.slice(0, width));
    width += 1;
    ordered = true;
  }
  const rest = s.slice(width);
  if (rest !== '' && rest[0] !== ' ' && rest[0] !== '\t') return null;
  const gap = rest.trim() === '' ? 1 : indentOf(rest);
  const pad = gap > 4 ? 1 : gap;
  return { ordered, ch, num, indent, content: indent + width + pad, text: dedent(rest, pad) };
}

const isQuote = (line: string): boolean => line.trimStart()[0] === '>';

/** True for a line that ends the paragraph before it. */
function startsBlock(line: string, nest: number): boolean {
  if (fenceAt(line) || headingAt(line) || isRule(line)) return true;
  if (nest >= MAX_NEST) return false;
  if (isQuote(line)) return true;
  const m = markerAt(line);
  return m !== null && m.text.trim() !== '' && (!m.ordered || m.num === 1);
}

/** The columns of the line under a table's head ("| --- | :-: |"), or null when it is not one. */
function delimiterRow(line: string): Align[] | null {
  if (!line.includes('-') || !line.includes('|')) return null;
  for (let i = 0; i < line.length; i++) if (!'|:- \t'.includes(line[i] as string)) return null;
  const out: Align[] = [];
  for (const cell of cells(line)) {
    if (!/^:?-+:?$/.test(cell)) return null;
    const l = cell.startsWith(':');
    const r = cell.endsWith(':');
    out.push(l && r ? 'center' : r ? 'right' : l ? 'left' : null);
  }
  return out;
}

/** The cells of one table line. "\|" is a bar inside a cell. */
function cells(line: string): string[] {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  const out: string[] = [];
  let from = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '\\') i += 1;
    else if (c === '|') {
      out.push(s.slice(from, i));
      from = i + 1;
    }
  }
  if (from < s.length) out.push(s.slice(from));
  return out.map((x) => x.trim().replaceAll('\\|', '|'));
}

type Emit = (block: Block, from: number, to: number, last: boolean) => void;

function nested(lines: string[], nest: number, open: boolean): Block[] {
  const out: Block[] = [];
  blocks(lines, nest, open, (b) => out.push(b));
  return out;
}

function blocks(lines: string[], nest: number, open: boolean, emit: Emit): void {
  let end = lines.length;
  while (end > 0 && blank(lines[end - 1] as string)) end -= 1;
  let i = 0;
  while (i < end) {
    const line = lines[i] as string;
    if (blank(line)) {
      i += 1;
      continue;
    }
    const from = i;

    const fence = fenceAt(line);
    if (fence) {
      i += 1;
      const body: string[] = [];
      let closed = false;
      while (i < end) {
        const l = lines[i] as string;
        i += 1;
        if (closesFence(l, fence)) {
          closed = true;
          break;
        }
        body.push(dedent(l, fence.indent));
      }
      const partial = open && !closed && i >= end;
      // The first backticks of the closing fence are not code.
      if (partial && /^[`~]{1,2}$/.test((body[body.length - 1] ?? '').trim())) body.pop();
      emit({ t: 'code', lang: fence.info.split(/\s/, 1)[0] ?? '', v: body.join('\n') }, from, i, open && i >= end);
      continue;
    }

    const head = headingAt(line);
    if (head) {
      i += 1;
      const last = open && i >= end;
      emit({ t: 'heading', level: head.level, c: parseInline(head.text, last) }, from, i, last);
      continue;
    }

    if (isRule(line)) {
      i += 1;
      emit({ t: 'hr' }, from, i, false);
      continue;
    }

    if (nest < MAX_NEST && isQuote(line)) {
      const body: string[] = [];
      while (i < end && isQuote(lines[i] as string)) {
        const s = (lines[i] as string).trimStart().slice(1);
        body.push(s[0] === ' ' ? s.slice(1) : s);
        i += 1;
      }
      const last = open && i >= end;
      emit({ t: 'quote', c: nested(body, nest + 1, last) }, from, i, last);
      continue;
    }

    const marker = nest < MAX_NEST ? markerAt(line) : null;
    if (marker) {
      i = list(lines, i, end, marker, nest, open, emit);
      continue;
    }

    const align = i + 1 < end && line.includes('|') ? delimiterRow(lines[i + 1] as string) : null;
    if (align) {
      const top = cells(line);
      if (top.length === align.length) {
        i += 2;
        const rows: string[][] = [];
        while (i < end && !blank(lines[i] as string) && (lines[i] as string).includes('|') && !fenceAt(lines[i] as string)) {
          rows.push(cells(lines[i] as string));
          i += 1;
        }
        const last = open && i >= end;
        emit(
          {
            t: 'table',
            align,
            head: top.map((c) => parseInline(c, false)),
            rows: rows.map((r, n) => r.map((c, k) => parseInline(c, last && n === rows.length - 1 && k === r.length - 1))),
          },
          from,
          i,
          last,
        );
        continue;
      }
    }

    // A paragraph: up to an empty line or a line that starts something else.
    const body: string[] = [line];
    i += 1;
    while (i < end) {
      const l = lines[i] as string;
      if (blank(l) || startsBlock(l, nest)) break;
      if (l.includes('|') && i + 1 < end && delimiterRow(lines[i + 1] as string)?.length === cells(l).length) break;
      body.push(l);
      i += 1;
    }
    const last = open && i >= end;
    if (last) {
      // The head of a table comes before the line that makes it one: wait for that line.
      if (body.length > 1 && isRowStart(body[body.length - 2]) && isRowStart(body[body.length - 1])) body.length -= 2;
      else if (isRowStart(body[body.length - 1])) body.length -= 1;
    }
    if (body.length > 0) emit({ t: 'para', c: parseInline(body.map((l) => l.trim()).join('\n'), last) }, from, i, last);
  }
}

const isRowStart = (line: string | undefined): boolean => line !== undefined && line.trimStart()[0] === '|';

function list(lines: string[], at: number, end: number, first: Marker, nest: number, open: boolean, emit: Emit): number {
  const items: string[][] = [];
  let i = at;
  let item: string[] = [];
  let content = first.content;
  let fence: Fence | null = null;
  // Empty lines belong to the item only when something of the item follows them.
  let empties = 0;
  const take = (s: string): void => {
    for (; empties > 0; empties -= 1) item.push('');
    item.push(s);
    if (fence) {
      if (closesFence(s, fence)) fence = null;
    } else fence = fenceAt(s);
  };

  while (i < end) {
    const line = lines[i] as string;
    if (i === at) {
      items.push(item);
      take(first.text);
      i += 1;
      continue;
    }
    if (blank(line)) {
      empties += 1;
      i += 1;
      continue;
    }
    const indent = indentOf(line);
    if (indent >= content) {
      take(dedent(line, content));
      i += 1;
      continue;
    }
    // Not under the item's words any more: an open fence in it ends here.
    fence = null;
    const m = isRule(line) ? null : markerAt(line);
    if (m) {
      // Two spaces under "1. " are one short of the item's words, and still meant as a list inside it.
      if (indent >= first.indent + 2) {
        take(dedent(line, indent));
        content = Math.min(content, indent);
        i += 1;
        continue;
      }
      if (m.ordered !== first.ordered || m.ch !== first.ch) break;
      empties = 0;
      item = [];
      items.push(item);
      content = m.content;
      take(m.text);
      i += 1;
      continue;
    }
    if (empties > 0 || startsBlock(line, nest)) break;
    // The rest of a sentence that was not indented.
    take(line.trimStart());
    i += 1;
  }
  const to = i - empties;
  const last = open && to >= end;
  emit(
    {
      t: 'list',
      ordered: first.ordered,
      start: first.num,
      items: items.map((x, n) => nested(x, nest + 1, last && n === items.length - 1)),
    },
    at,
    to,
    last,
  );
  return i;
}

/* ------------------------------------------------------------------ */
/* Inside a line                                                       */
/* ------------------------------------------------------------------ */

const SPACE = /\s/;
const PUNCT = /[\p{P}\p{S}]/u;
const ASCII_PUNCT = /[!-/:-@[-`{-~]/;
const WORD = /[\p{L}\p{N}_]/u;
/** Ends an address written in the text: spaces, brackets, quotes, Arabic punctuation, marks that turn text around. */
const URL_END = /[\s<>[\]"`|\\\u060c\u061b\u061f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/;

/** An emphasis mark that waits for its partner. Its text node holds the marks that are left. */
interface Mark {
  ch: string;
  at: number;
  node: { t: 'text'; v: string };
  both: boolean;
}

/** An opening "[" or "![". */
interface Bracket {
  at: number;
  image: boolean;
}

export function parseInline(source: string, open = false): Inline[] {
  let s = source;
  if (open) {
    // The first half of a closing mark, or a bracket with nothing in it yet.
    const cut = /(?:[*_`]{1,3}|!?\[|\\)$/.exec(s.slice(-4));
    if (cut) s = s.slice(0, s.length - cut[0].length);
  }
  const out: Inline[] = [];
  const marks: Mark[] = [];
  const brackets: Bracket[] = [];
  const ticks = s.includes('`') ? tickRuns(s) : null;
  let from = 0;
  let i = 0;

  const flush = (to: number): void => {
    if (to > from) out.push({ t: 'text', v: s.slice(from, to) });
  };
  /** Puts everything from `at` on inside one node. Marks and brackets in there have no partner any more. */
  const wrap = (at: number, make: (c: Inline[]) => Inline): void => {
    const inner = tidy(out.splice(at));
    out.push(make(inner));
    while (marks.length > 0 && (marks[marks.length - 1] as Mark).at >= at) marks.pop();
    while (brackets.length > 0 && (brackets[brackets.length - 1] as Bracket).at >= at) brackets.pop();
  };

  while (i < s.length) {
    const c = s[i] as string;

    if (c === '\\') {
      const next = s[i + 1];
      if (next !== undefined && (next === '\n' || ASCII_PUNCT.test(next))) {
        flush(i);
        if (next === '\n') out.push({ t: 'br' });
        else out.push({ t: 'text', v: next });
        i += 2;
        from = i;
        continue;
      }
      i += 1;
      continue;
    }

    if (c === '\n') {
      flush(i);
      out.push({ t: 'br' });
      i += 1;
      from = i;
      continue;
    }

    if (c === '`' && ticks) {
      let n = 1;
      while (s[i + n] === '`') n += 1;
      const close = ticks.next(n, i + n);
      if (close < 0 && !(open && n < 3)) {
        i += n;
        continue;
      }
      flush(i);
      const body = s.slice(i + n, close < 0 ? s.length : close).replaceAll('\n', ' ');
      const padded = body.length > 2 && body.startsWith(' ') && body.endsWith(' ') && body.trim() !== '';
      out.push({ t: 'code', v: padded ? body.slice(1, -1) : body });
      i = close < 0 ? s.length : close + n;
      from = i;
      continue;
    }

    if (c === '*' || c === '_') {
      let n = 1;
      while (s[i + n] === c) n += 1;
      if (n > 3) {
        i += n;
        continue;
      }
      const before = i === 0 ? ' ' : (s[i - 1] as string);
      const after = s[i + n] ?? ' ';
      const spaceB = SPACE.test(before);
      const spaceA = SPACE.test(after);
      const punctB = PUNCT.test(before);
      const punctA = PUNCT.test(after);
      const left = !spaceA && (!punctA || spaceB || punctB);
      const right = !spaceB && (!punctB || spaceA || punctA);
      const canOpen = c === '*' ? left : left && (!right || punctB);
      const canClose = c === '*' ? right : right && (!left || punctA);
      if (!canOpen && !canClose) {
        i += n;
        continue;
      }
      flush(i);
      let rest = n;
      if (canClose) {
        while (rest > 0) {
          const k = partner(marks, c, rest, canOpen);
          if (k < 0) break;
          const m = marks[k] as Mark;
          const use = rest >= 2 && m.node.v.length >= 2 ? 2 : 1;
          m.node.v = m.node.v.slice(use);
          const left2 = m.node.v.length > 0;
          marks.length = left2 ? k + 1 : k;
          // `m` itself sits just before the nodes that go inside, so it stays when it has marks left.
          wrap(m.at + 1, (x) => ({ t: use === 2 ? 'strong' : 'em', c: x }));
          rest -= use;
        }
      }
      if (rest > 0) {
        const node = { t: 'text' as const, v: c.repeat(rest) };
        out.push(node);
        if (canOpen) {
          if (marks.length >= MAX_MARKS) marks.shift();
          marks.push({ ch: c, at: out.length - 1, node, both: canClose });
        }
      }
      i += n;
      from = i;
      continue;
    }

    if (c === '[' || (c === '!' && s[i + 1] === '[')) {
      flush(i);
      const image = c === '!';
      brackets.push({ at: out.length, image });
      out.push({ t: 'text', v: image ? '![' : '[' });
      i += image ? 2 : 1;
      from = i;
      continue;
    }

    if (c === ']' && brackets.length > 0) {
      const b = brackets.pop() as Bracket;
      const dest = s[i + 1] === '(' ? destination(s, i + 2) : null;
      const unfinished = open && (i + 1 === s.length || dest === 'cut');
      if (dest !== null && dest !== 'cut') {
        flush(i);
        out.splice(b.at, 1, { t: 'text', v: '' });
        const url = dest.url;
        if (b.image) wrap(b.at, (x) => ({ t: 'image', alt: plainText(x), url }));
        else {
          const web = isWeb(url);
          wrap(b.at, (x) => {
            const label = unlink(x);
            const words = plainText(label).trim();
            if (!web) return { t: 'text', v: words === '' || words === url ? url : `${words} (${url})` };
            return { t: 'link', url, bare: words === '' || sameAddress(words, url), c: label };
          });
          // A link holds no other link: the brackets still open around it are plain text.
          brackets.length = 0;
        }
        i = dest.end;
        from = i;
        continue;
      }
      if (unfinished) {
        flush(i);
        out.splice(b.at, 1, { t: 'text', v: '' });
        i = s.length;
        from = i;
        continue;
      }
      i += 1;
      continue;
    }

    if (c === 'h' && (s.startsWith('http://', i) || s.startsWith('https://', i)) && (i === 0 || !WORD.test(s[i - 1] as string))) {
      const end = addressEnd(s, i);
      const url = s.slice(i, end);
      if (isWeb(url)) {
        const angled = s[i - 1] === '<' && s[end] === '>' && i - 1 >= from;
        flush(angled ? i - 1 : i);
        // While it is still being written the address is not whole, so it is no link yet.
        if (open && end === s.length) out.push({ t: 'text', v: url });
        else out.push({ t: 'link', url, bare: true, c: [{ t: 'text', v: url }] });
        i = angled ? end + 1 : end;
        from = i;
        continue;
      }
      i = Math.max(end, i + 1);
      continue;
    }

    i += 1;
  }
  flush(s.length);

  if (open) {
    // A "[" that is still open is most likely the start of a link.
    const b = brackets[brackets.length - 1];
    if (b) (out[b.at] as { v: string }).v = '';
    while (marks.length > 0) {
      const m = marks.pop() as Mark;
      const n = m.node.v.length;
      if (m.at === out.length - 1) {
        m.node.v = '';
        continue;
      }
      m.node.v = '';
      if (n !== 2) wrap(m.at + 1, (x) => ({ t: 'em', c: x }));
      if (n >= 2) wrap(m.at + 1, (x) => ({ t: 'strong', c: x }));
    }
  }
  return tidy(out);
}

/** The nearest mark this one can close, looking back over a fixed number of them. -1 when there is none. */
function partner(marks: Mark[], ch: string, n: number, both: boolean): number {
  for (let k = marks.length - 1; k >= 0; k--) {
    const m = marks[k] as Mark;
    if (m.ch !== ch) continue;
    const len = m.node.v.length;
    // The rule of three: in "**a*b**" the single star does not close half of the double one.
    if ((m.both || both) && (len + n) % 3 === 0 && !(len % 3 === 0 && n % 3 === 0)) continue;
    return k;
  }
  return -1;
}

/** Every run of backticks, by length, so that finding the closing one never scans the text again. */
function tickRuns(s: string): { next: (n: number, after: number) => number } {
  const byLength = new Map<number, { at: number[]; next: number }>();
  for (let i = s.indexOf('`'); i >= 0; i = s.indexOf('`', i)) {
    const start = i;
    while (s[i] === '`') i += 1;
    const n = i - start;
    const runs = byLength.get(n);
    if (runs) runs.at.push(start);
    else byLength.set(n, { at: [start], next: 0 });
  }
  return {
    // Asked with rising positions only, so each run is passed once.
    next: (n, after) => {
      const runs = byLength.get(n);
      if (!runs) return -1;
      while (runs.next < runs.at.length && (runs.at[runs.next] as number) < after) runs.next += 1;
      return runs.at[runs.next] ?? -1;
    },
  };
}

/** Reads `url "title")` from `at`. null: not a link. 'cut': the text ended before the ")". */
function destination(s: string, at: number): { url: string; end: number } | 'cut' | null {
  let i = at;
  while (s[i] === ' ') i += 1;
  let url = '';
  const stop = i + MAX_URL;
  if (s[i] === '<') {
    const start = i + 1;
    i = start;
    while (i < s.length && i < stop && s[i] !== '>' && s[i] !== '<' && s[i] !== '\n') i += 1;
    if (i >= s.length) return 'cut';
    if (s[i] !== '>') return null;
    url = s.slice(start, i);
    i += 1;
  } else {
    const start = i;
    let depth = 0;
    while (i < s.length) {
      const c = s[i] as string;
      if (SPACE.test(c)) break;
      if (c === '(') {
        depth += 1;
        if (depth > 16) return null;
      } else if (c === ')') {
        if (depth === 0) break;
        depth -= 1;
      }
      i += 1;
      if (i >= stop) return null;
    }
    if (i >= s.length) return 'cut';
    url = s.slice(start, i);
  }
  while (s[i] === ' ' || s[i] === '\n') i += 1;
  const quote = s[i];
  if (quote === '"' || quote === "'") {
    i += 1;
    const limit = i + MAX_URL;
    while (i < s.length && i < limit && s[i] !== quote) i += 1;
    if (i >= s.length) return 'cut';
    if (s[i] !== quote) return null;
    i += 1;
    while (s[i] === ' ') i += 1;
  }
  if (i >= s.length) return 'cut';
  return s[i] === ')' ? { url, end: i + 1 } : null;
}

/** Where an address written in the text ends, without the full stop or bracket of the sentence around it. */
function addressEnd(s: string, at: number): number {
  let end = at;
  let opened = 0;
  let closed = 0;
  while (end < s.length && !URL_END.test(s[end] as string)) {
    if (s[end] === '(') opened += 1;
    else if (s[end] === ')') closed += 1;
    end += 1;
  }
  while (end > at) {
    const c = s[end - 1] as string;
    if (c === ')' && closed > opened) closed -= 1;
    else if (!".,;:!?'*_~".includes(c)) break;
    end -= 1;
  }
  return end;
}

/** http or https, and written plainly enough for a URL parser to read. */
function isWeb(url: string): boolean {
  if (url.length > MAX_URL || !/^https?:\/\/[^\s/]/i.test(url)) return false;
  try {
    const u = new URL(url);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

/** True when the words of a link are its address, with or without "https://" and the last "/". */
function sameAddress(words: string, url: string): boolean {
  const strip = (x: string): string => x.replace(/^https?:\/\//i, '').replace(/\/$/, '');
  return words === url || (url.startsWith('https:') && !words.startsWith('http:') && strip(words) === strip(url));
}

/** The words of a piece of text, without its shapes. */
export function plainText(nodes: Inline[]): string {
  let out = '';
  for (const n of nodes) {
    if (n.t === 'text' || n.t === 'code') out += n.v;
    else if (n.t === 'br') out += ' ';
    else if (n.t === 'image') out += n.alt;
    else out += plainText(n.c);
  }
  return out;
}

/** The same nodes without the links in them, for the words of a link. */
function unlink(nodes: Inline[]): Inline[] {
  return tidy(
    nodes.flatMap((n): Inline[] => {
      if (n.t === 'link') return unlink(n.c);
      if (n.t === 'strong' || n.t === 'em') return [{ t: n.t, c: unlink(n.c) }];
      return [n];
    }),
  );
}

/** Joins text that sits side by side and drops empty text. */
function tidy(nodes: Inline[]): Inline[] {
  const out: Inline[] = [];
  let run: string[] = [];
  const end = (): void => {
    if (run.length > 0) out.push({ t: 'text', v: run.join('') });
    run = [];
  };
  for (const n of nodes) {
    if (n.t === 'text') {
      if (n.v !== '') run.push(n.v);
    } else {
      end();
      out.push(n);
    }
  }
  end();
  return out;
}
