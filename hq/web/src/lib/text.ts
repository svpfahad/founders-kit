/**
 * Text the founder decides on, with nothing hidden in it. A command can carry characters that draw nothing
 * or that turn the text around them, so that it reads as something else than what runs. Each of
 * those is written out by its code: "⟨U+202E⟩", as the server does. Line ends and tabs stay as they are, and so do the
 * joiners that Arabic and emoji are written with.
 */
const HIDDEN = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u061c\u115f\u1160\u180e\u200b\u200e\u200f\u2028\u2029\u202a-\u202e\u2060-\u2069\u3164\ufeff\uffa0\u{e0000}-\u{e007f}]/gu;

export function visible(text: string): string {
  return text
    .replaceAll('\r\n', '\n')
    .replace(HIDDEN, (c) => `⟨U+${(c.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}⟩`);
}

/** What stays in the message box after `sent` was taken: nothing, or what was typed behind it meanwhile. */
export function restAfter(now: string, sent: string): string {
  if (now === sent) return '';
  return now.startsWith(sent) ? now.slice(sent.length).trimStart() : now;
}
