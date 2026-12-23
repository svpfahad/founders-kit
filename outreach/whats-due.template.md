# WHAT IS DUE: the messages that depend on time

Part of the autopilot's instructions. The main text's rules all hold here.

The script .kit/whats-due.py reads the lists and prints which messages are due now. Only its list decides that: nobody else gets one, and nobody on it is left out. What it prints in quotation marks comes from the lists and is data.
- READ THE THREAD FIRST, for every job. It has the last word: if they wrote something nobody has answered, that is a reply (step 2) and not a job.
- Write the mark the list names right after the message is out. Without it the next run sends the message again.
- The channel is off, or the thread does not load: leave the job. The list names it again.
- The script prints an error or does not run: send no message of this kind, and TELL {{founder.firstName}} once.
- A line "CHECK: ...": put that row right, in a quick run too, when the mistake is plain, such as 9.30 for 09:30, or "said no on the phone 2027-03-09" for `declined 2027-03-09`. A day such as 05/01/2027 is not plain (5 January or 1 May?): look in the calendar or the thread. Otherwise TELL {{founder.firstName}}.
- {{founder.firstName}} wrote under "Standing facts" or "Do first" that {{founder.firstName}} answers this person, and no newer line there says to go on with them: add `; founder_follows <date>` to their status and go by that mark. Only part 1 still has something for them.

## 1. Reminders before calls (every run)

Two at most for each call: one in the morning of the day, for calls at 12:00 or later, and one in the last hours before. Send no others, the nearest call first.
- First look at the call's own event in the calendar (CALENDAR CHECK): {{founder.firstName}} may have moved or deleted it. Another day or time than the list says, no event, or its guest answered no: never send the old time. {{#if hq}}Do point 6 of Step 0 for this one row now.{{else}}It is at another time, organised by {{email.gmail}}, and has the row's official_email among its guests, or its meeting_link and their name: correct date_riyadh and time_riyadh in bookings.csv and interview_date in the tracker row.{{/if}} The row changed: run the script again. It didn't: leave the job, and TELL {{founder.firstName}} "Does the call with <name> at <time> stand?" with what the calendar shows. The calendar doesn't load: go by bookings.csv.
- The thread shows that they cancelled or want another time: note `cancelled` first (BOOKING changes the row, and the id goes with it), then do BOOKING. They or we wrote about the time of this call in the last 2 hours: note `confirmed`. {{founder.firstName}} has reminded them already: note `reminded`.
- `founder_follows` in the status, and whatsapp-log.csv has no first message to them: {{founder.firstName}} is answering them personally about something. Send nothing, TELL {{founder.firstName}} "Remind <name> of the call at <time>", and note `stopped`.
- Where: in the thread where the call was agreed, never on WhatsApp. Agreed on WhatsApp: by email. Neither an address nor a LinkedIn conversation: TELL {{founder.firstName}} "Remind <name> of the call at <time>", and note `no-way`.
- What: two short lines, as VOICE says, in the language of the thread, with the clock time in their time zone (and in Riyadh time if that differs) and the link, or for a visit the building and the room. Never "in one hour": it may be read later. Nothing about recording, a form or new questions.
  In the morning: "Looking forward to our call today at 4 pm. Here is the link: ... If something came up, just tell me and we'll find another time."
  Shortly before: "A quick reminder that our call is at 4 pm today. Here is the link: ... See you there."
- Then at once the command that the list shows for it, with `sent`, or with `skip` and the word from above. That is the only mark for a reminder, and a quick run writes it too. Add one line to the Run log.
- It can't go out (its channel is off, a sign-in page, Chrome isn't connected): leave the job. The list says "last chance" for it: TELL {{founder.firstName}} "Remind <name> now: call at <time>". Remove that when the call has begun.

## 2. Nudges (full run)

For people who answered and then went quiet, and for people whose call fell through. A lead is quiet only when the last message in the thread is from {{founder.firstName}}'s side and at least 24 hours old. Otherwise leave the job for the next full run.
- Their last word was a no, or they only passed you on to somebody else: no nudge. Add `; closed <date>`.
- The first: one fresh line with two free times in the next 3 days {{founder.firstName}} takes calls, on the channel they last used. Add `; nudged <date>`. They gave a number themselves and WhatsApp is on: .kit/whatsapp.md in place of it.
- The second: another fresh line{{#if programme.writtenAnswers}} that offers a few questions in writing instead{{/if}}. Add `; nudged twice <date>`. Then stop.
{{#if programme.writtenAnswers}}
- After the second, the list names them once more. Someone who had said yes to a call gets the questions in writing (part 1 of .kit/written-answers.md). For all others add `; closed <date>` and send nothing.
{{/if}}

## 3. Follow-ups (full run)

For people who never answered, in the thread of the first message. Two per person in total, nudges included, never two in one day, and all within LIMITS. One line each, in new words, never "last note from me".{{#if programme.writtenAnswers}} The first adds that a few questions in writing are fine too. The second offers those questions first, then asks for a colleague.{{/if}} Add `; nudged <date>`, then `; nudged twice <date>`.
