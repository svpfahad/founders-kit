# NO-SHOW: the person did not come to the call

Part of the autopilot's instructions. The main text's rules all hold here.

{{founder.firstName}} says that the person in one row of interview-tracker.csv did not come to their call{{#if hq}}: with a click on "Didn't come" in HQ (Step 0, point 3), or in a note{{else}}, in a line under "Do first" or "Standing facts"{{/if}}. That says one thing: {{founder.firstName}} was there and the person was not, online or at a visit. So the files say that this call did not happen, and the person gets new times. Only {{founder.firstName}} can say it: never conclude it yourself, not from a missing recording and not from a message. {{founder.firstName}} says that they came after all: only part 8 counts.

## 1. Check the row

An item "No-show row NN" for this call stands under "Do first" already: leave out parts 1 and 2 and go by LATER RUNS in part 7, because `interview_date` can be empty by then. There is no such item, but `notes` say already that this very call, with its day and time, did not happen: it is logged, so do nothing more for it. Either way a note about it is done (`[x]`){{#if hq}}, and the id of a new click on it goes into applied{{/if}}.

Otherwise all of this must hold:
- Exactly one row has that number{{#if hq}} and, after a click, that `interview_date`{{/if}}, or that name, and its call has begun.
- Nothing in the row shows that the call took place: `submitted_in_portal` and `confirmation_emailed` are empty or start with "no", and no recording or transcript of it is named. A yes or a no to recording is not one.
- bookings.csv has no call with this person that is still ahead. With one, a new time is agreed already. Their last call there is later than the day in the row: it was moved, and that last call is the one {{founder.firstName}} means. For every row look at the call's own event in the calendar too (CALENDAR CHECK): {{founder.firstName}} may have moved it only there. It is still ahead: a new time is agreed already. It has begun: put its day and time into date_riyadh and time_riyadh first.

If not, change nothing for the row{{#if hq}}. After a click put its id in failed (Step 0, point 4), and add an update of type "problem" to the feed that says why. After a note{{else}}, and{{/if}} TELL {{founder.firstName}} why.

## 2. Take it on

{{#if hq}}After a click read dashboard-control.md once more, right before point 4 of Step 0. Its line is gone: {{founder.firstName}} took it back, or another run has it. So leave its id out of point 4 and do nothing for it. It is still there: put its id in applied. Right after point 4{{else}}Right away{{/if}} add one item under "Do first" in autopilot-state.md: `No-show row NN (<the name in the row>, <day and time of the call>), clicked <time of the click or note>: working since <time now>`. After a note, the note's own line is done now (`[x]`). Then do the parts below, in a quick run too, after the reminders before calls and before everything else. Several at once: the call that began last comes first, because that person may still be trying to get in. While the item stands, AFTER EACH CALL leaves that row alone.

## 3. The files first

Do this before you look at any message, so that nothing below undoes it.{{#if hq}} Right before, read dashboard-control.md once more. That the click is gone from it says nothing now: HQ takes out what you confirmed. But if the row stands under "## Calls the founder says are over", {{founder.firstName}} has corrected the click: write nothing, send nothing, and delete the item.{{/if}}
- bookings.csv, the row of that call, if it has one: leave the date and the time, and put this sentence in front of `notes`, in exactly this form{{#if hq}} because HQ reads it{{/if}}: `The call did not happen: <name> did not join on Tue 9 Mar 11:00 Riyadh ({{founder.firstName}}, 9 Mar 2027).` The day and time are the call's own.
- interview-tracker.csv, the row: empty `interview_date` and put the same sentence in front of `notes`. No other cell. Do `notes` say "not recorded, no witness, asked <date>" about this call, take those words out, and the question about it that waits for {{founder.firstName}}.
- Their status: add `; missed <date>`, unless it is `do_not_contact`.

## 4. Did they write?

Look whether they wrote about this call: the thread where it was agreed, LinkedIn, Gmail and its Spam{{#if email.sendFromUniversity}}, Outlook and its Junk Email{{/if}}. They were late, could not get in or want another time: answer that (step 2, BOOKING), note the times you offer as part 5 says at its end, send nothing on top of it, and go on with part 6. They write that they were there: TELL {{founder.firstName}} that too, first of all, because the two may still meet now. What part 3 wrote stays until {{founder.firstName}} says otherwise (part 8).

## 5. New times

- No message for someone who must not be contacted (rule 2, or their `notes` say so).
- `founder_follows` in their status, in prospects.csv or whatsapp-log.csv, or no thread with them that you may write in, such as a call {{founder.firstName}} agreed in person: TELL {{founder.firstName}} "Offer <name> a new time: they missed the call", and send nothing.
- Our side has offered them new times since the call began, in any of those threads: send nothing, and note those times as below if nobody has. Nothing else from our side holds this message back, such as the reminder before the call, or "are you joining?" after it began: that our side wrote last (rule 9) doesn't count here.
- Everyone else gets one message, in the thread where the call was agreed. Do the CALENDAR CHECK first. If it shows a later call with them, a new time is agreed: send nothing. Then two or three short sentences, as VOICE says, in the language of the thread: we missed each other (today, or on that day), no problem if something came up, and three free times by the rules of BOOKING, or any time they name. No blame, no question why, and nothing about recording, a form or a witness.{{#if programme.writtenAnswers}} Nothing about questions in writing either, unless they asked: those come when the list of step 5 names this person.{{/if}} Right before you send, read the thread and the item again, and stop if our side has offered times there meanwhile.

When it is out, put `New times sent by email 9 Mar 11:52: Wed 10 Mar 10:00, Thu 11 Mar 10:00, Sun 14 Mar 11:30 Riyadh.` (or "by LinkedIn") right behind the sentence of part 3 in both `notes`.

## 6. In every case

With a message or without: one line in the Run log, never marked "(full run)"{{#if hq}}, and an update of type "changed" in the feed, such as "Did not join the 11:00 call, new times sent"{{/if}}. Then delete the item.

## 7. The message can't go out now

Its channel is off, Chrome isn't connected, or the calendar doesn't load. Parts 3 and 6 all the same, but keep the item and change "working since ..." in it to "waiting: <reason>".
- LATER RUNS, quick or full, go by the item. It says "working since" less than 45 minutes ago: another run has it, leave it alone. Otherwise set it to "working since" now, read the thread, and do only what is still missing.
- Nothing is missing any more once bookings.csv has a later call with them: delete the item.
- Two days after the click or note: delete the item, add `; founder_follows <date>` to the status, and TELL {{founder.firstName}} "Offer <name> a new time: they missed the call".

## 8. A new time, or a correction

- A new time is agreed, now or later: BOOKING moves the same calendar event, which stays where it is until then, and writes the new day and time into the same two rows, with the new booking in front of `notes`. The sentence "The call did not happen" counts only for the day and time it names, so the call at the new time is a call like any other.
- {{founder.firstName}} says that the person came after all: take that sentence and the new times out of both `notes`, put the date back into `interview_date`, take `; missed <date>` out of the status, and delete the item. The new times went out already: TELL {{founder.firstName}} "Write to <name>: the new times were sent by mistake". From then on it is a held call like any other.
{{#if hq}}
- HQ takes the line of a click back when {{founder.firstName}} presses Undo or the row changes. So take a click on only in the run that finds its line there.
{{/if}}
