// Does somebody ask about their own data: what is held, where their address came from, or to have it deleted?
// Such a message is the founder's to answer. Matched loosely on purpose: a wrong hit costs the founder one note,
// a miss sends an answer to somebody who must not get one from a program.

const DATA = '(?:e-?mail(?: id| address)?|mail(?: id| address)?|address|details|contacts?(?: details| info| information)?|data|name|number|information|info|records?)';
/** "my last email" is a mail that was sent, not the person's data. */
const MY = '\\b(?:my|this)\\b(?! (?:last|previous|latest|new|first|earlier|second|recent|other)\\b)';
/** Up to so many characters of the same sentence. */
const near = (n: number) => `[^.?!\\n]{0,${n}}?`;
// "Why did you not receive my email" is about a mail that got lost, so "receive" counts only with the data itself.
const VERB = `(?:get|got|getting|find|found|obtain\\w*|have|had|receiv\\w+(?=${near(30)}\\b(?:address|contacts?|details|number)\\b)|came across|come across|came by|come by|hold of|collect\\w*|source\\w*|took|take|pick(?:ed)? up|scrap\\w+|know|knew)`;
// "How would you like my data" and "how about ..." ask for a way of doing something.
const HOW = '(?:where|why|how(?! (?:would|do|should|can|shall) (?:you|i|we) (?:like|prefer|want)| about| long| much| many| often))';
const SOURCE = '(?:which|what) (?:source|website|web site|site|list|database|directory|platform)';
const DELETE = '(?:delet|eras|remov|wip|destroy|purg)';

const ENGLISH = [
  // "how did you get my email", "may I ask where you found my details", "from where did you have my address"
  `\\b(?:${HOW}|${SOURCE})\\b${near(60)}\\byou\\b${near(40)}\\b${VERB}\\b${near(40)}${MY}${near(20)}\\b${DATA}\\b`,
  // "how you obtained it", "which website did you take it from"
  `\\b(?:where|how)\\b${near(40)}\\byou\\b${near(20)}\\b(?:obtained|came across|came by)\\b (?:it|them|this)\\b`,
  `\\b${SOURCE}\\b${near(30)}\\b(?:get|got|take|took|find|found)\\b (?:it|them|this|that|my)\\b`,
  `\\b(?:source|origin)\\b (?:of|for) ${near(30)}${MY}${near(20)}\\b${DATA}\\b`,
  // "how did you find me", "how you came to know about me"
  `\\b(?:how|where) (?:did|do|have) you (?:ever )?(?:find|found|get|got|reach|obtain\\w*) (?:hold of )?me\\b`,
  `\\b(?:how|where)\\b${near(40)}\\byou\\b${near(20)}\\b(?:came to know|come to know|know|knew|heard|hear|learnt|learned) (?:about|of) me\\b`,
  `\\bdid you (?:buy|purchase|scrape|harvest)\\b${near(30)}${MY}${near(20)}\\b${DATA}\\b`,
  // "where did my address come from", "where is my data stored"
  `\\b(?:where|how)\\b${near(30)}\\bmy\\b${near(20)}\\b${DATA}\\b${near(30)}\\b(?:come|came|from|stored|kept|held|saved|ended up|landed)\\b`,
  `\\bwho (?:gave|sent|shared|passed|provided|forwarded)\\b${near(30)}\\b(?:my|this)\\b${near(20)}\\b${DATA}\\b`,
  // "please delete my data", "remove my email from your list", "I want my details erased"
  `\\b${DELETE}\\w*\\b${near(30)}\\b(?:my|any of my|all my)\\b${near(20)}\\b${DATA}\\b`,
  `\\bmy\\b${near(20)}\\b${DATA}\\b (?:please )?(?:(?:is|are|be|to be|should be|must be|can be|gets?) )?${DELETE}\\w*ed\\b`,
  `\\b${DELETE}\\w*\\b (?:everything|all) (?:that )?you (?:have|hold|store|keep)\\b${near(20)}\\b(?:on|about) me\\b`,
  `\\b${DELETE}\\w*\\b${near(20)}\\bme\\b${near(20)}\\b(?:database|records|systems?|files|crm)\\b`,
  // "what data do you hold about me", "a copy of the personal data you hold on me", "what do you know about me"
  `\\b(?:data|information|info|details|records?)\\b${near(30)}\\byou\\b${near(20)}\\b(?:hold|have|keep|kept|store|stored|got|collected|process)\\b${near(20)}\\b(?:on|about) me\\b`,
  `\\bwhat\\b${near(40)}\\byou\\b${near(20)}\\b(?:hold|know|keep|store|have)\\b${near(20)}\\b(?:on|about) me\\b`,
  `\\bcopy of (?:all )?(?:of )?(?:my|the) personal (?:data|information)\\b`,
  `\\bdo you (?:still )?(?:store|hold|keep|process|collect)\\b${near(30)}\\b(?:information|info|data|details|records?)\\b${near(20)}\\b(?:on|about) me\\b`,
  `\\bright to be forgotten\\b`,
  `\\b(?:legal basis|lawful basis)\\b${near(60)}\\b(?:my|personal)\\b${near(20)}\\b(?:data|information)\\b`,
  `\\b(?:GDPR|PDPL|data subject|subject access)\\b`,
].map((pattern) => new RegExp(pattern, 'i'));

// Arabic: a word for the person's own data near a word for getting, holding or deleting it.
const MINE = '(?:بريدي|إيميلي|ايميلي|إميلي|اميلي|عنواني|رقمي|جوالي|بياناتي|معلوماتي|اسمي|عنوان بريدي|البريد الخاص بي|البيانات الخاصة بي)';
const DOING = '(?:حصلت|حصلتم|حصولكم|حصولك|تحصلت|جبت|جبتم|لقيت|لقيتم|وجدت|وجدتم|أخذت|اخذت|أعطاك|اعطاك|أعطاكم|اعطاكم|عطاك|احذف|احذفوا|تحذف|تحذفون|حذف|امسح|امسحوا|تمسح|تمسحون|مسح|أزل|ازل|أزيلوا|تشيل|تزيل|إزالة|ازالة|تحتفظ|تحتفظون|تخزن|تخزنون|من أين|من وين)';
// "Did my email reach you?" and "you have my number" ask nothing about data, so these need a question word.
const HOW_AR = '(?:كيف|من وين|من أين|منين|ليش|لماذا)';
const WITH_HOW = '(?:وصلك|وصلكم|وصلت إلى|وصلتم|عندك|عندكم|لديك|لديكم|صار عندك|صار عندكم)';
const word = (w: string) => `(?<![\\p{L}])[وفل]?${w}(?![\\p{L}])`;
const GAP = '[^.؟?!\\n]{0,40}?';
const ARABIC = [
  `${word(DOING)}${GAP}${MINE}`,
  `${MINE}${GAP}${word(DOING)}`,
  `${word(HOW_AR)}${GAP}${word(WITH_HOW)}${GAP}${MINE}`,
  `${word(HOW_AR)}${GAP}${MINE}${GAP}${word(WITH_HOW)}`,
  // "how did you reach me?"
  `${word('كيف')} ?(?:وصلت|وصلتوا|وصلتم|وصلتو|حصلت|حصلتم|عرفت|عرفتوا|عرفتم|عرفتو) (?:لي|إلي|الي|عني)(?![\\p{L}])`,
  // "what data do you hold about me?"
  `(?:البيانات|المعلومات)${GAP}${word('(?:تحتفظون|تحتفظ|تخزنون|تخزن|لديكم|عندكم)')}${GAP}عني(?![\\p{L}])`,
  `(?:الحق في النسيان)`,
].map((pattern) => new RegExp(pattern, 'u'));

/** A text as it is matched: one line for each paragraph, short forms written out. */
const said = (text: string) =>
  text
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[ \t\r\u00a0]+/g, ' ')
    .replace(/\n(?!\n)/g, ' ')
    .replace(/\bu\b/gi, 'you')
    .replace(/\bur\b/gi, 'your')
    .replace(/\badress\b/gi, 'address')
    .replace(/\bwere did\b/gi, 'where did');

export function asksAboutData(text: string): boolean {
  const plain = said(text);
  return [...ENGLISH, ...ARABIC].some((pattern) => pattern.test(plain));
}

// A second net under Claude's instructions, for a request to stop. A match costs a draft only: nothing is sent or
// booked, and the founder gets a note that the mail MAY ask to stop. It never marks anybody by itself. So it is fairly
// wide, and still leaves alone "don't hesitate to contact me" or "don't email me, call me".
const NO = "(?:do not|don't|dont|never)";
/** "if you don't email me", "they never write to us", "I never contact": nothing is asked of the founder there. */
const ASKED = '(?<!\\b(?:if|unless|when|in case|why|they|i|we|he|she) (?:you |we |i )?)';
const WHO = '(?:me|us|our (?:team|company|office|staff))';
const MAILS = '(?:e-?mails?|messages?|mails?)';
const MORE = '(?:(?:any|these|those|your|the) )?(?:(?:more|further|other) )?';
const PLEASE = '(?:please |pls |plz |kindly |just )?';
/** An order that is the whole sentence, or stands alone behind a comma. */
const ALONE = `(?:^|[,:] ?|\\band )${PLEASE}`;

const ORDERS = [
  `${ASKED}\\b${NO} (?:ever )?(?:contact|e-?mail|mail|message|write(?: to)?|reach out to) ${WHO}\\b`,
  `${ASKED}\\b${NO} (?:e-?mail|mail|message|contact|write|reply|reach out|follow up)(?: (?:to |with )?(?:me|us))?(?= (?:again|agian|any ?more|further)\\b|[ )"']*$)`,
  `${ASKED}\\b${NO} send ${WHO} ${MORE}${MAILS}\\b`,
  `${ASKED}\\b(?:stop|cease|quit) (?:e-?mailing|mailing|messaging|contacting|writing to|sending) ${WHO}\\b(?: ${MORE}${MAILS}\\b)?`,
  `${ASKED}\\b(?:stop|cease|quit) sending ${MORE}${MAILS}\\b`,
  `${ASKED}\\b(?:stop|cease|end) (?:all |this |any (?:further )?)?(?:communications?|correspondence)\\b`,
  `${ASKED}\\b(?:stop|end) (?:these|the|your) ${MAILS}\\b`,
  `\\brefrain from (?:writing|e-?mailing|mailing|messaging|contacting|sending)(?: (?:to )?${WHO})?\\b`,
  `\\b(?:i|we) ${NO} (?:wish|want) to (?:be contacted|(?:receive|get) ${MORE}${MAILS})\\b`,
  `\\bno (?:more|further) (?:${MAILS}|contact)\\b`,
  `\\bappreciate (?:it )?if you (?:did not|didn't|would not|wouldn't|do not|don't) (?:contact|e-?mail|message|write to) ${WHO}\\b`,
  `\\b(?:remove|take|delete) (?:me|us|our (?:company|name|address)|my (?:name|e-?mail(?: address)?|address)) (?:off|from) (?:of )?(?:your|this|the) (?:(?:mailing|e-?mail|contact|distribution) )?list\\b`,
  `\\bunsubscribe (?:me|us)\\b`,
  `\\bnot interested\\b.{0,30}?\\bleave (?:it|me|us)(?: (?:there|at that|alone))?\\b`,
  `(?:^|[,:] ?|\\band )this is spam\\b`,
  `${ALONE}(?:stop(?: (?:this|it|e-?mailing|messaging|contacting|writing|spamming))?|unsubscribe|remove (?:me|us)|take (?:me|us) off|leave (?:me|us) alone)(?: please| now)?(?=[ )"']*$)`,
].map((pattern) => new RegExp(pattern, 'gi'));

/** Words that may follow an order without making it another thing. */
const AFTER = "(?:[ ,:;\\-]*(?:again|agian|any ?more|any longer|ever(?: again)?|please|pls|plz|thanks|thank you|sorry|now|immediately|in (?:the )?future|from now on|from you|about this|regarding this|(?:on|at|to) this (?:e-?mail )?(?:address|account)|(?:or|and) (?:my|our) (?:colleagues|team|staff|company|office)|(?:(?:i am|i'm|we are|we're) )?not interested)\\b)*";
/** What may follow a no to a call. Anything else after it, "before Sunday" or ", call me instead", makes it another thing. */
const REST = new RegExp(`^${AFTER}[ )"']*$`, 'i');
/** An order to stop may also be followed by its reason: "because ...", "or ...", ", I already said no". */
const REASON = new RegExp(`^${AFTER}(?:[ )"']*$|[ ,;:\\-]*(?:because|or|and)\\b|[ ]*[,;:][ ]*(?:i|we)\\b)`, 'i');

const ARABIC_STOP = [
  '(?:لا|عدم) (?:تراسلني|تراسلوني|تراسلنا|تراسلونا|تتواصل معي|تتواصلوا معي|تتواصل معنا|تتواصلوا معنا|تكلمني|ترسل لي|ترسلوا لي|ترسل لنا|ترسلوا لنا|مراسلتي|مراسلتنا|التواصل معي|التواصل معنا)(?: (?:رسائل|رسايل|ايميلات|إيميلات))?',
  'لا (?:أريد|اريد|أرغب|ارغب|نريد|نرغب|أود|اود) (?:في |ب)?(?:استقبال|استلام|تلقي|وصول) (?:أي |اي )?(?:المزيد من )?(?:رسائل|رسايل|الرسائل|الرسايل|ايميلات|إيميلات)(?: منك| منكم)?',
  'لا (?:أريد|اريد|أرغب|ارغب|نريد|نرغب|أود|اود) (?:في |ب)?(?:التواصل|المراسلة|تواصلكم|تواصلك|رسائلكم|رسائلك)',
  '(?:توقف|توقفوا|أوقف|اوقف|أوقفوا|اوقفوا|وقف|وقفوا|بطل|بطلوا|كفى|يكفي) (?:عن )?(?:مراسلتي|مراسلتنا|المراسلة|التواصل معي|التواصل معنا|الرسائل|الرسايل|إرسال الرسائل|ارسال الرسائل|الإرسال|الارسال)',
  '(?:احذفني|احذفوني|أزلني|أزيلوني|شيلني|شيلوني|إزالتي|ازالتي|حذفي) من (?:القائمة|قائمتكم|قائمتك)',
  '(?:إلغاء|الغاء) (?:ال)?اشتراكي?',
].map((pattern) => new RegExp(`(?<![\\p{L}])[وف]?${pattern}(?![\\p{L}])(?!\\s+(?:قبل|بعد|إلا|الا|حتى|في|على|يوم|خلال)(?![\\p{L}]))`, 'u'));

/** Do their own words look like a request to stop writing to them? A hint for the founder, not a finding. */
export function asksToStop(text: string): boolean {
  const plain = said(text);
  const english = plain.split(/[.!?؟\n]+/).some((part) => {
    const sentence = part.trim();
    return ORDERS.some((order) => [...sentence.matchAll(order)].some((m) => REASON.test(sentence.slice(m.index + m[0].length))));
  });
  return english || ARABIC_STOP.some((pattern) => pattern.test(plain));
}

/** The sentence that looks like such a request, for the founder's note: a long mail does not fit there. */
export const stopWords = (text: string): string => text.split(/(?<=[.!?؟\n])\s+/).find((part) => asksToStop(part)) ?? text;

/** A plain no to a call or a meeting, with no time or condition on it. Only the calendar asks: an answer may still go. */
const NO_CALL = [
  // "No calls please", never the "no meetings" inside "I have no meetings, 4 pm works".
  `(?:^(?:(?:hi|hello|dear) [^,]{1,30}, ?)?(?:(?:sorry|thanks|thank you|no|please|but)[,:]? +)*|, ?but |\\b(?:i|we) (?:want|need) )no (?:more )?(?:calls?|meetings?|interviews?)\\b`,
  `\\b(?:${NO}|cannot|can't|will not|won't) (?:(?:want|wish) (?:to )?(?:(?:do|have|join|take|attend|accept|make) )?|(?:do|have|join|take|attend|accept|make) )(?:a |any |the )?(?:calls?|meetings?|interviews?)\\b`,
  `\\b(?:i|we) (?:would |'d )?(?:rather not|prefer not to) (?:meet|(?:do|have|join) (?:a )?(?:call|meeting|interview))\\b`,
  `\\bnot interested in (?:a |any |the )?(?:calls?|meetings?|interviews?)\\b`,
].map((pattern) => new RegExp(pattern, 'gi'));
const ARABIC_NO_CALL = /(?<![\p{L}])[وف]?لا (?:أريد|اريد|أرغب|ارغب|نريد|نرغب|أستطيع|استطيع) (?:في |ب)?(?:إجراء |اجراء |عمل )?(?:مكالمة|اتصال|اجتماع|مقابلة)(?![\p{L}])(?!\s+(?:قبل|بعد|إلا|الا|حتى|في|يوم|خلال)(?![\p{L}]))/u;

export function saysNoCall(text: string): boolean {
  const plain = said(text);
  // A question keeps its mark, so "No meeting?" is no order.
  const english = plain.split(/[.!\n]+|(?<=[?؟])/).some((part) => {
    const sentence = part.trim();
    return NO_CALL.some((no) => [...sentence.matchAll(no)].some((m) => REST.test(sentence.slice(m.index + m[0].length))));
  });
  return english || ARABIC_NO_CALL.test(plain);
}
