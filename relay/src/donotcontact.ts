// Who must get no message at all, on any channel ("do not contact").
//
// The founder, or a session acting on the founder's word, marks the person in the outreach folder's own files.
// Relay keeps no list of its own: it reads those marks afresh before every email, draft, queue row, calendar change and wake.
//
// THE SURE WAY: the words DO NOT CONTACT in any cell of the person's row, in a table (*.csv) that has their
// email address on that row. Every address on the row is then blocked, exactly. To lift it, take the words out.
//
// Everything below widens that, as well as text allows. It is best effort, and it leans towards blocking: a
// person blocked by mistake shows in `relay blocked`, an email to a person the founder ruled out cannot be taken back.
//   - Other wordings count (do_not_contact, don't contact, do not follow up with, no further contact,
//     asked not to be contacted, opted out, unsubscribed, DNC in capitals), and so does a column called "do_not_contact" with yes in it.
//     The columns that hold a message's own text (body, subject, ...) never count. Not a mark: "never contacted",
//     a habit ("they don't contact restaurants directly"), "could not be contacted", and "no longer do not contact".
//     A time limit is not understood.
//   - The row's person is blocked by name too: mail from another address under that name is caught, and every
//     address the tables list under that name is blocked. Spelling is compared loosely (Mohammed = Muhammad,
//     Al-Mustafa = Mustafa, "Almustafa, Nabil K." = "Nabil Almustafa"). A first name alone blocks nobody, a job title
//     (Restaurant Manager) only at the same mail domain. Names in Arabic and Latin letters are compared by sound.
//   - In a notes file (*.md at the top of the folder): a line with the words blocks the person it names, and so
//     does every line of a list under a heading or a line that is just the words.
//
// The founder's own addresses and the witness's address are never blocked. A mark that names nobody is reported, not
// dropped. A file that cannot be read, or a table with a broken quote, stops the send: "nobody is blocked"
// would be a wrong answer. `relay blocked` shows who is blocked, where each mark is, and what was passed over.
import fs from 'node:fs';
import path from 'node:path';
import { canon } from './address.ts';
import { settings as calendarSettings } from './calendar/settings.ts';
import { config, isOwnAddress, stage02 } from './config.ts';
import { parseTableStrict } from './csv.ts';
import { RelayError } from './errors.ts';

/** Between the words: spaces, underscores, and every kind of hyphen. */
const GAP = '[\\s_\u2010-\u2015-]*';
const NT = "n['’`]?t";
/** The end of a word: "never contacted" only says that nobody wrote to them yet. */
const END = '(?!\\p{L})';
/** The end of a statement, or "please", "at all". */
const TAIL = '\\s{0,20}(?:$|[.,;:!?)\\]|(–—-]|(?:please|at\\s+all|ever|whatsoever)(?!\\p{L}))';
/** The end of the text or of a sentence. */
const STOP = '\\s{0,20}(?:["”*_)\\].!]{0,9}\\s{0,20}$|[.!](?=\\s)|(?:please|at\\s+all|ever|whatsoever)(?!\\p{L}))';
/**
 * "do not follow up (Sara 12 Nov)", "do not follow up; asked to stop". But not "do not follow up: he already replied".
 * `who` is the founder as a note would write it: the first name from the settings, or "the founder".
 */
const reason = (who: string): string =>
  '\\s{0,20}(?:\\(\\s{0,5}\\d{4}-\\d\\d|\\(\\s{0,5}\\d{1,2}(?:st|nd|rd|th)?[\\s./-]{1,3}(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|\\d{1,2}(?!\\d))|[,;:(–—-]{1,3}\\s{0,20}(?:(?:he|she|they)\\s+)?(?:(?:' + who + '|per|angry|upset|annoyed|opted\\s+out)(?!\\p{L})|complain|refus|declin|not\\s+interested|unsubscrib|(?:asked|told|request\\p{L}*)\\s+(?:\\p{L}+\\s+){0,3}?(?:stop|not|no|never|remove|leave)(?!\\p{L})|said\\s+(?:(?:to|us|he|she|they)\\s+){0,2}(?:no|stop|not\\s+to)(?!\\p{L})))';
/** What a person asks to be taken off, when it means our emails: "your mailing list", "the outreach". */
const OUR_MAIL = "(?:\\p{L}+['’]?s?\\s+){0,2}?(?:e-?mails?|mailings?|mails?|messages?|contact|outreach|communications?|everything)(?!\\p{L})";
const words = (REASON: string): string => [
  `do${GAP}(?:not|${NT})${GAP}(?:ever${GAP})?(?:re${GAP})?contact${END}|never${GAP}contact${END}|stop${GAP}contacting`,
  // These count only with an end that is about the person: "do not follow up by email" is the outreach's own note on
  // a dead address, and "no further contact details found" is about an address too.
  `(?:do${GAP}(?:not|${NT})|never)${GAP}(?:ever${GAP})?follow${GAP}up(?=${STOP}|${REASON}|\\s+(?:with|again|any\\s?more)${END}|\\s+on\\s+(?!\\d|(?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?s?${END}|(?:linked\\s?in|whats\\s?app|e-?mail|gmail|outlook|phone|weekends?|the|a|an|my|our|this\\s+week)${END}))`,
  `(?:do${GAP}(?:not|${NT})|never)${GAP}(?:ever${GAP})?(?:e${GAP}mail|write${GAP}to)(?=${STOP}|${REASON}|\\s+(?:him|her|them|again|any\\s?more)${END})`,
  `no${GAP}follow${GAP}ups?(?=\\s+(?:at\\s+all|ever|whatsoever|please|any\\s?more)${END}|\\s+with\\s+(?:him|her|them)${END}(?!\\s+(?:since|yet|so\\s+far|after|until|till|before)${END}))`,
  `no${GAP}(?:further|more)${GAP}contact(?=${TAIL}|\\s+(?:with|to|by)\\s+(?:him|her|them|us|me)${END}(?!\\s+(?:since|yet|so\\s+far|after)${END}(?!\\s+(?:he|she|they)${END}))|\\s+(?:at|on|per|by|as)\\s+(?:\\p{L}+['’]?s?\\s+){0,2}?(?:request|wish|asked|agreed|demand)|\\s+(?:until|till|allowed|wanted|wished|requested|permitted|again|for\\s+now)${END})`,
  `no${GAP}longer${GAP}contact(?!\\s+(?:person|point|details?|at|for|there|of)${END})${END}`,
  // What people ask for themselves. "Opted out of the recording" and "remove him from the queue" are something else.
  `opted${GAP}out(?=${STOP}|\\s{0,20}[,;:(–—-](?![\\s–—-]{0,20}(?:\\p{L}+\\s+){0,2}?(?:record|video|photo|call|interview))|\\s+(?:(?:on|by|since|via|in|after|again)${END}|\\d)|\\s+(?:of|from)\\s+${OUR_MAIL})`,
  `unsubscribed${END}(?!\\s+from\\s+(?:their|his|her)${END})|unsubscribe${GAP}(?:me|him|her|them)${END}|(?:asked|wants?|wanted|requested)${GAP}to${GAP}unsubscribe${END}`,
  `(?:asked|wants?|wanted|requested)${GAP}to${GAP}be${GAP}(?:removed|taken${GAP}off)(?=${STOP}|\\s{0,20}[,;:]|\\s+(?:(?:on|by|since|via)${END}|\\d)|\\s+(?:from\\s+|off\\s+)?(?:${OUR_MAIL}|(?:\\p{L}+\\s+){0,2}?lists?${END}))`,
  `(?:remove|take)${GAP}me${GAP}(?:from|off)${END}|(?:remove|take)${GAP}(?:him|her|them)${GAP}(?:from|off)\\s+(?:${OUR_MAIL}|(?:\\p{L}+\\s+){0,2}?lists?${END}(?!\\s+of${END}))`,
  // "asked us not to contact him", "asked not to be contacted", "asked to not be contacted", "may not be contacted"
  `not${GAP}to${GAP}contact${END}|to${GAP}not${GAP}contact${END}|(?:not|never)${GAP}(?:to${GAP})?be${GAP}contacted|be${GAP}(?:not|never)${GAP}contacted`,
  `(?:should|must|shall)${GAP}(?:not|never)${GAP}contact${END}|(?:should|must|need)${NT}${GAP}(?:be${GAP}contacted|contact${END})`,
  `(?:do(?:es)?|did)${GAP}(?:not|${NT})${GAP}(?:want|wish|like)(?:e?s)?${GAP}(?:(?:us|you)${GAP})?to${GAP}(?:be${GAP}contacted|contact${END})`,
  'لا\\s*(?:تتواصل|نتواصل|تراسل|نراسل|تتصل|نتصل)|عدم\\s*(?:التواصل|الاتصال|الإتصال|المراسلة)',
].join('|');
/** "no longer do not contact": the mark was lifted. Only straight before the words: "removed - do not contact" is a mark. */
const LIFTED = /(?<![\p{L}\p{N}])(?:no[ _-]*longer|not|formerly|previously)[ _]{1,3}$/iu;
/** "could not be contacted", "can never be contacted": that person was only hard to reach. */
const UNREACHABLE = /(?<![\p{L}\p{N}])(?:could|can)[\s_]*$/iu;
/** "there was no further contact after the call": what happened, not an instruction. */
const HAPPENED = /(?<![\p{L}\p{N}])(?:there\s+(?:was|were|is)|been|had|have|has|got)[\s_]+$/iu;
/** "they don't contact restaurants directly", "we do not contact suppliers ourselves": a habit. After "we", only when nobody asked for it. */
const HABIT_SUBJECT = /(?<![\p{L}\p{N}])(they|who|which|we|that)\s+$/iu;
const HABIT_OBJECT =
  /^\s+(?!(?:him|her|them|me|us|it|this|that|these|those|any\p{L}*|again|until|till|before|after|for|at|by|with|via|on|in|or|and|but|unless|directly|further|please|now|yet|ever|because|since|as|if|when|while|from)(?!\p{L}))\p{Ll}{3,}/u;
/** After "we", only suppliers or restaurants in general are a habit: "we never contact nabil" is a mark. */
const GENERAL_OBJECT =
  /^\s+(?:\p{Ll}+\s+){0,2}?(?:suppliers|companies|customers|clients|vendors|buyers|sellers|people|others|traders|dealers|brokers|producers|farmers|farms|restaurants|shops|stores|schools|hospitals|clinics|contractors|partners|distributors|manufacturers|labs|universities|firms|strangers)(?!\p{L})/u;
/** "they do not contact staff again", "they must never contact ...": an instruction, whoever it is about. */
const AGAIN = /(?<!\p{L})(?:again|any\s?more|ever)(?!\p{L})/iu;
const ASKED = /(?<!\p{L})(?:ask|request|want|wish|told|tell|said|say|insist|prefer|demand|instruct|decid|agree|promis)/iu;

/** Words that may be meant as a mark but go on in a way that says otherwise: "do not follow up: he already replied". */
const SOFT = /(?<![\p{L}\p{N}])(?:do\s*(?:not|n['’]?t)|never)\s+(?:ever\s+)?(?:follow[\s-]*up|e-?mail)(?!\p{L})(?!\s+(?:by|via|through)\s)/iu;

interface Patterns {
  /** The words anywhere in a text: "do_not_contact", "emailed; DO NOT CONTACT (Sara 12 Nov)", "[Do not contact]". */
  mark: RegExp;
  /** The words, or DNC, at the start of a notes line or heading, after its list marker and its date. */
  markAtStart: RegExp;
  /** DNC later in a text, in capitals: "Nabil Almustafa: DNC", "emailed 20 Dec (DNC)", "Nabil Almustafa DNC". */
  shortAfter: RegExp;
}

let built: { first: string; patterns: Patterns } | null = null;

/** The founder's first name, as written in the settings; "" when the settings cannot be read. */
function firstName(): string {
  try {
    return (config().founder?.firstName ?? config().gmail.name.split(/\s+/)[0] ?? '').trim();
  } catch {
    return '';
  }
}

/** The patterns that name the founder, built once for each first name. */
function patterns(): Patterns {
  const first = firstName();
  if (built?.first === first) return built.patterns;
  const name = first.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const who = name ? `${name}|(?:the\\s+)?founder` : '(?:the\\s+)?founder';
  const all = words(reason(who));
  const short = `(?<=[:;,.|([–—-]\\s*)DNC(?=\\s*(?:$|[.,;:!?)(\\]|–—-])|\\s+(?:(?:per|by\\s+(?:${who})|as|asked|since|from|after|until|till|because|request\\p{L}*|confirmed|${who})(?!\\p{L})|\\d{4}-\\d\\d|\\d{1,2}[\\s./-]+(?:[JFMASOND][a-z]{2}|\\d{1,2}(?!\\d))))(?!\\.\\p{L})|(?<=\\s)DNC(?=[\\s.!)\\]]*$)`;
  built = {
    first,
    patterns: {
      mark: new RegExp(`(?<![\\p{L}\\p{N}])(?:${all})`, 'giu'),
      markAtStart: new RegExp(`^(?:${all}|dnc(?![\\p{L}\\p{N}@.]))`, 'iu'),
      shortAfter: new RegExp(short, 'u'),
    },
  };
  return built.patterns;
}

/** Where the words stand in a text as an instruction or a request, or null. */
function findMark(text: string): { start: number; end: number } | null {
  for (const m of text.matchAll(patterns().mark)) {
    const before = text.slice(0, m.index);
    const after = text.slice(m.index + m[0].length);
    if (LIFTED.test(before)) continue;
    // "do not follow up on Nabil" is about him, "do not follow up on pricing" is not about anybody.
    if (/up$/i.test(m[0]) && /^\s+on\s+(?!(?:him|her|them|this|it)(?!\p{L}))(?!\p{Lu})/u.test(after)) continue;
    if (/contacted$/i.test(m[0]) && UNREACHABLE.test(before)) continue;
    if (/^no(?!t)/i.test(m[0]) && HAPPENED.test(before)) continue;
    const subject = HABIT_SUBJECT.exec(before)?.[1]?.toLowerCase();
    if (subject && HABIT_OBJECT.test(after) && !AGAIN.test(after) && !/^(?:should|must|shall|need)/i.test(m[0]) && (!/^(?:we|that)$/.test(subject) || (GENERAL_OBJECT.test(after) && !ASKED.test(before)))) continue;
    return { start: m.index, end: m.index + m[0].length };
  }
  return null;
}

/**
 * The short form, "DNC". It also turns up inside company names and addresses (DNC Group, info@dnc.example.com), so it
 * counts only where a cell begins with it, and never in a column that says who the person is.
 */
const SHORT_MARK = /^[^\p{L}\p{N}]*dnc(?:[^\p{L}\p{N}@.]|$)/iu;
const IDENTITY_COLUMN = /mail|url|link|^(?:organi[sz]ation|company|org|role|title|location|country|segment|phone)$/;
const ORG_COLUMN = /^(?:organi[sz]ation|company|org|employer|firm)$/;
/** What a notes line begins with before its text: a quote mark, a bullet or number, a checkbox, emphasis. */
const LIST_MARKER = /^\s*(?:>\s*)*(?:[-*+•]\s*|\d+[.)]\s+)?(?:\[[ xX]?\]\s*)?[*_~`"“”]*/u;
const LIST_ITEM = /^\s*(?:>\s*)*(?:[-*+•]|\d+[.)])\s+/u;
const HEADING = /^\s{0,3}(#{1,6})\s*(.*)$/;
const RULE = /^\s{0,3}(?:[-*_]\s*){3,}$/;
const BOLD_LINE = /^\s*(?:\*\*|__)(.+?)(?:\*\*|__)\s*:?\s*$/;
const SEPARATORS_AT_END = /[\s:;,.!?()[\]|=*_~`"“”—–-]+$/u;
const DATE_WORD =
  '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|(?:mon|tue(?:s)?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?|riyadh|utc|am|pm|on|at)';
const DATE_AT_START = new RegExp(`^(?:[\\s:.,/@|()\\[\\]–—-]|\\d+(?:st|nd|rd|th)?(?!\\p{L})|${DATE_WORD}(?!\\p{L}))+`, 'iu');
/** An empty cell or a "no" in a column called do_not_contact. */
const NO = /^(?:no|n|false|0|none|n\/a|na|null|nil|-|–|—|lifted|allowed|ok(?:ay)?(?:\s+to\s+contact)?|(?:can|may)\s+(?:be\s+)?contact(?:ed)?|contact\s+ok(?:ay)?)?[\s.]*$/i;
const ADDRESSES = /[a-z0-9][a-z0-9._%+'-]{0,63}@[a-z0-9][a-z0-9.-]{0,250}\.[a-z]{2,}/gi;

/** Columns that hold what was written to a person, not what the founder decided about them. */
const MESSAGE_COLUMNS = new Set(['body', 'subject', 'message', 'text', 'free_message_hint', 'what_was_sent']);
const NAME_COLUMNS = new Set(['person', 'name', 'full_name', 'fullname', 'person_name', 'contact', 'contact_name', 'contact_person', 'customer_name_or_code']);
const FIRST_NAME = new Set(['first_name', 'firstname', 'first', 'given_name', 'forename']);
const LAST_NAME = new Set(['last_name', 'lastname', 'last', 'surname', 'family_name']);
const TITLES = new Set(['dr', 'eng', 'engr', 'mr', 'mrs', 'ms', 'miss', 'prof', 'professor', 'phd', 'ph', 'sir', 'md', 'mba', 'msc', 'bsc', 'sc', 'pe', 'pmp', 'ceng', 'jr', 'sr', 'ii', 'iii']);
const NAME_PARTICLES = new Set(['bin', 'bint', 'ibn', 'abu', 'al', 'el', 'de', 'del', 'van', 'von', 'da', 'di']);
/**
 * A name on rows of more mail domains than this may be several people (a very common name) or a job title: mail
 * under that name from an unknown address is then not taken for the marked person, and the founder is told so. The
 * addresses the tables list under the name stay blocked, up to the second number.
 */
const MAX_DOMAINS_FOR_A_NAME = 3;
const MAX_DOMAINS_TO_BLOCK = 12;

/** Tests set pauseMs to 0. A table caught half-written by another session is read again before giving up. */
export const retry = { times: 3, pauseMs: 200 };

function exempt(address: string): boolean {
  if (isOwnAddress(address)) return true;
  try {
    return address === calendarSettings().witness.email;
  } catch {
    return false;
  }
}

export { canon };

const domainOf = (address: string): string => canon(address).split('@')[1] ?? '';

/** Every address written in a piece of text, without the founder's own and the witness's. */
export function addressesIn(text: string): string[] {
  const out: string[] = [];
  for (const found of text.match(ADDRESSES) ?? []) {
    const a = found.toLowerCase().replace(/[.\-]+$/, '');
    if (!exempt(a) && !out.includes(a)) out.push(a);
  }
  return out;
}

/**
 * One word of a name in a loose spelling, so the usual ways of writing an Arabic name in Latin letters meet:
 * Mohammed / Muhammad / Mohamed, Nabil / Nabel / Nabeel, Abdel Rahman / Abdulrahman, Mustafa / Moustafa.
 * Both sides of every comparison go through here, so it only ever makes two spellings equal, never unequal.
 */
function loose(word: string): string {
  if (!/^[a-z]+$/.test(word)) return word;
  let s = word;
  const abd = /^abd(ul|el|al|ur|er|ar|oul)(.{2,})$/.exec(s);
  if (abd) {
    const rest = abd[2] as string;
    s = `abdul${/^.r$/.test(abd[1] as string) && !rest.startsWith('r') ? 'r' : ''}${rest}`;
  }
  s = s.replace(/ph/g, 'f').replace(/q/g, 'k').replace(/y/g, 'i').replace(/o/g, 'u').replace(/e/g, 'i').replace(/(.)\1+/g, '$1');
  if (s.length > 4 && s.endsWith('h')) s = s.slice(0, -1);
  if (/^muh?a?m[ai]d$|^muhd$/.test(s)) return 'muhamad';
  if (/^ahm[ai]d$/.test(s)) return 'ahmad';
  if (/^ius[iu]f$/.test(s)) return 'iusif';
  if (/^husa?in$/.test(s)) return 'husin';
  if (/^fah[ai]?d$/.test(s)) return 'fahid'; // also written without the second vowel
  return s;
}

/** Letters that stand for one sound in both scripts. Vowels, and the letters that are often left out in Latin, are dropped. */
const ARABIC_SOUNDS: Record<string, string> = {
  ب: 'b', پ: 'b', ت: 't', ط: 't', ث: 't', ج: 'j', گ: 'j', ح: 'h', ه: 'h', خ: 'x', د: 'd', ذ: 'd', ض: 'd', ظ: 'd', ز: 'd',
  ر: 'r', س: 's', ص: 's', ش: 'c', غ: 'g', ف: 'f', ڤ: 'f', ق: 'k', ك: 'k', ک: 'k', ل: 'l', م: 'm', ن: 'n',
};

/** The consonants of a word, the same for نبيل and "nabil", for comparing a name across the two scripts. */
function consonants(word: string): string {
  const latin = /^[a-z]+$/.test(word);
  const s = latin
    ? word
        .replace(/sh|ch/g, '1').replace(/kh/g, '2').replace(/gh/g, '3').replace(/th/g, 't').replace(/dh/g, 'd')
        .replace(/[aeiouyw]/g, '').replace(/z/g, 'd').replace(/g/g, 'j').replace(/[cq]/g, 'k').replace(/v/g, 'f').replace(/p/g, 'b').replace(/x/g, 'ks')
        .replace(/1/g, 'c').replace(/2/g, 'x').replace(/3/g, 'g')
    : [...word].map((ch) => ARABIC_SOUNDS[ch] ?? '').join('');
  return s.replace(/(.)\1+/g, '$1').replace(/(?<=.)h$/, '');
}

/** Whether a word begins with a vowel, and whether it has an i or a u after that. Arabic writes only the long ones. */
function vowels(word: string): { first: boolean; i: boolean; u: boolean } {
  const rest = word.slice(1);
  if (/^[a-z]+$/.test(word)) return { first: /^[aeiouyw]/.test(word), i: /[iye]/.test(rest), u: /[uow]/.test(rest) };
  // The last letter is left out: ي may stand for ى there, which is an a (Mustafa, Huda).
  return { first: /^[اأإآٱعيوىئؤ]/.test(word), i: /[يىئ]./.test(rest), u: /[وؤ]/.test(rest) };
}

/** نبيل and "Nabil": the same consonants, the same kind of beginning, and no long vowel that the Latin form lacks. */
function soundsAlike(a: Word, b: Word): boolean {
  if (a.arabic === b.arabic || a.sounds === '' || a.sounds !== b.sounds) return false;
  const [arabic, latin] = a.arabic ? [a.vowels, b.vowels] : [b.vowels, a.vowels];
  return arabic.first === latin.first && (!arabic.i || latin.i || latin.first) && (!arabic.u || latin.u || latin.first);
}

interface Word {
  /** The word in its loose spelling. */
  full: string;
  /** The same without a leading "Al": "almustafa" gives the form of "mustafa". */
  bare: string;
  /**
   * Whether the form without "Al" may be compared: when the "Al" was written apart (Al-Mustafa), or the word is
   * not the first of the name. A first name keeps its letters, so Allen is not Lin.
   */
  free: boolean;
  /** A word for a desk or a job, not for a person. */
  desk: boolean;
  /** Such a word that is nobody's family name: "Manager". */
  job: boolean;
  /** 2 for "Abdul Karim", which is joined to one word but was written as two. */
  parts: number;
  arabic: boolean;
  /** Its consonants without a leading "Al", and its vowels, for a name in the other script. */
  sounds: string;
  vowels: { first: boolean; i: boolean; u: boolean };
}

/** Words that name a desk or a job, not a person: "Managing Director" on a marked row must not block every one. */
const DESK_WORDS = new Set(
  `team info sales procurement purchasing support office department dept admin contact contacts hr general manager managers enquiries inquiries
  customer customers client clients service services marketing media press research lab laboratory group desk reception careers unknown none not named anyone
  supply chain investor relations business development managing director directors head chief officer executive president vice senior junior lead leader
  engineer engineering technical technology operations logistics quality commercial corporate communications public affairs strategy planning project projects
  product production plant materials trading trade buyer buyers sourcing vendor supplier suppliers partnerships partner partners innovation science
  scientist researcher analyst consultant advisor coordinator specialist assistant secretary founder cofounder owner ceo cto cfo coo vp gm chairman board
  university college institute center centre company corporation limited ltd llc inc holding industries international global national regional division unit
  section management administration finance accounts accounting account legal compliance sustainability environment safety health training recruitment
  talent human resources information help hello mail email webmaster postmaster noreply reply country representative agent agency dealer care distributor the of and for at in
  agriculture agronomist architect architecture catering chemist chemistry clinic construction dentist designer developer dietitian education electrician energy
  healthcare hospital hotel insurance nutritionist nursing pharmacist pharmacy physician programmer restaurant retail school software technician tourism
  transport veterinary warehouse wholesale hiring saudi arabia arabian`
    .split(/\s+/)
    .filter(Boolean),
);

/** Of those, the ones that are nobody's family name. (Anna Head, Juan Sales and Robert Plant are people.) */
const JOBS = new Set(
  `manager managers director directors engineer engineering officer executive coordinator specialist assistant secretary consultant analyst scientist researcher
  team department dept office division unit management administration procurement purchasing operations logistics communications recruitment marketing
  accounting finance agronomist architect dentist designer developer dietitian electrician nutritionist pharmacist physician programmer technician hiring vp ceo cto cfo coo hr university company corporation institute saudi arabia arabian`
    .split(/\s+/)
    .filter(Boolean),
);

/**
 * The words of a name for comparing: lower case, accents, titles and initials dropped, "Al Mustafa" and "Abdul
 * Rahman" joined. "Almustafa, Nabil K." is read as "Nabil K. Almustafa". A repeated word stays twice (Ali Al-Ali).
 */
function wordsOf(text: string, sentence = false): Word[] {
  let flat = text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/ى/g, 'ي') // two ways of writing the last letter: المصطفى, المصطفي
    .replace(/ة/g, 'ه')
    .toLowerCase()
    .replace(/\([^)]*\)|<[^>]*>/g, ' ')
    .replace(ADDRESSES, ' ')
    .replace(/(?<=\p{L})['’`ʼ](?=\p{L})/gu, ''); // O'Brien = OBrien
  if (!sentence) {
    const parts = flat.split(',').filter((p) => p.split(/[^\p{L}]+/u).some((w) => w.length > 1 && !TITLES.has(w)));
    if (parts.length === 2) flat = `${parts[1]} ${parts[0]}`;
  }
  const raw = flat.split(/[^\p{L}]+/u).filter(Boolean);
  const out: Word[] = [];
  for (let i = 0; i < raw.length; i++) {
    let word = raw[i] as string;
    let bare = word.replace(/^(?:al|el)(?=.{3,}$)/, '');
    let apart = false;
    let parts = 1;
    let next = raw[i + 1];
    if ((word === 'al' || word === 'el' || word === 'ul') && next) {
      bare = next;
      word += next;
      apart = true;
      i++;
      next = raw[i + 1];
    }
    if (/^abd(?:ul|el|al|ur|er|ar|oul)?$/.test(word) && next) {
      // "Abd Al-Rahman", "Abdul Rahman", "Abdel-Rahman": one word.
      let tail = next;
      i++;
      const after = raw[i + 1];
      if ((tail === 'al' || tail === 'el' || tail === 'ul') && after) {
        tail = after;
        i++;
      }
      word = `abdul${tail.replace(/^(?:al|el|ul)(?=.{2,}$)/, '')}`;
      bare = word;
      parts = 2;
    }
    const arabic = /\p{Script=Arabic}/u.test(word);
    if (arabic) {
      if (word === 'عبد' && next) {
        word += next;
        parts = 2;
        i++;
      }
      bare = word.replace(/^ال(?=..)/, '');
      apart = bare !== word;
    }
    if (word.length < 2 || TITLES.has(word)) continue;
    const full = loose(word);
    const short = loose(bare);
    out.push({ full, bare: short, free: apart || out.length > 0 || sentence || full === short, desk: DESK_WORDS.has(word), job: JOBS.has(word), parts, arabic, sounds: consonants(short), vowels: vowels(bare) });
  }
  return out;
}

/** The words of a name in their loose spelling, sorted. */
export function nameWords(name: string): string[] {
  return wordsOf(name).map((w) => w.full).sort();
}

interface PersonName {
  words: Word[];
  /** Two spellings of one name have the same key. */
  key: string;
  /**
   * Two words or more that can only be a person's: such a name is also found inside a longer one. With fewer
   * (Robert Plant, Abdul Karim) only the very same name matches.
   */
  full: boolean;
  /** Partly a job ("Hiring Manager Sara"): it tells one person only within one organisation. */
  title: boolean;
}

/** A person's name, or null when the text cannot tell one person: a first name alone, or a job title. */
function personName(name: string): PersonName | null {
  const words = wordsOf(name);
  const own = words.filter((w) => !w.desk).length;
  const written = words.reduce((n, w) => n + w.parts, 0);
  if (own === 0 || written < 2 || words.length > 8) return null;
  return { words, full: own >= 2, title: own < 2 && words.some((w) => w.job), key: words.map((w) => w.full).sort().join(' ') };
}

/** Every word of the first list has a partner of its own in the second. */
function covers(small: Word[], big: Word[]): boolean {
  const left = [...big];
  const take = (test: (x: Word) => boolean): boolean => {
    const i = left.findIndex(test);
    if (i >= 0) left.splice(i, 1);
    return i >= 0;
  };
  // The equal words first, so that a looser pair does not take their place.
  const rest = small.filter((w) => !take((x) => x.full === w.full));
  return rest.every((w) => (w.free && take((x) => x.free && x.bare === w.bare)) || take((x) => soundsAlike(x, w)));
}

/** The same person by name: every word of the shorter name is in the longer one. */
function sameName(a: PersonName, b: PersonName): boolean {
  if (!a.full || !b.full) return a.words.length === b.words.length && covers(a.words, b.words);
  return a.words.length <= b.words.length ? covers(a.words, b.words) : covers(b.words, a.words);
}

/** True when this cell marks its row. */
function marked(column: string, value: string): boolean {
  if (MESSAGE_COLUMNS.has(column)) return false;
  // A column that is itself called "do_not_contact" (or DNC): anything but an empty cell or a "no" is the mark.
  if (column === 'dnc' || findMark(column)) return !NO.test(value.trim());
  // "opted out" in a column about the recording is about the recording. Any other mark in it counts.
  const about = /record|consent|photo|video|transcript/.test(column) ? value.replace(/opted[\s_-]*out|unsubscribed/giu, ' ') : value;
  if (findMark(about)) return true;
  return (SHORT_MARK.test(value) || patterns().shortAfter.test(value)) && !NAME_COLUMNS.has(column) && !IDENTITY_COLUMN.test(column);
}

/** The person a row is about: its name column, or its first and last name columns together. */
function rowName(header: string[], cells: string[]): string {
  const values = (set: Set<string>) => header.map((h, c) => (set.has(h) ? (cells[c] ?? '').trim() : '')).filter(Boolean);
  const candidates = [...values(NAME_COLUMNS), `${values(FIRST_NAME)[0] ?? ''} ${values(LAST_NAME)[0] ?? ''}`.trim()].filter(Boolean);
  return candidates.find((v) => personName(v)?.full) ?? candidates.find((v) => personName(v)) ?? candidates[0] ?? '';
}

function isNameWord(w: string): boolean {
  return /^\p{L}[\p{L}'’.-]*$/u.test(w) && (/^\p{Lu}/u.test(w) || !/[\p{Lu}\p{Ll}]/u.test(w) || NAME_PARTICLES.has(w.toLowerCase()));
}

/** The name a piece of a notes line starts with: "Nabil Almustafa asked us to stop" gives "Nabil Almustafa". Empty when there is none. */
function leadingName(text: string): string {
  const words = text.replace(/^[\s:\-–—'’.]+|[\s:\-–—'’.!?]+$/g, '').split(/\s+/);
  // A text all in capitals does not show where the name ends: there an everyday word ends it.
  const shouted = /\p{Lu}/u.test(text) && !/\p{Ll}/u.test(text);
  const end = words.findIndex((w) => !isNameWord(w) || (shouted && PLAIN_WORDS.has(w.toLowerCase())));
  const run = words.slice(0, end < 0 ? words.length : end);
  while (run.length > 0 && NAME_PARTICLES.has((run[run.length - 1] as string).toLowerCase())) run.pop();
  if (run.every((w) => PLAIN_WORDS.has(w.toLowerCase()))) return '';
  return run.length >= 2 && run.length <= 6 ? run.join(' ') : '';
}

/** Text without what is not part of a name: brackets, addresses, emphasis marks, and the full stop of "Dr." or "M.". */
function bareText(text: string): string {
  return text
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1') // a link keeps its text
    .replace(/\([^)]*\)?|\[[^\]]*\]?|<[^>]*>?/g, ' ')
    .replace(/(?<=\p{L})['’]s(?!\p{L})/gu, ' ,') // "Nabil Almustafa's team" names Nabil Almustafa
    .replace(ADDRESSES, ' ')
    .replace(/[*_~`"“”]+/g, ' ')
    .replace(/(?<!\p{L})(\p{L}{1,2}|dr|eng|engr|mrs|prof|phd)\./giu, '$1 ');
}

/** One statement of a text, in the pieces that commas and "and" make, and whether a full stop ended the one before it. */
interface Statement {
  pieces: string[];
  afterStop: boolean;
}

/** The statements of a text, cut where a colon, a full stop or a spaced dash ends one. */
function statements(text: string): Statement[] {
  const parts = bareText(text)
    .replace(/^[\s:;,.!?'’–—-]+/, '')
    .split(/(:|[.!?](?:\s|$)|\s[-–—]\s)/);
  const out: Statement[] = [];
  let afterStop = false;
  parts.forEach((part, i) => {
    if (i % 2 === 1) {
      afterStop = /^[.!?]/.test(part);
      return;
    }
    const found = part.split(/,|;|&|\/|\||(?<!\p{L})(?:and|or)(?!\p{L})/iu).map((p) => p.replace(SEPARATORS_AT_END, '').replace(/\s+/g, ' ').trim()).filter(Boolean);
    if (found.length > 0) out.push({ pieces: found, afterStop });
  });
  return out;
}

/** The names a text consists of, with nothing else beside them: "Nabil Almustafa and Omar Haddad", "Examco - Nabil Almustafa". */
function onlyNames(text: string): string[] {
  const parts = statements(text).flatMap((x) => x.pieces);
  return parts.every((p) => p.split(' ').every(isNameWord)) ? parts.map(leadingName).filter(Boolean) : [];
}

const PLAIN_WORDS = new Set(
  `the an any anyone anybody everyone someone nobody before after until till on in at by for from with via or and but if when while unless again anymore more
  him her them me us you it this that these those please now yet ever same twice people person persons prospects prospect companies suppliers new old all other
  others their his our your directly further here there see list below above asked said told is are was were be been has have had do does did not no we they who
  he she because since as during without through within throughout against between among its hers due despite although though about regarding concerning per except
  whenever where why how which what whose into onto off out over under up down back away later soon today tomorrow yesterday week month year pending so also only just`
    .split(/\s+/)
    .filter(Boolean),
);

/** A name written without capitals, where a name is expected: "do not contact nabil almustafa". */
function plainName(text: string): string {
  const words = (statements(text)[0]?.pieces[0] ?? '').split(/\s+/).filter(Boolean);
  if (words.length < 2 || words.length > 4) return '';
  return words.every((w) => /^\p{L}[\p{L}'’-]*$/u.test(w) && !PLAIN_WORDS.has(w.toLowerCase()) && !DESK_WORDS.has(w.toLowerCase())) ? words.join(' ') : '';
}

/** A notes line without the date it starts with ("12 Nov: ...", "2026-11-12 09:15 ..."). */
function withoutDate(line: string): string {
  const m = DATE_AT_START.exec(line);
  return m && /\d/.test(m[0]) ? line.slice(m[0].length) : line;
}

export interface BlockedPerson {
  /** As written in the files; several spellings are joined with " / ". Empty when the marks gave only addresses. */
  name: string;
  /**
   * False when the name is on rows of too many organisations to be surely one person: then the addresses block,
   * and mail under that name from an address Relay does not know is not caught.
   */
  nameUsed: boolean;
  addresses: string[];
  /** Where the marks are, for the founder: "email-sent-<day>.csv row 47". */
  where: string[];
}

export interface BlockedMatch {
  /** For a note to the founder: "Nabil Almustafa (nabil.almustafa@example.com)". */
  who: string;
  by: 'address' | 'name';
}

export interface BlockedOrganisation {
  /** As written; empty when only the address told. */
  name: string;
  /** Every address at these mail domains is blocked. Never a free mail service. */
  domains: string[];
  where: string;
}

export interface Blocked {
  people: BlockedPerson[];
  /** Organisations marked as a whole. Their listed people are among `people` too. */
  organisations: BlockedOrganisation[];
  /** "Whole organisation" lines that give only a free mail service: they need an email address. */
  needsAddress: string[];
  /** Marks that block nobody: no address and no full name with them. The founder is told. */
  unusable: string[];
  /** What Relay passed over or could use only in part. No alarm: shown by `relay blocked`. */
  notices: string[];
  /** Of the notices, those about a person who may be meant and is not blocked: the founder gets a note about them. */
  unsure: string[];
  /** The blocked person this address or name is, or null. The address decides first, then the name. */
  match(address: string, name?: string): BlockedMatch | null;
}

interface Named {
  name: string;
  person: PersonName;
}

interface Mark {
  /** Null when the mark gave only addresses. */
  named: Named | null;
  addresses: string[];
  where: string;
}

interface Entry {
  names: Named[];
  addresses: Set<string>;
  /** The mail domains of the marks' own addresses: a job title counts only there. */
  domains: Set<string>;
  where: string[];
  /** Above zero: the number of mail domains the name was found at; the name is then not used for unknown addresses. */
  common: number;
}

interface Table {
  file: string;
  header: string[];
  rows: string[][];
}

function relative(file: string): string {
  return path.relative(stage02(), file) || file;
}

function cannotRead(file: string, e: unknown): RelayError {
  if (e instanceof RelayError) return e;
  return new RelayError('cannot_read', `Cannot read ${relative(file)} (${(e as NodeJS.ErrnoException).code ?? 'error'}), so the do-not-contact marks cannot be checked. Nothing sent.`);
}

/** The folder's tables and top-level notes files. Three folders down at most; links are followed; hidden folders are skipped. */
function listFiles(): { tables: string[]; notes: string[] } {
  const tables: string[] = [];
  const notes: string[] = [];
  const walk = (dir: string, depth: number) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (e) {
      throw cannotRead(dir, e);
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
      const full = path.join(dir, entry.name);
      const lower = entry.name.toLowerCase();
      let isDir = entry.isDirectory();
      let isFile = entry.isFile();
      if (entry.isSymbolicLink()) {
        try {
          const st = fs.statSync(full);
          isDir = st.isDirectory();
          isFile = st.isFile();
        } catch (e) {
          // A link to nowhere: a table or the autopilot's state file (it holds marks) that cannot be read is an
          // error, anything else is passed over.
          if (lower.endsWith('.csv') || (depth === 0 && lower === 'autopilot-state.md')) throw cannotRead(full, e);
          continue;
        }
      }
      if (isDir) {
        if (depth < 3) walk(full, depth + 1);
      } else if (isFile) {
        if (lower.endsWith('.csv')) tables.push(full);
        else if (depth === 0 && lower.endsWith('.md')) notes.push(full);
      }
    }
  };
  walk(stage02(), 0);
  return { tables, notes };
}

function readText(file: string): string {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch (e) {
    throw cannotRead(file, e);
  }
}

/** The people Relay never blocks: the founder and the recording witness, by name. */
function protectedNames(): PersonName[] {
  const names: string[] = [];
  try {
    names.push(config().gmail.name ?? '');
    names.push(calendarSettings().witness.name);
  } catch {
    // No settings: nobody is protected by name.
  }
  return names.map(personName).filter((n): n is PersonName => n !== null);
}

/** What a notes line with the words in it says. */
interface Note {
  names: string[];
  addresses: string[];
  /** The words stand alone on the line: the list under it holds the people. */
  opens: boolean;
  /** A rule for everybody ("do not contact anyone on Fridays"), not one person. */
  general: boolean;
  /** The one of the names that is only a guess: plain words where a name could stand. */
  guess: string;
  /** Names further on in the line that were not taken for a marked person. */
  passed: string[];
}

/** What stands after the words in a rule for everybody. */
const GENERAL_RULE = /^\s+(?:any\p{L}*|every\p{L}*|people|prospects|companies|customers|the\s+same|more\s+than|twice|on|before|after|during|without|by|via|until|in|at|from)(?!\p{L})/iu;
/** A line in a do-not-contact list that says the opposite about its people. */
const FINE = /^[^\p{L}]*(?:(?:fine|ok|okay|good|safe|allowed|free|possible)\s+to\s+(?:contact|e-?mail|write)|(?:can|may)\s+(?:be\s+)?contact)/iu;
/** Words that keep such a title inside the list: "Contacted and refused". */
const STILL_STOP = /(?<!\p{L})(?:refus|stop|declin|reject|complain|unsubscrib|remov|block|angry|(?:no|not|never|opted)(?!\p{L}))/iu;
/** Words of a title that begins another list: "Booked calls", "Already contacted", "Next steps". */
const OTHER_LIST =
  /(?<!\p{L})(?:booked|bookings?|calls?|contacted|replied|repl(?:y|ies)|answered|sent|confirmed|interview(?:s|ed)?|meetings?|follow|next|pending|waiting|done|active|leads|fine|ok|okay|allowed|open|scheduled|agreed|interested)(?!\p{L})/iu;

/** "…; whole organisation": the mark is for everybody there. Without these words a mark is for the person alone. */
const WHOLE = /(?<!\p{L})whole[\s_-]+organi[sz]ation(?!\p{L})/iu;
const NOT_WHOLE = /(?<!\p{L})(?:not|n['’]t)\s+(?:for\s+)?(?:the\s+|their\s+)?whole[\s_-]+organi[sz]ation/iu;
const saysWhole = (text: string): boolean => WHOLE.test(text) && !NOT_WHOLE.test(text);
const withoutWhole = (text: string): string => (saysWhole(text) ? text.replace(new RegExp(WHOLE.source, 'giu'), ' ') : text);
/** Mail anybody can have: its domain says nothing about where a person works. */
export const FREE_MAIL = /^(?:(?:gmail|googlemail|outlook|hotmail|live|msn|yahoo|ymail|rocketmail|icloud|me|mac|aol|proton|protonmail|gmx|mail|yandex|zoho|fastmail|tutanota|tuta|hey|qq|163|126)\.(?:com|net|org|me|[a-z]{2}|com?\.[a-z]{2})|pm\.me)$/;

/**
 * The organisation and the bare mail domains written in "(Examco, omar@examco.example.com; whole organisation)" or in
 * "(Examco, examco.example.com; whole organisation)".
 */
function writtenOrganisation(line: string): { name: string; domains: string[] } {
  let depth = 0;
  let from = 0;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '(' && depth++ === 0) from = i + 1;
    if (line[i] !== ')' || depth === 0 || --depth > 0) continue;
    const inside = line.slice(from, i);
    if (!saysWhole(inside)) continue;
    const domains: string[] = [];
    const rest = withoutWhole(inside)
      .replace(ADDRESSES, ' ')
      // A part that is nothing but a domain: "examco.example.com" or "@examco.example.com".
      .split(/([,;])/)
      .filter((part) => {
        const domain = /^\s*@?((?:[a-z0-9-]+\.)+[a-z]{2,})\s*$/i.exec(part)?.[1];
        if (domain) domains.push(domain.toLowerCase());
        return !domain;
      })
      .join('');
    const name = rest.replace(/\s+/g, ' ').replace(/^[\s,;:.–—-]+|[\s,;:–—-]+$/g, '');
    // The example form itself names nobody.
    return { name: /^<.*>$|^organi[sz]ation$/i.test(name) ? '' : name, domains };
  }
  return { name: '', domains: [] };
}

/** One organisation under two writings: the same words, or all words of the shorter one, when they say something. */
function sameOrganisation(a: string, b: string): boolean {
  const [x, y] = [wordsOf(a), wordsOf(b)];
  const [small, big] = x.length <= y.length ? [x, y] : [y, x];
  if (small.length === 0 || (small.length < big.length && small.every((w) => w.desk))) return false;
  return covers(small, big);
}

/** A mark that says "whole organisation". */
interface Whole {
  line: string;
  where: string;
}

function load(): { marks: Mark[]; unusable: string[]; notices: string[]; unsure: string[]; tables: Table[]; organisations: BlockedOrganisation[]; needsAddress: string[] } {
  const files = listFiles();
  const marks: Mark[] = [];
  const unusable: string[] = [];
  const notices: string[] = [];
  const unsure: string[] = [];
  const tables: Table[] = [];
  /** Every person and organisation the tables name. */
  const people = new Map<string, Named>();
  const organisations = new Map<string, Set<string>>();
  const never = protectedNames();
  const wholes: Whole[] = [];

  const isOrganisation = (n: Named) =>
    ![...people.values()].some((p) => sameName(p.person, n.person)) && [...organisations.values()].some((o) => n.person.words.every((w) => o.has(w.full)));

  /** Returns true when the mark blocks someone. */
  const take = (names: string[], addresses: string[], where: string, fromNotes = false): boolean => {
    const all: Named[] = [];
    for (const name of names) {
      const person = personName(name);
      if (person && !all.some((n) => n.person.key === person.key)) all.push({ name: name.replace(/\s+/g, ' ').trim(), person });
    }
    const named = all.filter((n) => !never.some((p) => sameName(p, n.person)));
    if (named.length === 0 && addresses.length === 0) {
      unusable.push(all.length > 0 ? `${where} (it names you or your recording witness, whom Relay never blocks)` : where);
      return false;
    }
    // "Do not contact Examco Corporation": the name is blocked as a name, but Relay cannot block a whole organisation.
    if (fromNotes && addresses.length === 0 && named.every(isOrganisation)) {
      for (const n of named) unusable.push(`${where} ("${n.name}" is an organisation in your tables: Relay blocks people, so mark each person's row)`);
    }
    if (named.length === 0) marks.push({ named: null, addresses, where });
    else for (const n of named) marks.push({ named: n, addresses, where });
    return true;
  };

  const markedRows: { file: string; header: string[]; cells: string[]; row: number }[] = [];
  for (const file of files.tables) {
    const all = parseTableStrict(readText(file), relative(file));
    const header = (all[0] ?? []).map((h) => h.trim().toLowerCase().replace(/[\s-]+/g, '_'));
    const rows = all.slice(1);
    tables.push({ file, header, rows });
    const orgColumns = header.map((h, c) => (ORG_COLUMN.test(h) ? c : -1)).filter((c) => c >= 0);
    rows.forEach((cells, i) => {
      const name = rowName(header, cells);
      const person = personName(name);
      if (person && !people.has(person.key)) people.set(person.key, { name, person });
      for (const c of orgColumns) {
        const words = nameWords(cells[c] ?? '');
        if (words.length > 0) organisations.set(words.join(' '), new Set(words));
      }
      if (cells.some((v, c) => marked(header[c] ?? '', v))) markedRows.push({ file, header, cells, row: i + 2 });
      else if (cells.some((v, c) => !MESSAGE_COLUMNS.has(header[c] ?? '') && SOFT.test(v))) notices.push(`${relative(file)} row ${i + 2}: "do not follow up" or "do not email" there goes on with something else, so it was not taken for a mark`);
    });
  }
  for (const { file, header, cells, row } of markedRows) {
    const addresses: string[] = [];
    cells.forEach((v, c) => {
      if (MESSAGE_COLUMNS.has(header[c] ?? '')) return;
      for (const a of addressesIn(v)) if (!addresses.includes(a)) addresses.push(a);
    });
    const name = rowName(header, cells);
    take(name ? [name] : [], addresses, `${relative(file)} row ${row}`);
    const says = cells.find((v, c) => !MESSAGE_COLUMNS.has(header[c] ?? '') && saysWhole(v));
    if (says !== undefined) wholes.push({ line: says, where: `${relative(file)} row ${row}` });
  }

  /** People of the tables with two words of their name side by side in this text, whatever its capitals. */
  const knownIn = (text: string): string[] => {
    const words = wordsOf(bareText(text), true);
    const pairs = words.slice(1).map((w, i) => [words[i] as Word, w]);
    return [...people.values()].filter((p) => p.person.full && pairs.some((pair) => !pair[0]?.desk && !pair[1]?.desk && covers(pair, p.person.words))).map((p) => p.name);
  };
  const isPerson = (name: string): boolean => {
    const person = personName(name);
    return person !== null && [...people.values()].some((p) => p.person.full && sameName(p.person, person));
  };
  const isOrg = (name: string): boolean => {
    const words = wordsOf(name);
    return words.some((w) => w.job) || (words.length > 0 && !isPerson(name) && [...organisations.values()].some((o) => words.every((w) => o.has(w.full))));
  };
  /**
   * The names a notes line gives. "Examco Corporation: Nabil Almustafa, asked to stop" gives both: after an organisation the
   * next statement is read too, and after any name a next one that is nothing but a name. A name further on that is
   * not taken ("Nabil Almustafa - Lina Saleh handles Examco") goes to `passed`.
   */
  const namesOn = (text: string, passed: string[] = []): string[] => {
    const out: string[] = [];
    let known = false;
    let org = true;
    for (const s of statements(text)) {
      const names = s.pieces.map(leadingName).filter(Boolean);
      const single = s.pieces.every((p) => p.split(' ').every(isNameWord));
      if (names.length === 0) {
        if (out.length === 0 && single) continue; // "Examco: Nabil Almustafa"
        break;
      }
      if (out.length > 0 && (known || !(org || (single && !s.afterStop)))) {
        if (!known) passed.push(...names);
        break;
      }
      out.push(...names);
      known = names.some(isPerson);
      org = names.every(isOrg);
    }
    return out;
  };
  /** The people a piece of text names: as written with capitals, or else as the tables know them. */
  const peopleIn = (text: string, passed: string[] = []): string[] => {
    const out = namesOn(text, passed);
    return out.length > 0 ? out : knownIn(text);
  };

  /**
   * What a notes line marks, or null when the words are not on it as an instruction.
   *   "DO NOT CONTACT: Omar Haddad (omar@example.com), asked to stop"    the person after the words, every address on the line
   *   "Examco Corporation: do not contact Omar Haddad"                      the same: the person straight after the words
   *   "Omar Haddad: do not contact because he complained"              a name alone before the words, whatever follows
   *   "Called twice; do not contact him. omar@example.com"                what follows the words
   *   "wrote to omar@example.com, who said do not contact me again"       nobody after the words: who stands before them
   * Two to four plain words after the words may be a name in small letters: they count, and the founder can see that.
   */
  const readNote = (line: string, heading: boolean): Note | null => {
    const text = withoutDate(line).replace(/^[^\p{L}\p{N}(<]+/u, '');
    const start = patterns().markAtStart.exec(text);
    const short = patterns().shortAfter.exec(text);
    const m = start ? { start: 0, end: start[0].length } : (findMark(text) ?? (short ? { start: short.index, end: short.index + 3 } : null));
    if (!m) return null;
    const before = text.slice(0, m.start);
    const after = text.slice(m.end);
    const passed: string[] = [];
    const note = (names: string[], addresses: string[], guess = ''): Note => ({ names: [...new Set(guess ? [...names, guess] : names)], addresses, guess, passed, opens: false, general: false });
    const lead = bareText(before).replace(SEPARATORS_AT_END, '').replace(/\s+/g, ' ').trim();
    // Whom the words are about: the name straight after them. In capitals, or in small letters, that is a guess.
    const straight = lead === '' || /^\s+\p{L}/u.test(after);
    const direct = straight ? namesOn(after, passed) : [];
    const guess = straight && direct.length === 0 ? plainName(after) : '';
    const shouted = direct.length > 0 && !/\p{Ll}/u.test(after);
    if (lead === '') {
      // "Never contact the Examco team again: Nabil Almustafa": the name may come after a colon.
      const later = direct.length > 0 ? [] : statements(after).slice(1).filter((x) => !x.afterStop).flatMap((x) => x.pieces.map(leadingName).filter(Boolean));
      const known = direct.length > 0 ? [] : knownIn(after);
      const names = direct.length > 0 ? direct : known.length > 0 ? known : later;
      const addresses = addressesIn(line);
      if (names.length > 0 || guess || addresses.length > 0) return note(names, addresses, guess);
      return { ...note([], []), opens: !/\p{L}/u.test(after.replace(/(?<!\p{L})any\s?more(?!\p{L})/iu, '')), general: GENERAL_RULE.test(after) };
    }
    // "Omar Haddad: do not contact Nabil Almustafa": about Nabil, when the tables know him.
    if (direct.some(isPerson)) return note(direct, addressesIn(after));
    const alone = onlyNames(before);
    if (alone.length > 0) return note([...alone, ...direct], addressesIn(line), guess || (direct[0] ?? ''));
    // "... asked: do not contact Examco Catering": not surely a person, so who stands before the words counts too.
    const sure = !shouted && direct.some((n) => personName(n)?.full);
    if (sure) return note(direct, addressesIn(after));
    const sayers = [...new Set([...knownIn(before), ...namesOn(before)])];
    if (sayers.length > 0) return note([...sayers, ...direct], addressesIn(line), guess);
    const names = [...direct, ...peopleIn(after)];
    const addresses = addressesIn(after);
    if (names.length > 0 || addresses.length > 0) return note(names, addresses);
    const last = note([], addressesIn(line), guess);
    // "## People marked do not contact": a heading that names nobody opens the list under it.
    return { ...last, general: /^(?:reminder|rules?|note|nb|important|general|policy|process|always|we|please)$/i.test(lead) && GENERAL_RULE.test(after), opens: heading && last.names.length === 0 && last.addresses.length === 0 && !/\p{L}/u.test(after) };
  };

  const tellPassed = (passed: string[], where: string) => {
    if (passed.length === 0) return;
    const line = `${where}: "${passed.join('", "')}" stands further on in the line and was not taken for a marked person`;
    notices.push(line);
    unsure.push(line);
  };

  for (const file of files.notes) {
    // "## Do not contact" and a line that is just the words open a list of people: its lines are read as marks.
    let open: { kind: 'heading' | 'list'; level: number; where: string; found: number; last: number } | null = null;
    const close = () => {
      if (open && open.found === 0) unusable.push(`${open.where} (no person is listed under it)`);
      open = null;
    };
    const counted = (ok: boolean) => {
      if (ok && open) open.found++;
    };
    const lines = readText(file).split(/\r?\n/);
    lines.forEach((raw, i) => {
      if (!raw.trim()) return;
      const where = `${relative(file)} line ${i + 1}`;
      const heading = HEADING.exec(raw);
      const level = heading ? (heading[1] as string).length : 0;
      // A list ends at a heading of its own level or above, at a ruled line, and at a bold title that names nobody.
      if (heading && open && (open.kind === 'list' || level <= open.level)) close();
      if (RULE.test(raw)) return close();
      const isItem = LIST_ITEM.test(raw);
      const isTable = /^\s*\|/.test(raw);
      const written = (heading ? (heading[2] as string) : raw).replace(LIST_MARKER, '');
      // The two words are not a name: the line is read without them, and the organisation is dealt with below.
      if (saysWhole(written)) wholes.push({ line: written, where });
      const line = withoutWhole(written);
      // Under a line that is just the words: list lines, and the names on the lines straight below it.
      if (open?.kind === 'list' && !isItem && !(open.last === i - 1 && namesOn(line).length > 0)) close();
      if (open) open.last = i;
      const note = readNote(line, heading !== null);
      if (note) {
        if (note.opens) {
          if (!open || !heading) close();
          open ??= { kind: heading ? 'heading' : 'list', level, where, found: 0, last: i };
          return;
        }
        if (heading && !open && /^[^\p{L}]*$/u.test(withoutDate(line).slice(0, findMark(withoutDate(line))?.start ?? 0))) open = { kind: 'heading', level, where, found: 0, last: i };
        if (note.names.length === 0 && note.addresses.length === 0) {
          if (note.general) notices.push(`${where}: read as a rule for everybody, so it blocks no one person`);
          else if (!heading) unusable.push(where);
          return;
        }
        if (note.guess && !isPerson(note.guess) && !isOrg(note.guess)) notices.push(`${where}: "${note.guess}" was taken for a name`);
        tellPassed(note.passed, where);
        counted(take(note.names, note.addresses, where, true));
        return;
      }
      if (SOFT.test(line) && (namesOn(line).length > 0 || knownIn(line).length > 0)) notices.push(`${where}: "do not follow up" or "do not email" there goes on with something else, so it was not taken for a mark`);
      if (!open) return;
      if (FINE.test(line)) {
        notices.push(`${where}: passed over, it says that contact is fine`);
        return;
      }
      const body = withoutDate(line);
      const passed: string[] = [];
      const names = isTable ? raw.split('|').flatMap((cell) => peopleIn(cell)) : peopleIn(body, passed);
      tellPassed(passed, where);
      const addresses = addressesIn(line);
      // "**Booked calls**", "Already contacted:": another list begins here. Any other title is a group within this one.
      const title = !heading && (BOLD_LINE.test(raw) || (!isItem && !isTable && /:[\s*_]*$/.test(line)));
      if (title && addresses.length === 0 && OTHER_LIST.test(line) && !STILL_STOP.test(line) && !names.some(isPerson)) {
        notices.push(`${where}: the do-not-contact list ends here`);
        return close();
      }
      if (names.length === 0 && isItem && plainName(body)) {
        names.push(plainName(body));
        if (!isPerson(plainName(body))) notices.push(`${where}: "${plainName(body)}" was taken for a name`);
      }
      if (names.length > 0 || addresses.length > 0) return counted(take(names, addresses, where, true));
      // A list line that names nobody is an alarm; a sentence, a sub-heading or a table's own heading is only noted.
      if (isItem) unusable.push(where);
      else if (!heading && !/^[\s|:–-]+$/.test(raw)) notices.push(`${where}: passed over, it names nobody Relay can recognise`);
    });
    close();
  }

  // Whole organisations: everybody the tables list there, and every address at its own mail domains.
  const blockedOrganisations: BlockedOrganisation[] = [];
  const needsAddress: string[] = [];
  const rows = tables.flatMap((t) => {
    const orgColumns = t.header.map((h, c) => (ORG_COLUMN.test(h) ? c : -1)).filter((c) => c >= 0);
    return t.rows.map((cells) => ({
      name: rowName(t.header, cells),
      organisations: orgColumns.map((c) => (cells[c] ?? '').trim()).filter(Boolean),
      addresses: cells.flatMap((v, c) => (MESSAGE_COLUMNS.has(t.header[c] ?? '') ? [] : addressesIn(v))),
    }));
  });
  const workDomains = (addresses: string[]) => [...new Set(addresses.map(domainOf).filter((d) => d && !FREE_MAIL.test(d)))];
  for (const { line, where } of wholes) {
    const { name: written, domains: bare } = writtenOrganisation(line);
    // "DO NOT CONTACT Examco Corporation (Examco Corporation, examco.example.com; …)": the organisation's name is not a person's.
    for (let i = marks.length - 1; i >= 0; i--) {
      const m = marks[i] as Mark;
      if (m.where === where && m.named && written && m.addresses.length === 0 && sameOrganisation(m.named.name, written)) marks.splice(i, 1);
    }
    const own = marks.filter((m) => m.where === where);
    // Words in a sentence that marks nobody and names no organisation are only words.
    if (own.length === 0 && !((written || bare.length > 0) && (findMark(line) || patterns().shortAfter.test(line)))) continue;
    const addresses = [...new Set([...own.flatMap((m) => m.addresses), ...addressesIn(line)])];
    const known = new Set(addresses.map(canon));
    // The marked person's own rows: by address, and by name only when no address is known.
    const theirs = rows.filter((r) =>
      known.size > 0 ? r.addresses.some((a) => known.has(canon(a))) : own.some((m) => m.named && personName(r.name) && sameName(m.named.person, personName(r.name) as PersonName)),
    );
    const names = [...new Set([written, ...theirs.flatMap((r) => r.organisations)].filter(Boolean))];
    const colleagues = rows.filter((r) => r.organisations.some((o) => names.some((n) => sameOrganisation(o, n))));
    const given = bare.filter((d) => !FREE_MAIL.test(d));
    let domains = [...new Set([...given, ...workDomains([...addresses, ...theirs.flatMap((r) => r.addresses)])])];
    if (domains.length === 0) domains = workDomains(colleagues.flatMap((r) => r.addresses));
    const freeOnly = bare.some((d) => FREE_MAIL.test(d)) && given.length === 0 && addresses.length === 0;
    if (freeOnly) {
      needsAddress.push(where);
      notices.push(`${where}: only a free mail service is written there, which Relay never blocks: the line needs an email address`);
    }
    const listed = [...new Set([...theirs, ...colleagues].flatMap((r) => r.addresses))];
    const elsewhere = listed.filter((a) => !known.has(canon(a)));
    if (domains.length === 0 && colleagues.length === 0) {
      if (!freeOnly) unusable.push(`${where} (it says "whole organisation", but Relay cannot tell which one: write the organisation and a work address)`);
      continue;
    }
    // A line that names only the organisation was reported above as naming nobody; it does block now.
    for (let i = unusable.length - 1; i >= 0; i--) if (unusable[i] === where || unusable[i]?.startsWith(`${where} (`)) unusable.splice(i, 1);
    for (const a of elsewhere) marks.push({ named: null, addresses: [a], where: `${where} (whole organisation)` });
    blockedOrganisations.push({ name: names[0] ?? '', domains, where });
  }
  return { marks, unusable, notices, unsure, tables, organisations: blockedOrganisations, needsAddress };
}

function build(): Blocked {
  const { marks, unusable, notices, unsure, tables, organisations, needsAddress } = load();

  // Marks for one person become one entry. Two different names stay two people even when they share an address
  // (a shared mailbox, or a note that cites the other's address): neither name may be lost.
  const people: Entry[] = [];
  const shares = (p: Entry, mark: Mark) => mark.addresses.some((a) => [...p.addresses].some((b) => canon(a) === canon(b)));
  for (const mark of marks) {
    const named = mark.named;
    let entry: Entry | undefined;
    if (named) entry = people.find((p) => p.names.some((n) => sameName(n.person, named.person))) ?? people.find((p) => p.names.length === 0 && shares(p, mark));
    else entry = people.find((p) => shares(p, mark));
    if (!entry) {
      entry = { names: [], addresses: new Set(), domains: new Set(), where: [], common: 0 };
      people.push(entry);
    }
    if (named && !entry.names.some((n) => n.person.key === named.person.key)) entry.names.push(named);
    for (const a of mark.addresses) {
      entry.addresses.add(a);
      entry.domains.add(domainOf(a));
    }
    if (!entry.where.includes(mark.where)) entry.where.push(mark.where);
  }

  // A blocked name blocks every address the tables list under that name.
  const isNamed = (p: Entry, person: PersonName, addresses: string[]) =>
    p.names.some((n) => sameName(n.person, person) && (!n.person.title || addresses.length === 0 || addresses.some((a) => p.domains.has(domainOf(a)))));
  const found = new Map<Entry, Set<string>>();
  if (people.some((p) => p.names.length > 0)) {
    for (const table of tables) {
      const mailColumns = table.header.map((h, c) => (/mail/.test(h) ? c : -1)).filter((c) => c >= 0);
      if (mailColumns.length === 0) continue;
      for (const cells of table.rows) {
        const person = personName(rowName(table.header, cells));
        if (!person) continue;
        const listed = mailColumns.flatMap((c) => addressesIn(cells[c] ?? ''));
        if (listed.length === 0) continue;
        for (const p of people) {
          if (!isNamed(p, person, listed)) continue;
          const set = found.get(p) ?? new Set<string>();
          for (const a of listed) set.add(a);
          found.set(p, set);
        }
      }
    }
  }
  const shown = (p: Entry) => p.names.map((n) => n.name).join(' / ');
  for (const [p, addresses] of found) {
    const domains = new Set([...addresses].map(domainOf)).size;
    if (domains <= MAX_DOMAINS_TO_BLOCK) for (const a of addresses) p.addresses.add(a);
    if (domains <= MAX_DOMAINS_FOR_A_NAME) continue;
    p.common = domains;
    notices.push(
      domains <= MAX_DOMAINS_TO_BLOCK
        ? `${p.where[0]}: "${shown(p)}" is on rows of ${domains} organisations. All those addresses are blocked, in case it is one person; mail under that name from another address is not recognised`
        : `${p.where[0]}: "${shown(p)}" is on rows of ${domains} organisations, too many for one person. Only the marked rows' own addresses are blocked`,
    );
  }
  // Nothing left to block with: the mark is reported, not dropped.
  for (const p of people) {
    if (p.common > 0 && p.addresses.size === 0) unusable.push(...p.where.map((w) => `${w} (the name there is on rows of ${p.common} organisations, so it cannot tell one person)`));
  }
  // "Restaurant Manager" without an address blocks nobody. It is an alarm, unless its line names a person too.
  const vague = (p: Entry) => p.addresses.size === 0 && p.names.length > 0 && p.names.every((n) => n.person.title);
  for (const p of people.filter(vague)) {
    for (const w of p.where) {
      if (people.some((o) => o !== p && !vague(o) && o.where.includes(w)) || unusable.some((u) => u.startsWith(`${w} (`))) continue;
      unusable.push(`${w} ("${shown(p)}" is a job or an organisation without an address, so it cannot tell one person)`);
    }
  }
  const kept = people.filter((p) => !vague(p) && ((p.common === 0 && p.names.length > 0) || p.addresses.size > 0));

  const byAddress = new Map<string, Entry>();
  for (const p of kept) for (const a of p.addresses) if (!byAddress.has(canon(a))) byAddress.set(canon(a), p);
  const label = (p: Entry, fallback: string): string => {
    const first = [...p.addresses][0];
    const name = shown(p);
    if (name) return first ? `${name} (${first})` : name;
    return first ?? fallback;
  };
  return {
    people: kept.map((p) => ({ name: shown(p), nameUsed: p.common === 0, addresses: [...p.addresses], where: p.where })),
    organisations,
    needsAddress,
    unusable,
    notices,
    unsure,
    match(address: string, name?: string): BlockedMatch | null {
      const raw = address.trim().toLowerCase();
      if (raw && exempt(raw)) return null;
      const hit = raw ? byAddress.get(canon(raw)) : undefined;
      if (hit) return { who: label(hit, raw), by: 'address' };
      const domain = raw.includes('@') ? domainOf(raw) : '';
      const all = domain ? organisations.find((o) => o.domains.some((d) => domain === d || domain.endsWith(`.${d}`))) : undefined;
      if (all) return { who: `${raw} (${all.name || domain}, whole organisation)`, by: 'address' };
      // A display name may carry a whole signature: "Nabil Almustafa, Branch Manager, Examco, Jeddah, Saudi Arabia".
      const person = name ? (personName(name) ?? personName(name.split(/[,|(]|\s[-–—]\s/)[0] ?? '')) : null;
      if (!person) return null;
      const same = kept.find((p) => p.common === 0 && isNamed(p, person, raw ? [raw] : []));
      return same ? { who: label(same, name ?? ''), by: 'name' } : null;
    },
  };
}

function pause(ms: number): void {
  if (ms > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * Who is blocked, read from the files now. Throws `cannot_read` when a file cannot be read or a table has a
 * broken quote (after reading it again twice, in case another session was in the middle of writing it).
 */
export function doNotContact(): Blocked {
  let last: unknown;
  for (let attempt = 0; attempt < retry.times; attempt++) {
    if (attempt > 0) pause(retry.pauseMs);
    try {
      return build();
    } catch (e) {
      last = e;
      if (!(e instanceof RelayError) || e.code !== 'cannot_read') throw e;
    }
  }
  throw last;
}
