// Quoted mail without ">" marks, as Outlook writes it. Nothing marks where the quoted mail ends, so Relay cannot show
// what stands under it. It can ask one thing: is there a line in it that is not one of the lines known to be quoted?
// Somebody who answers under, or between, the lines of the quote leaves such a line.

export const QUOTE_START = [
  /^On .{5,200}wrote:\s*$/i,
  /^-{2,}\s*Original Message\s*-{2,}\s*$/i,
  /^-{2,}\s*Forwarded message\s*-{2,}\s*$/i,
  /^_{10,}\s*$/,
  /^From:\s.+$/i, // Outlook's quoted header block
  /^في .{5,200}كتب.*:\s*$/,
];

/** The line the university puts on top of mail from outside. It is quoted back, and nobody answers with it. */
const BANNER = /^warning: this (?:e-?mail|message) (?:has been sent|originated|came) from outside/;

const HEADER = /^(from|sent|date|to|cc|bcc|subject|reply-to|importance|من|إلى|الى|التاريخ|تاريخ|الموضوع|المرسل|تم الإرسال|نسخة)\s*:/i;
/** The lines that follow "From:" in a real header block. */
const AFTER_FROM = /^(?:sent|date|to|subject|التاريخ|تاريخ|تم الإرسال|إلى|الى|الموضوع)\s*:/i;

/** A link that goes through Microsoft's check ("Safe Links"), as the link it stands for. */
function unwrapped(url: string): string {
  const inner = /[?&]url=([^&]+)/i.exec(url)?.[1];
  if (!inner) return url;
  try {
    return decodeURIComponent(inner);
  } catch {
    return url;
  }
}

/** A line as it compares: without quote marks and emphasis, and without what a mail program adds to links and quotes. */
function plain(line: string): string {
  return line
    .replace(/[\u200b-\u200f\u2060\ufeff]/g, '')
    // "text<https://…>" and "name@x<mailto:name@x>": the link written out behind what was shown.
    .replace(/<(?:https?:|mailto:)[^<>\s]*>/gi, ' ')
    .replace(/https:\/\/[a-z0-9.-]*safelinks\.protection\.outlook\.com\/[^\s<>]*/gi, unwrapped)
    .replace(/[\u2018\u2019\u201a\u2032]/g, "'")
    .replace(/[\u201c\u201d\u201e\u2033]/g, '"')
    .replace(/^(?:\s|>|\|)+/, '')
    .replace(/[\s\u00a0*_]+/g, ' ')
    .trim()
    .toLowerCase();
}

/** How many lines, from this one on, start a quoted mail. 0: this line starts none. */
function quoteStart(lines: string[], i: number): number {
  const line = lines[i] as string;
  if (/^from\s*:|^من\s*:/.test(line)) return lines.slice(i + 1, i + 5).some((l) => AFTER_FROM.test(l)) ? 1 : 0;
  // "On <date>, <name> wrote:" carries a date or an address. It can wrap onto a second line.
  if (/^on .{5,200}$/.test(line)) {
    if (line.endsWith('wrote:')) return /[\d@]/.test(line) ? 1 : 0;
    const next = lines[i + 1] ?? '';
    return next.endsWith('wrote:') && next.length < 120 && /[\d@]/.test(`${line} ${next}`) ? 2 : 0;
  }
  if (/^في .{5,200}كتب.*:$/.test(line) || /تمت كتابة ما يلي بواسطة/.test(line)) return 1;
  return /^-{2,} ?(?:original message|forwarded message) ?-{2,}$/.test(line) ? 1 : 0;
}

/**
 * The lines of a text without the heads of quoted mails. A head is the line that starts a quote and the header lines
 * directly under it, each once: "Date: never, stop writing" further down is something a person wrote.
 */
function bodyLines(text: string): string[] {
  const lines = text.replace(/\r\n?|[\u2028\u2029]/g, '\n').split('\n').map(plain);
  const out: string[] = [];
  let head: Set<string> | null = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] as string;
    // Lines Relay adds to a text it keeps.
    if (BANNER.test(line) || !line || /^\[(?:written under the quoted mail|cut: \d+ more characters)\]$/.test(line) || /^(?:[-=]{3,}|_{10,})$/.test(line)) {
      if (!line && head && head.size > 0) head = null;
      continue;
    }
    const field = HEADER.exec(line)?.[1];
    if (head && field && !head.has(field)) {
      head.add(field);
      continue;
    }
    const start = quoteStart(lines, i);
    if (start) {
      head = new Set(field ? [field] : []);
      i += start - 1;
      continue;
    }
    head = null;
    out.push(line);
  }
  return out;
}

/** A text that may be quoted: its words, where its lines begin and end, and how far the quote has used it. */
interface Known {
  words: string[];
  ends: Set<number>;
  at: number;
  /** A sign-off, which can stand there any number of times. */
  again: boolean;
}

function known(text: string, again = false): Known {
  const words: string[] = [];
  const ends = new Set<number>();
  for (const line of bodyLines(text)) {
    words.push(...line.split(' '));
    ends.add(words.length);
  }
  return { words, ends, at: 0, again };
}

/** Fewer words than this count only as the end of a line: a mail program wraps long lines, and "No" is no such piece. */
const SHORT = 6;

/**
 * Does the part that was cut hold a line that is not quoted from `own`, the texts that can stand in a quote there?
 * Words are compared whole, and each text is used up from its start to its end: what is left over is somebody's answer.
 */
export function linesOfOthers(cut: string, own: string[], signOff: string[] = []): boolean {
  const texts = [...own.map((t) => known(t)), ...signOff.map((t) => known(t, true))].filter((k) => k.words.length > 0);
  for (const line of bodyLines(cut)) {
    const words = line.split(' ');
    let found = false;
    for (const k of texts) {
      const end = k.at + words.length;
      if (!words.every((w, i) => k.words[k.at + i] === w)) continue;
      if (words.length < SHORT && !k.ends.has(end)) continue;
      // Every copy of the same text moves on together.
      k.at = k.again && end === k.words.length ? 0 : end;
      found = true;
    }
    if (!found) return true;
  }
  return false;
}
