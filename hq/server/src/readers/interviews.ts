/** Interview progress from interview-tracker.csv: one slot for each interview the programme asks for, each empty, booked, held, witnessed or submitted. */
import type { InterviewProgress, SlotState } from '../../../shared/types.ts';
import { PATHS, STAGE02 } from '../config.ts';
import { Cache, readText, signature, SourceError } from '../lib/files.ts';
import { missingColumns, parseCsv } from '../lib/csv.ts';
import { daysBetween, isoOrNull, riyadhClock, riyadhDate } from '../lib/time.ts';
import type { Call } from '../../../shared/types.ts';
import { lastName, mentions, nameWords } from './calendar.ts';
import { plainName } from '../lib/text.ts';

export interface InterviewSlot {
  no: string;
  state: SlotState;
  name: string;
  organisation: string;
  /** "YYYY-MM-DD" or "". */
  date: string;
  /** What the tracker says in its "submitted" column, for the portal reminder. */
  portalNote: string;
  /** True when that column says "draft (...)": the draft is in the portal and waits for the founder's Submit. */
  draft: boolean;
  /** The row's notes: they say how the call was booked ("booked via email …"). */
  notes: string;
  /** "09:00" (Riyadh) when the slot counts as held because today's call has ended, else "". */
  calledAt: string;
  /**
   * True when the row says, in the form the autopilot writes, that the call is not recorded and
   * names the programme witness who joins instead. Such an interview needs no confirmation form and no
   * portal form, so once it is held it is "witnessed", and HQ never asks
   * the founder to submit it.
   */
  witness: boolean;
  /**
   * True when the row mentions a witness or no recording but not in that form. HQ cannot tell what
   * it means, so it takes neither side: before the call it tells the founder to ask before recording, and
   * after the call the interview is "held" like any other and is still asked for.
   */
  witnessUnsure: boolean;
  /**
   * True when the notes say in the autopilot's own words that the person said no to recording and
   * that nobody is named as witness, and nothing in them says that they agreed after all. HQ then
   * never tells the founder to ask again.
   */
  saidNo: boolean;
  /**
   * True when the notes say that the recording of this call is not used: the person said no during the
   * call, or nobody has found a yes yet. The autopilot then submits nothing, and neither should the
   * founder: HQ does not ask for that interview's portal form.
   */
  recordingBarred: boolean;
  /**
   * True when the person answered the questions in writing (`format` starts with "written"). There was
   * no call and none is coming, so the interview is held as soon as its row is there.
   */
  written: boolean;
  /** The row's address cell as written, or "". */
  email: string;
  /** True when the row says that the confirmation form went to the person ("sent 5 Jan …", "signed …"). */
  formSent: boolean;
  /**
   * True when a cell of the row shows that the call took place: something else than a no in the portal column
   * or about the form, or a recording or transcript named in audio_file. The autopilot refuses "Didn't come" then.
   */
  tookPlace: boolean;
}

export interface Interviews {
  progress: InterviewProgress;
  slots: InterviewSlot[];
}

const COLUMNS = ['no', 'customer_name_or_code', 'interview_date', 'submitted_in_portal'] as const;

const WRITTEN = /^\s*written\b/i;

/** What the autopilot writes after such a call. It takes the words out again when the founder's note says that the person agreed. */
const RECORDING_BARRED = /\bdeclined recording during the call\b|\brecording not used\b/i;
/** The programme counts the call without its recording: it is submitted from the founder's own notes. */
const COUNTS_WITHOUT = /\bthe programme accepts it\b/i;
/** What the autopilot writes, word for word, when somebody says no before the call and no witness is set up. */
const DECLINED = /(?<!\b(?:if|unless|whether)\s)\b(?:they|she|he)\s+declined\s+recording,\s+no\s+witness\s+yet\b/i;
export const countsWithoutRecording = (notes: string): boolean => COUNTS_WITHOUT.test(notes);
/** The notes speak of what was said about recording during the call, or after it: the call took place. */
export const recordingAfterCall = (notes: string): boolean => RECORDING_BARRED.test(notes);

/**
 * The autopilot's mark for a call that is not recorded. It is the whole audio_file cell:
 * "no recording (she declined), programme witness: <name>". Between "no recording" and the witness only
 * a bracket that says who declined may stand, in one of the fixed wordings below, so no bracket
 * can say that a recording exists after all. After the name only "(programme)" may follow.
 *
 * The autopilot may also write the mark into the notes and leave audio_file empty.
 * HQ does not take it from there: the notes are a running log, and a later line can take the mark
 * back in words HQ cannot read ("recording is fine after all"). Such a row makes HQ ask, and HQ's step
 * in the autopilot's instructions has the autopilot keep the cell right.
 */
const WHO = String.raw`(?:(?:she|he|they|(?:the\s+)?(?:interviewee|guest|person|participant))\s+)?`;
const SAID_NO = String.raw`(?:(?:declined|refused)(?:\s+(?:the\s+)?recording|\s+to\s+be\s+recorded)?|said\s+no(?:\s+to\s+(?:the\s+)?recording)?|asked\s+not\s+to\s+be\s+recorded|did\s+not\s+(?:consent|agree)|no\s+consent)`;
const MARK = new RegExp(
  String.raw`^(?:no[ -]?recording|not[ -]recorded)(?:\s*\(${WHO}${SAID_NO}\))?\s*[.,;:–—-]?\s*(?:programme\s+)?witness\s*:\s*(\S.{0,79}?)(?:\s*\(programme\))?\s*\.?$`,
  'iu',
);
/**
 * No mark is longer than MARK_MAX, and no name is read further than NAME_MAX. Every other cell is
 * read whole, in one pass, so a huge cell costs time in step with its length and no more.
 */
const MARK_MAX = 160;
const NAME_MAX = 200;
/** Notes longer than this are not read for what they say about recording, and such a row is never 'named'. */
const NOTES_MAX = 20_000;
const AUDIO_FILE = /\.(?:m4a|m4b|m4v|mp3|mp4|mpg|mpeg|mpga|wav|aac|aif|aiff|ogg|oga|opus|flac|webm|weba|mov|mkv|mka|avi|wmv|caf|amr|3gp|wma)\b/i;

/** A bare address, such as "name@studio.mov": its ending is a domain, not a file's. */
const BARE_ADDRESS = /^[^@/]+@[^@/]+$/;

/** A recording's file name stands somewhere in the text. */
function namesAudioFile(text: string): boolean {
  return text.split(/[\s,;()<>"']+/).some((piece) => AUDIO_FILE.test(piece) && !BARE_ADDRESS.test(piece));
}
/** In a status cell of the row: a recording, a transcript or an upload is spoken of. */
const A_RECORDING_EXISTS = /\b(?:transcript\w*|upload\w*|record\w*)\b/i;
/**
 * Ways to say that nothing was recorded. The words must stand side by side: in "no, recording
 * exists" and "no - recording to follow" the "no" is the cell's answer, not part of the phrase.
 */
const SAYS_NO_RECORDING =
  /\b(?:no[ -]?recordings?|unrecorded|(?:not|never|nothing)[ -]+(?:(?:was|is|are|were|been|be|to\s+be)\s+)?recorded|without\s+(?:a\s+|any\s+)?recording)\b/gi;
/**
 * Words in the free notes that say a recording exists after all, or that the "no" was taken back:
 * "was recorded", "<name> recorded it", "call recorded with his consent", "agreed to be recorded",
 * "audio is in the Drive folder", "audio: <link>", "witness uninvited". A plain word about
 * recording ("recording consent asked", "recording was declined", "do not record") is not one.
 * This is a net with holes: a log can say the same in many other ways. What holds is the cell,
 * which HQ's step has the autopilot clear as soon as a call is recorded or the person agrees.
 */
const SAYS_RECORDED = new RegExp(
  [
    String.raw`\b(?:was|were|is|got|(?:has|have|had)\s+been|will\s+be)\s+recorded\b`,
    String.raw`\b(?:call|interview|meeting|session|it)\s+recorded\b`,
    String.raw`\brecorded\s+(?:after\s+all|anyway|in\s+the\s+end|it|the\s+(?:call|interview|meeting|session)|with)\b`,
    String.raw`\band\s+recorded\b`,
    String.raw`\b(?:agreed|agrees|consented|consents)\s+to\s+(?:be(?:ing)?\s+recorded|(?:the\s+|a\s+)?recording)\b`,
    String.raw`(?<!\bnot\s)\b(?:fine|ok|okay|happy)\s+(?:with|to)\s+(?:the\s+|a\s+)?record(?:ing)?\b`,
    String.raw`\bwith\s+(?:his|her|their)\s+(?:consent|permission)\b`,
    String.raw`\b(?:he|she|they)\s+(?:has\s+|have\s+)?(?:now\s+)?consented\b`,
    String.raw`(?<!\bno\s)\bconsent\s+(?:given|granted|received)\b`,
    String.raw`\b(?:audio|recording)\s+(?:is|was)\s+(?:in|on|at|saved|uploaded|stored|attached|available|here)\b`,
    String.raw`\b(?:audio|recording)\s+(?:saved|uploaded|stored|attached|file|link)\b`,
    String.raw`\b(?:audio|recording)\s*[:=]\s*(?:https?:|www\.|\S{1,300}\/\S)`,
    // The witness was taken off again, or a line says to disregard the mark.
    String.raw`\bwitness\b[^.;|\n]{0,30}\b(?:uninvited|removed|withdrawn)\b`,
    String.raw`\b(?:uninvited|removed|withdrew)\b[^.;|\n]{0,30}\bwitness\b`,
    String.raw`\bignore\b[^.;|\n]{0,40}\bmark\b`,
  ].join('|'),
  'i',
);
/**
 * Words in the free notes that say the person does not want the call recorded, or that a witness
 * joins: the autopilot's mark written there, "he declined recording", "do not record". "No
 * recording found for the last call" and "recording consent asked" are not of that kind.
 */
const NOTE_SIGN = new RegExp(
  [
    String.raw`\bwitness\s*:`,
    String.raw`\bprogram(?:me)?\s+witness\b`,
    String.raw`\b(?:do\s+not|don['’]?t)\s+record\b`,
    String.raw`\b(?:declined|declines|refused|refuses)\b[^,;.]{0,30}\brecord`,
    String.raw`\brecord\w*[^,;.]{0,30}\b(?:declined|refused)\b`,
    String.raw`\bnot\s+to\s+be\s+recorded\b`,
    String.raw`(?:\bnot|n['’]t)\s+(?:want|wish|like|agree)\b[^,;.]{0,30}\brecord`,
    String.raw`\b(?:prefers?|wants?|asked\s+for|requested)\s+no[ -]?recording\b`,
    String.raw`\bno[ -]?recording\s*(?:[,;:(.–—-]|$)`,
  ].join('|'),
  'i',
);
/** A confirmation cell that says no form was signed or sent: empty, a dash, or words that start with "no", "not", "none" or "n/a". */
const SAYS_NO_FORM = /^\s*(?:$|(?:no|not|none|n\/a|na)\b|[-–—]+\s*$)/i;
/** A confirmation cell that says the form went out: "sent 5 Jan (Gmail to …)", "sent unsigned 5 Jan (LinkedIn)", "signed 6 Jan". */
/** "draft (portal slot 05; filled 2027-01-05 14:00)": filled in the portal and not submitted. */
const SAYS_DRAFT = /^\s*draft\s*\(/i;
const SAYS_FORM_SENT = /^\s*(?:yes|sent|emailed|signed)\b/i;
const NAME_ONLY = /^\p{L}[\p{L}\p{M}.'’-]*(?:\s+\p{L}[\p{L}\p{M}.'’-]*){0,4}$/u;
/** Words that stand where a witness's name would, and are not one. */
const NO_ONE = new Set([
  ...['no', 'not', 'none', 'never', 'nobody', 'na', 'tbc', 'tbd', 'tba', 'pending', 'unknown', 'unconfirmed', 'declined', 'refused'],
  ...['unavailable', 'absent', 'cancelled', 'canceled', 'missing', 'needed', 'required', 'awaiting', 'waiting', 'maybe', 'asked', 'later'],
  // Words that run on after a name and say something else: "Sam Okoye Recorded Anyway".
  ...['record', 'records', 'recorded', 'recording', 'anyway', 'agreed', 'agrees', 'consent', 'consented', 'yes', 'ok', 'okay', 'call', 'calls'],
  ...['upload', 'uploaded', 'transcript', 'audio', 'video', 'file', 'link', 'saved', 'instead', 'now', 'then', 'but', 'and', 'though', 'however'],
  ...['except', 'unless', 'until', 'done', 'moved', 'postponed', 'rescheduled', 'guest', 'added', 'invited', 'joined', 'joins', 'present', 'attended'],
]);

/**
 * True when the text after "witness:" is a person's name and nothing more: letters, with a dot
 * only after a title or an initial, every word starting the way names do, and no word that says
 * something else. "Sam Okoye. Call recorded" and "Sam Okoye recorded it" are not names.
 */
function isWitnessName(text: string): boolean {
  const name = text.trim();
  return (
    NAME_ONLY.test(name) &&
    plainName(name) !== null &&
    !name.split(/\s+/).some((word) => NO_ONE.has(word.replace(/[^\p{L}]/gu, '').toLowerCase()))
  );
}

const SOME_SIGN = /\bwitness|\b(?:no[ -]?recording|not[ -]recorded|unrecorded)\b|\bdeclined\b[^,;.]{0,30}\brecord|\brecord\w*[^,;.]{0,30}\bdeclined\b/i;

/**
 * What the row says about recording.
 *   'named'  the audio_file cell is the autopilot's mark and nothing else, it names a witness, and
 *            nothing in the row says the call was recorded after all: no recording's file name in
 *            any cell (the notes included), both confirmation cells empty or saying no ("no", "not
 *            needed", "n/a"), no status cell that speaks of a recording, a transcript or an upload,
 *            and no notes that say it was recorded after all. Only this takes the interview out of
 *            the portal count, so a recorded interview is never hidden by a stray word.
 *   'unsure' the row mentions a witness or no recording in any other way: in the audio or status
 *            cells, or in the notes (the mark written there, "he declined recording").
 *   'none'   nothing of the kind.
 * The free notes quote emails and old runs, so they never make a row 'named', not even with the
 * mark written in them. They are read for a recording's file name, for words that say a recording
 * exists, and for a plain "no" to recording. Notes too long to read make the row 'unsure'.
 */
export function witnessOf(row: Record<string, string | undefined>): 'named' | 'unsure' | 'none' {
  const audio = (row.audio_file ?? '').trim();
  const signed = row.confirmation_form_signed ?? '';
  const emailed = row.confirmation_emailed ?? '';
  const status = [signed, emailed, row.submitted_in_portal ?? ''];
  const notes = row.notes ?? '';
  const name = audio.length <= MARK_MAX ? MARK.exec(audio)?.[1] : undefined;
  const named =
    name !== undefined &&
    isWitnessName(name) &&
    !Object.values(row).some((value) => typeof value === 'string' && namesAudioFile(value)) &&
    SAYS_NO_FORM.test(signed) &&
    SAYS_NO_FORM.test(emailed) &&
    !status.some((text) => A_RECORDING_EXISTS.test(text.replace(SAYS_NO_RECORDING, ' '))) &&
    notes.length <= NOTES_MAX &&
    !SAYS_RECORDED.test(notes.replace(SAYS_NO_RECORDING, ' '));
  if (named) return 'named';
  if (notes.length > NOTES_MAX) return 'unsure';
  return [audio, ...status].some((text) => SOME_SIGN.test(text)) || NOTE_SIGN.test(notes) ? 'unsure' : 'none';
}

/** A word behind the no that may be a later yes: then HQ cannot tell. */
const MAYBE_YES = /\b(?:yes|agree[sd]?|consent\w*|fine|ok|okay|happy|changed)\b/i;

/** The person said no to recording, in the autopilot's words, and nothing after it looks like a yes. */
function saysNo(notes: string): boolean {
  const no = notes.length <= NOTES_MAX ? DECLINED.exec(notes) : null;
  if (!no || SAYS_RECORDED.test(notes.replace(SAYS_NO_RECORDING, ' '))) return false;
  return !MAYBE_YES.test(notes.slice(no.index + no[0].length));
}

/** See InterviewSlot.tookPlace. The mark for a call that is not recorded is no recording. */
function showsTheCall(row: Record<string, string | undefined>): boolean {
  const audio = row.audio_file ?? '';
  const named = !SAYS_NO_FORM.test(audio) && !SOME_SIGN.test(audio);
  return named || !SAYS_NO_FORM.test(row.submitted_in_portal ?? '') || !SAYS_NO_FORM.test(row.confirmation_emailed ?? '') || SAYS_FORM_SENT.test(row.confirmation_form_signed ?? '');
}

export function parseInterviews(text: string, now: Date): Interviews {
  const table = parseCsv(text);
  const missing = missingColumns(table, COLUMNS);
  if (missing.length > 0) {
    throw new SourceError(
      `interview-tracker.csv has no "${missing.join('", "')}" column. HQ expects: ${COLUMNS.join(', ')}.`,
    );
  }
  const today = riyadhDate(now);
  const slots: InterviewSlot[] = table.rows
    .filter((row) => (row.no ?? '') !== '')
    .map((row) => {
      const name = row.customer_name_or_code ?? '';
      const date = /^\d{4}-\d{2}-\d{2}/.exec(row.interview_date ?? '')?.[0] ?? '';
      const portal = row.submitted_in_portal ?? '';
      const marked = witnessOf(row);
      const witness = marked === 'named';
      const written = WRITTEN.test(row.format ?? '');
      let state: SlotState = 'empty';
      // Only an answer that starts with "yes" counts: "filled in … NOT submitted" does not.
      if (/^\s*yes\b/i.test(portal)) state = 'submitted';
      else if (name !== '' && date !== '' && (date < today || (written && date === today))) state = witness ? 'witnessed' : 'held';
      else if (name !== '' && date !== '') state = 'booked';
      return {
        no: row.no as string,
        state,
        name,
        organisation: row.organisation ?? '',
        date,
        portalNote: portal,
        draft: SAYS_DRAFT.test(portal),
        notes: row.notes ?? '',
        calledAt: '',
        witness,
        witnessUnsure: marked === 'unsure',
        saidNo: saysNo(row.notes ?? ''),
        recordingBarred: RECORDING_BARRED.test(row.notes ?? '') && !countsWithoutRecording(row.notes ?? ''),
        written,
        email: (row.official_email ?? '').trim(),
        formSent: SAYS_FORM_SENT.test(row.confirmation_emailed ?? '') || SAYS_FORM_SENT.test(row.confirmation_form_signed ?? ''),
        tookPlace: showsTheCall(row),
      };
    });

  const tally = (state: SlotState): number => slots.filter((slot) => slot.state === state).length;
  const target = Math.max(STAGE02.target, 1);
  const submitted = tally('submitted');
  const witnessed = tally('witnessed');
  const held = tally('held');
  const booked = tally('booked');
  const daysLeft = daysBetween(today, STAGE02.dueDate);
  const stillToHold = Math.max(0, target - submitted - witnessed - held);
  const progress: InterviewProgress = {
    target,
    submitted,
    witnessed,
    held,
    booked,
    toBook: Math.max(0, target - submitted - witnessed - held - booked),
    dueDate: STAGE02.dueDate,
    daysLeft,
    perDay: Math.round((stillToHold / Math.max(1, daysLeft)) * 10) / 10,
    slots: slots.map(({ no, state, name }) => ({ no, state, name })),
    portal: null,
  };
  return { progress, slots };
}

const cache = new Cache<Interviews>();

export function readInterviews(now: Date): Interviews {
  return cache.get(`${signature([PATHS.tracker])}|${riyadhDate(now)}`, () =>
    parseInterviews(readText(PATHS.tracker), now),
  );
}

/** A progress block for when the tracker cannot be read: all slots empty. */
export function emptyProgress(now: Date): InterviewProgress {
  const daysLeft = daysBetween(riyadhDate(now), STAGE02.dueDate);
  return {
    target: STAGE02.target,
    submitted: 0,
    witnessed: 0,
    held: 0,
    booked: 0,
    toBook: STAGE02.target,
    dueDate: STAGE02.dueDate,
    daysLeft,
    perDay: Math.round((STAGE02.target / Math.max(1, daysLeft)) * 10) / 10,
    slots: [],
    portal: null,
  };
}

/** What the portal itself showed when the autopilot last opened it (from dashboard-feed.json). */
export interface PortalCount {
  submitted: number;
  checked: Date | null;
}

/** The counts, worked out again from the slots as they now are. */
function recount(base: InterviewProgress, slots: InterviewSlot[], submittedFloor: number, now: Date): InterviewProgress {
  const tally = (state: SlotState): number => slots.filter((slot) => slot.state === state).length;
  const target = base.target;
  const submitted = Math.min(target, Math.max(tally('submitted'), submittedFloor));
  const witnessed = tally('witnessed');
  const held = tally('held');
  const booked = tally('booked');
  const daysLeft = daysBetween(riyadhDate(now), STAGE02.dueDate);
  const stillToHold = Math.max(0, target - submitted - witnessed - held);
  return {
    ...base,
    submitted,
    witnessed,
    held,
    booked,
    toBook: Math.max(0, target - submitted - witnessed - held - booked),
    daysLeft,
    perDay: Math.round((stillToHold / Math.max(1, daysLeft)) * 10) / 10,
    slots: slots.map(({ no, state, name }) => ({ no, state, name })),
  };
}

/** A person as a tracker row or a booking names them. */
export interface Named {
  name: string;
  /** The cell that holds their address, or "" when the file has none. */
  email?: string;
}

/** The cells read lately. A cell is held against every call of its day, and is read once for all of them. */
const ADDRESSES_OF = new Map<string, string[]>();

/** The addresses in a cell, lower case. Words such as "n/a" or "TBC" are no address, so two rows never match on them. */
function addresses(cell: string | undefined): string[] {
  const text = cell ?? '';
  const known = ADDRESSES_OF.get(text);
  if (known !== undefined) return known;
  const out: string[] = [];
  // Cut into pieces first and look at each piece once, so a cell of any length takes time in step with its length.
  for (const piece of text.toLowerCase().split(/[\s;,<>()"']+/)) {
    let end = piece.length;
    while (end > 0 && piece[end - 1] === '.') end -= 1;
    const word = piece.slice(piece.startsWith('mailto:') ? 7 : 0, end);
    const at = word.indexOf('@');
    if (at <= 0 || at !== word.lastIndexOf('@') || word.length > 254) continue;
    const host = word.slice(at + 1);
    if (host.startsWith('.') || !host.includes('.')) continue;
    out.push(word);
  }
  if (ADDRESSES_OF.size >= 400) ADDRESSES_OF.clear();
  ADDRESSES_OF.set(text, out);
  return out;
}

/** The two cells have an address in common. */
function sharesAddress(a: Named, b: Named): boolean {
  const theirs = addresses(b.email);
  return theirs.length > 0 && addresses(a.email).some((address) => theirs.includes(address));
}

/** One word of a name against another: the same word, or an initial and a word that starts with it. */
function wordFit(a: string, b: string): 'same' | 'initial' | null {
  if (a === b) return a.length === 1 ? 'initial' : 'same';
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  return short.length === 1 && long.startsWith(short) ? 'initial' : null;
}

/**
 * How two names fit, without titles and brackets.
 *   2  the same names, word for word.
 *   1  the same first name and the same last name, and the middle names of the shorter one found
 *      in order in the longer one, an initial standing for a name: "Mohammed A. Hassan",
 *      "Mohammed Hassan" and "Dr. Mohammed Ali Hassan (KFUPM)".
 *   0  anything less. A last name alone is shared by families and by strangers; a first name that
 *      is only an initial could be anyone's; and the order of names matters, so "Ali Mohammed
 *      Hassan" is not "Mohammed Ali Hassan". Someone written with a single name is only that name.
 */
function nameFit(a: string, b: string): 0 | 1 | 2 {
  const first = nameWords(a.slice(0, NAME_MAX));
  const second = nameWords(b.slice(0, NAME_MAX));
  if (first.length === 0 || second.length === 0) return 0;
  if (first.length === second.length && first.every((word, i) => word === second[i])) return 2;
  if (first.at(-1) !== second.at(-1)) return 0;
  const [short, long] = first.length <= second.length ? [first, second] : [second, first];
  if (short.length === 1) return 0;
  const head = wordFit(short[0] as string, long[0] as string);
  if (head === null) return 0;
  let whole = head === 'same' ? 1 : 0;
  let at = 1;
  for (const word of short.slice(1, -1)) {
    let found: 'same' | 'initial' | null = null;
    while (found === null && at < long.length - 1) {
      found = wordFit(word, long[at] as string);
      at += 1;
    }
    if (found === null) return 0;
    if (found === 'same') whole += 1;
  }
  // One of the given names must be there in full: initials and a last name fit too many people.
  return whole >= 1 ? 1 : 0;
}

/**
 * How surely two entries name one person. The names decide: 0 when they do not fit (nameFit).
 * When they fit, 1 or 2 as nameFit has it, and 2 more when the two also share an address.
 * An address alone is never enough: people share a lab's or a team's address, and one cell copied
 * to the wrong row would otherwise move a sentence to another person's call.
 */
export function personFit(a: Named, b: Named): 0 | 1 | 2 | 3 | 4 {
  const names = nameFit(a.name, b.name);
  if (names === 0) return 0;
  return (names + (sharesAddress(a, b) ? 2 : 0)) as 1 | 2 | 3 | 4;
}

/** The two names carry the same last name (see the calendar merge), either way round. Not enough to say who it is. */
function sameLastName(slotName: string, person: string): boolean {
  const row = slotName.slice(0, NAME_MAX);
  const call = person.slice(0, NAME_MAX);
  const theirs = lastName(call);
  const ours = lastName(row);
  return (theirs !== null && mentions(row, theirs)) || (ours !== null && mentions(call, ours));
}

/** A call with the address its booking has, when the caller knows it. */
export interface CallOf {
  call: Call;
  email?: string;
}

const ofCall = (item: Call | CallOf): CallOf => ('call' in item ? item : { call: item });
const dayOf = (call: Call): string => (call.start === null ? '' : riyadhDate(new Date(call.start)));
const named = (slot: InterviewSlot): Named => ({ name: slot.name, email: slot.email });
const booked = (item: CallOf): Named => ({ name: item.call.person, email: item.email });

/** Where a row's person is among the calls of the row's day. */
interface Placed {
  /** The calls that fit the person by name, and fit best. */
  own: CallOf[];
  /** Another row of the same day fits one of `own` better than this row does, or a row for somebody else fits it as well. */
  contested: boolean;
  /**
   * `own` is one call, it is not contested, and nothing speaks for another call: when the name
   * fits only loosely and no address supports it, no other call of the day carries the row's
   * address, or the person's last name without fitting any row.
   */
  sure: boolean;
  /**
   * Calls that may be the person's and are not surely anyone's: each call that carries the row's
   * address under a name that does not fit, and each call with the same last name that fits no
   * row; and, when `own` is not sure, the weaker fits by name. Empty when `own` is sure.
   */
  maybe: CallOf[];
  /** When no call fits by name: the one call of the day that is most likely the person's, spelled another way. */
  standIn: CallOf | null;
}

/**
 * For each row among `slots` that has calls on its day: which of them are its person's.
 *   - The names decide. The calls that fit the row's person best (personFit) are the row's own.
 *     That is sure only when it is one call, no row of the same day for somebody else fits that
 *     call as well, and no row at all fits it better. Two calls that fit equally are two people as
 *     far as the files can tell.
 *   - A call that only carries the row's address, under a name that does not fit, is never the
 *     row's own. Neither is a call with the person's last name under another first name that no
 *     row claims. Either is a "maybe" when the row's own call is not sure, and either makes a
 *     loose fit by name unsure: the address, or a second spelling, then speaks for another call.
 *     Beside a call that has the person's full name, both are left alone.
 *   - When no call fits by name, each call of the day with the same last name is a "maybe", unless
 *     it fits another row. When that is one call, and no other row shares the name, it also stands
 *     in for the row's call: the two files most likely spell one person two ways.
 */
function callsOfSlots(slots: InterviewSlot[], calls: CallOf[]): Map<InterviewSlot, Placed> {
  const out = new Map<InterviewSlot, Placed>();
  const dated = slots.filter((slot) => slot.name !== '' && slot.date !== '');
  const fit = (slot: InterviewSlot, item: CallOf): number => personFit(named(slot), booked(item));
  for (const slot of dated) {
    const day = calls.filter(({ call }) => dayOf(call) === slot.date);
    if (day.length === 0) continue;
    const rows = dated.filter((other) => other !== slot && other.date === slot.date);
    const scores = new Map(day.map((item) => [item, fit(slot, item)]));
    const best = Math.max(...scores.values());
    const byAddress = day.filter((item) => scores.get(item) === 0 && sharesAddress(named(slot), booked(item)));
    if (best > 0) {
      const own = day.filter((item) => scores.get(item) === best);
      // A row for the same person written twice is no rival, unless it fits the call better: then the call is more likely that row's.
      const strangers = rows.filter((other) => nameFit(other.name, slot.name) === 0);
      const contested = own.some((item) =>
        rows.some((other) => {
          const theirs = fit(other, item);
          return theirs > best || (theirs === best && strangers.includes(other));
        }),
      );
      // A call with the person's last name under a first name that does not fit, which no other
      // row claims: the two files may spell one person two ways ("Mohammed", "Mohamed").
      const spelled = day.filter(
        (item) => scores.get(item) === 0 && sameLastName(slot.name, item.call.person) && !rows.some((other) => fit(other, item) > 0),
      );
      const others = [...new Set([...byAddress, ...spelled])];
      // 1: the name fits only loosely, and the two share no address. Then any such other call makes it unsure.
      const sure = own.length === 1 && !contested && !(best === 1 && others.length > 0);
      const weaker = day.filter((item) => (scores.get(item) as number) > 0 && (scores.get(item) as number) < best);
      out.set(slot, { own, contested, sure, maybe: sure ? [] : [...weaker, ...others], standIn: null });
      continue;
    }
    const alike = day.filter(({ call }) => sameLastName(slot.name, call.person));
    const free = alike.filter((item) => !rows.some((other) => fit(other, item) > 0));
    const only = alike.length === 1 ? (alike[0] as CallOf) : null;
    const standIn = only !== null && free.includes(only) && !rows.some((other) => sameLastName(other.name, only.call.person)) ? only : null;
    const maybe = [...new Set([...free, ...byAddress])];
    if (maybe.length > 0) out.set(slot, { own: [], contested: false, sure: false, maybe, standIn });
  }
  return out;
}

/**
 * Rows whose person did not come: no interview took place, so the slot is free again, whatever its
 * date says. The autopilot empties the date itself when it logs the call. One that is in the portal
 * stays. Never changes what it is given.
 */
export function freeMissed(interviews: Interviews, missed: ReadonlySet<InterviewSlot>, now: Date): Interviews {
  const free = (slot: InterviewSlot): boolean => missed.has(slot) && slot.state !== 'submitted' && slot.state !== 'empty';
  if (!interviews.slots.some(free)) return interviews;
  const slots = interviews.slots.map((slot) => (free(slot) ? { ...slot, state: 'empty' as const } : slot));
  return { progress: recount(interviews.progress, slots, interviews.progress.submitted, now), slots };
}

/**
 * A slot dated today is still "booked" until its call has ended. Once the call (the same person's
 * by name, on the same day) has ended and was not cancelled, the slot counts as held, so it does
 * not wait for tomorrow. A slot with a named programme witness counts as witnessed instead, and gets no
 * reminder. A call that only shares the row's address settles nothing. Never changes what it is given.
 */
export function settleToday(interviews: Interviews, calls: Array<Call | CallOf>, now: Date): Interviews {
  const today = riyadhDate(now);
  const open = interviews.slots.filter((slot) => slot.state === 'booked' && slot.date === today && slot.name !== '');
  if (open.length === 0) return interviews;
  const live = calls.map(ofCall).filter(({ call }) => call.start !== null && call.end !== null && call.calendarFlag !== 'cancelled');
  const found = callsOfSlots(interviews.slots.filter((slot) => slot.date === today), live);
  let changed = false;
  const slots = interviews.slots.map((slot) => {
    if (!open.includes(slot)) return slot;
    // The row is settled once every call that may be its person's is over: when two calls fit, one
    // may be somebody else's, and that person's finished call says nothing about this one. A call
    // that another person's row fits as well settles nothing today: the day's end does, tomorrow.
    const placed = found.get(slot);
    if (placed === undefined || placed.contested) return slot;
    const theirs = placed.own.length > 0 ? placed.own : placed.standIn ? [placed.standIn] : [];
    if (theirs.length === 0) return slot;
    const over = ({ call }: CallOf): boolean => new Date(call.end as string).getTime() < now.getTime();
    if (![...theirs, ...placed.maybe].every(over)) return slot;
    const ended = theirs.map(({ call }) => call).sort((a, b) => (a.start as string).localeCompare(b.start as string))[0] as Call;
    changed = true;
    const state: SlotState = slot.witness ? 'witnessed' : 'held';
    return { ...slot, state, calledAt: riyadhClock(new Date(ended.start as string)) };
  });
  if (!changed) return interviews;
  return { progress: recount(interviews.progress, slots, interviews.progress.submitted, now), slots };
}

/**
 * The call of each row that has one on its day, cancelled ones too. When two calls fit the row's
 * person equally, the later one, so that "the call has started" is true of both. A call that
 * another person's row fits better, or as well, belongs to no row here.
 */
export function callsBySlot(calls: Array<Call | CallOf>, slots: InterviewSlot[]): Map<InterviewSlot, Call> {
  const out = new Map<InterviewSlot, Call>();
  for (const [slot, placed] of callsOfSlots(slots, calls.map(ofCall).filter(({ call }) => call.start !== null))) {
    if (placed.contested) continue;
    const own = placed.own.length > 0 ? placed.own : placed.standIn ? [placed.standIn] : [];
    const last = own.map(({ call }) => call).sort((a, b) => (a.start as string).localeCompare(b.start as string)).at(-1);
    if (last) out.set(slot, last);
  }
  return out;
}

/** What a call still to come says when its tracker row names a programme witness in place of a recording. */
export const NO_RECORDING = 'Do not record this call. A programme witness joins instead.';
/** What it says when the person said no and nobody is named as witness yet. */
export const DO_NOT_RECORD = 'They said no to recording. Do not record this call.';
/** What it says when the tracker mentions a witness or no recording, and HQ cannot tell whether it means this call, or what it means. */
export const ASK_RECORDING = 'The tracker is not clear about recording this call. Ask before you record.';

/**
 * One of HQ's three sentences for each call still to come that the tracker marks. The result is
 * keyed by the call itself, never by a name or an id, so it cannot land on another call.
 * NO_RECORDING: the row names a programme witness in the autopilot's form, and this is the one call of
 * the row's day that is surely its person's. DO_NOT_RECORD: the same call, when the notes say that the
 * person declined and no witness is named. ASK_RECORDING: every other call the row may mean (see
 * callsOfSlots), and the person's own call when the row only mentions a witness or no recording.
 * So a marked row always says something on the call it most likely means, and "do not record" is
 * never said about a call that may be somebody else's. A row dated another day says nothing.
 */
export function recordingNotes(calls: Array<Call | CallOf>, interviews: Interviews): Map<Call, string> {
  const out = new Map<Call, string>();
  const coming = calls.map(ofCall).filter(({ call }) => call.status === 'upcoming' && call.start !== null);
  const marked = interviews.slots.filter((slot) => slot.witness || slot.witnessUnsure);
  if (coming.length === 0 || marked.length === 0) return out;
  const days = new Set(marked.map((slot) => slot.date));
  const found = callsOfSlots(interviews.slots.filter((slot) => days.has(slot.date)), coming);
  // "Do not record" is stronger than "ask" and is never replaced by it.
  const put = (call: Call, sentence: string): void => {
    const before = out.get(call);
    if (before === NO_RECORDING || (before === DO_NOT_RECORD && sentence === ASK_RECORDING)) return;
    out.set(call, sentence);
  };
  const own = (slot: InterviewSlot, sure: boolean): string => {
    if (!sure) return ASK_RECORDING;
    return slot.witness ? NO_RECORDING : slot.saidNo ? DO_NOT_RECORD : ASK_RECORDING;
  };
  for (const slot of marked) {
    const placed = found.get(slot);
    if (!placed) continue;
    for (const { call } of placed.own) put(call, own(slot, placed.sure));
    for (const { call } of placed.maybe) put(call, ASK_RECORDING);
  }
  return out;
}

/** The sentence for one call, when it is the only call the caller knows of. `email`: the cell with the address its booking has. */
export function recordingNote(call: Call, interviews: Interviews, email = ''): string | null {
  return recordingNotes([{ call, email }], interviews).get(call) ?? null;
}

/**
 * Puts the portal's own count over the tracker's. The tracker can lag: when the portal shows k
 * more submitted than the tracker, the k oldest held interviews are taken as submitted. Never
 * changes what it is given.
 */
export function applyPortal(interviews: Interviews, portal: PortalCount | null, now: Date): Interviews {
  if (!portal) return interviews;
  const target = interviews.progress.target;
  const trackerCount = interviews.progress.submitted;
  const shown = Math.min(target, Math.max(0, Math.floor(portal.submitted)));
  const extra = Math.max(0, shown - trackerCount);
  const oldestHeld = interviews.slots
    .map((slot, index) => ({ slot, index }))
    .filter(({ slot }) => slot.state === 'held' && !slot.recordingBarred)
    .sort((a, b) => a.slot.date.localeCompare(b.slot.date) || a.index - b.index)
    .slice(0, extra)
    .map(({ index }) => index);
  const flip = new Set(oldestHeld);
  const slots = interviews.slots.map((slot, index) => (flip.has(index) ? { ...slot, state: 'submitted' as const } : slot));
  const progress = recount(interviews.progress, slots, shown, now);
  progress.portal = { submitted: Math.max(0, Math.floor(portal.submitted)), checkedAt: isoOrNull(portal.checked) };
  return { progress, slots };
}

/** An interview block for when the tracker cannot be read. */
export function emptyInterviews(now: Date): Interviews {
  return { progress: emptyProgress(now), slots: [] };
}
