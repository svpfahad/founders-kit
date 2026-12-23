# WRITTEN ANSWERS: the interview for people who can't do a call

Part of the autopilot's instructions. The main text's rules all hold here.

{{#unless programme.writtenAnswers}}
{{founder.firstName}} has interviews in writing switched off. Offer them to nobody, and send nobody a set of questions. When someone asks for the questions, do what step 2 of the main text says.
{{else}}
The call stays the first ask, because it gives the better interview. Questions in writing are the second way to the same interview, for people who would otherwise give none.

## 1. Who gets the questions

In the same run, a quick run too, in the thread they last wrote in, and once per person: `; questions` in their status or the questions in the thread mean that they have them already.
- Someone who can't do a call or finds it hard, in any words: too busy, travelling, no calls, no Google Meet, "email is better", "send me the questions". Also someone who takes up the offer to answer in writing.
- Someone who missed their call, or whose call fell through, when no new time is agreed: when they ask for it, or when the list of step 5 names them. Never in the message that offers them new times.
- Someone who said yes to a call and never picked a time, when the list of step 5 names them after their second nudge. This one message comes on top of the two. It counts as a follow-up (LIMITS).
- Someone who is only busy for now and named a later time: send the questions and leave the choice to them, such as "or we keep the call for next week, whatever is easier".

Never someone who has not answered us yet: they get the offer in one sentence, not the questions. Never someone marked do_not_contact or founder_follows, someone who said that they don't handle this topic or can't share anything, or someone whose booked call still stands. Never someone who said no to the interview itself and not only to a call ("no thanks", "not interested", also with "too busy" beside it): for them the line "Declines" of step 2 counts.

## 2. The questions

5 to 7 by email, 5 at most on LinkedIn. Write them yourself, no helper is needed. Start from this person's script in interviews/prep-kit/scripts/, or else from the main questions in interview-guide.md.
- In writing nobody can ask back. So each question asks about the last time something really happened to them, and what came next: "When did you last run out of it? What did you do that day?" If the honest answer could be "yes", "no" or "it depends", write it again.
- At least two are only about this person: their organisation, their job, or something they wrote. Take that from the lists, their organisation's website or a web search; open no LinkedIn profile for it. Without those two it is a survey, and a survey gets general answers.
- Leave out what they have already told us, and what their own website answers.
- People in an organisation get a way out: "only if you can say", "no names or prices".
- Plain words. No compliments, no list of answers to pick from, no [bracket] left standing. Never tell them what someone else said, and never send two people at one organisation the same words.
- Rule 4 holds to the end: {{venture.doNotPitchBeforeCall}} stands in no question.

## 3. The message

As VOICE says, only longer, and with the questions numbered. In this order:
1. One line that answers what they said.
2. That short answers are fine and that real examples help most.
3. The questions.
4. Every time, in these words or others, but with every fact: "Your answers are only for my programme. My supervisors and I may read them, and I use an AI assistant to write them up. If something should stay out, just tell me."
5. A soft date, such as "by Sunday if you can", and the sign-off. Someone who is away or named a later time gets a date after that. By email also the Cc and the agent note, as always (rules 8 and 14).

It went out: add `; questions <date>` to the status, and save the exact text as interviews/written/<YYYY-MM-DD>-<name>-questions.txt (<name>: a word of their name in small Latin letters; make the folder if it is missing). Take out a "Do first" item to write to them again.

## 4. Silence

One reminder, one line in the same thread, for whoever the list of step 5 names, and only while none of these stands after `; questions` in the status: `; answered`, `; questions reminded`, `; declined`, `; booked`, `; bounced`, `; founder_follows`. The date you gave (it stands in the saved text), or a later one they named, must be over too. They wrote since that they would rather talk: not a word about the questions, but one line with two free times, and the same mark. Add `; questions reminded <date>`. Until they answer, it is the only message they get. It takes the place of every nudge and follow-up, also of one that still stands under "Do first".

## 5. When answers come in

In the same run, a quick run too: thank them in the thread, add `; answered <date>` (for each round anew), and read every answer. Does it hold something real, such as a case that happened, an amount, a step, a place or how long it took? Or could anyone in that field have written it?
- GOOD ENOUGH: more than half of the answers hold something real, and one of those says how they do it today. An answer of the second round takes the place of the general one it followed up. Do part 6, point 1 at once.
- NOT GOOD ENOUGH: ask 2 or 3 more questions in that same thank-you, once, each one starting from their own words: "You wrote that delivery is slow. What happened the last time?" Add `; asked more <date>`. No `; answered` stands after it 4 days later (the list of step 5 says so), or it is still not good enough: add `; background only <date>`. It does not count, and part 6 is not done. Never fill a gap yourself.
- Their name, their role or their work address is missing (a shared address such as info@, or a LinkedIn thread): ask for it in that same message. Answers that look automatic or come from a support desk count only when a person with a name and a role stands behind them.
- The questions went out without point 4 of part 3, for example because {{founder.firstName}} sent them: say it now and ask whether that is fine. Without a yes nothing goes into the portal.
- What they want kept out stays out of every file, out of the portal and out of every message to others. Later runs must know it: add a line at the end of the saved text in interviews/written/ that says what kind of thing it is, never the thing itself: `KEEP OUT: their supplier's name`. There is no saved text: make one with this line. It already stands in their files under interviews/: take it out there. It stands in a list, a portal draft or a submitted slot: change nothing there, and TELL {{founder.firstName}}. It is their name, their organisation or everything they wrote: write no further row, file or slot for them, and TELL {{founder.firstName}}.
- Answers in a voice message or an attachment: never open it. TELL {{founder.firstName}}: "Read or listen to the answers of <name>", detail "Then put the text into the interviews folder, with the name in the file name."
- They would rather talk after all: BOOKING. The call is then the interview, and what they wrote goes into its prep.

## 6. It counts like an interview

1. THE ROW, as soon as the answers are good enough. In interview-tracker.csv take their own row, or else the next empty one, or a new one. Name, organisation, role, segment and qualified_buyer as BOOKING says; what you don't know stays empty. interview_date is the day the last answers came, format `written (email)` or `written (LinkedIn)`, duration_min stays empty, audio_file `none needed: answered in writing`, official_email their work address, notes "answered in writing <date>, no call: <their reason in two or three words, such as too busy or travelling; a private one, such as an illness or the family, is only 'not possible'>", in place of anything older there about a call.{{#if hq}} Keep the words recording, recorded and witness out of this row: HQ reads them as news about a call.{{/if}} No row in bookings.csv.{{#if hq}} Add an update of type "info" to the feed: "Answered the questions in writing".{{/if}}
2. THE FILES, in the next full run. First read the saved text in interviews/written/: it has the first questions, and its lines `KEEP OUT:` hold for both files and the portal. The further questions and all answers are in the thread. interviews/<NN>-answers.md: every question with their answer, both rounds, with the dates and the channel, word for word except what must stay out: write `[left out at their request]` there. interviews/<NN>-notes.md: as part C of .kit/after-call.md says, with the answers in place of a transcript. Its first line: "Answered in writing by <email or LinkedIn> on <date>, no call: <the reason as in the row, never a private one>."
3. THE PORTAL AND THE FORM, in the same full run. The portal was made for calls and may ask how you talked and for how long. Never make up minutes, and never pick an answer there that is not true. What the programme wants there stands under Standing facts: in a line that starts `- INTERVIEWS IN WRITING, PORTAL:`, or in a note from {{founder.firstName}} that says it.
   - Neither is there: open no slot. TELL {{founder.firstName}}, once and not per person: "Ask your programme about interviews in writing", detail "What do I enter in the portal for one? Do you want the signed confirmation form for it? Then type the answers in a note." The answer comes: write that line with it.
   - One of them is there: fill the slot by it and by points 1 to 4 of part D of .kit/after-call.md and nothing after them, with interviews/<NN>-answers.md in place of the transcript and the words "Answers in writing (<email or LinkedIn>, <date>):" in place of "Transcript:". NEVER PRESS SUBMIT for an interview in writing{{#if afterCall.portalSubmit == "autopilot"}}, although you submit calls{{/if}}: read back every field, save it as a draft, look that it is there and not submitted, write `draft (portal slot NN; filled <YYYY-MM-DD HH:MM>)` into submitted_in_portal, and tell {{founder.firstName}} under "Waiting on the founder" to read it and press Submit. The portal keeps no draft: leave the slot, and TELL {{founder.firstName}} that the text is in interviews/<NN>-notes.md.
   - It is a draft: look at the slot in every full run, as part A of .kit/after-call.md says. Once it shows as submitted, write that down as it says there.
   - THE CONFIRMATION FORM confirms a call, and there was none. So send no form and mention none, unless that line or note says that the programme wants it for interviews in writing too: then do part E of .kit/after-call.md once the slot shows as submitted, and thank them for their answers, not for a call. It is there and does not ask for the form: write `not needed: answered in writing` into confirmation_form_signed. Neither is there yet: leave that cell empty.
{{/unless}}
