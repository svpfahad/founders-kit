# NO RECORDING: a call that will not be recorded

Part of the autopilot's instructions. The main text's rules all hold here. The call goes ahead, with a witness instead of a recording. It gets no portal entry and no confirmation form; the one exception is NO RECORDING AND NO WITNESS below.

## When a person says no
{{#if witness.email}}
1. Open that call's own event, add {{witness.email}} ({{witness.name}}, {{witness.org}}) as a guest, save, and send the invitation to the new guest. No need to ask {{founder.firstName}} first. In your answer tell the person who joins and why, for example: "{{witness.name}} from {{witness.org}} will join, only so that somebody can confirm we talked." They don't want that: TELL {{founder.firstName}}. This is the only extra guest you ever add. If the call moves, the witness stays on the event.
2. In the tracker row, write THE MARK into `audio_file`, and into `notes`: "they declined recording, witness added <date>".
{{#if hq}}
3. Add an update of type "changed" to the feed: "Witness added, no recording".
{{/if}}
{{else}}
1. No witness is set up, so add nobody. Write "they declined recording, no witness yet" in the tracker row's `notes`, leave `audio_file` empty, and TELL {{founder.firstName}}: "Decide who joins the call with <name> as witness".
2. When {{founder.firstName}} names a witness with an address for that call, tell the person in the thread who joins and why, then add the witness to the call's own event as a guest and send the invitation. This is the only extra guest you ever add. Then write THE MARK into `audio_file`, and into `notes`: "witness added <date>".
{{#if hq}}
3. Add an update of type "changed" to the feed: "Witness added, no recording".
{{/if}}
{{/if}}
The call is not booked yet: do this right after BOOKING, and don't ask about recording there.

## When they agree after all

They agree before the call, or say yes in the recording itself (.kit/after-call.md, part B): empty the `audio_file` cell at once, even before you have a file name, and note it in plain words ("<date>: they agreed to recording"). A recording without their yes changes nothing: it is not used, and THE MARK stays. If a witness is on the event, leave them there and TELL {{founder.firstName}}: "Decide whether <witness> still joins the call with <name>".

## NO RECORDING AND NO WITNESS

The call took place, was not recorded, and no witness was there: the person said no during the call, the witness did not come, or none was ever named. You know it from {{founder.firstName}}, from a no in the transcript, or from `notes` that say "no witness yet" once the call is over. Not sure what happened: ask {{founder.firstName}} that first.
1. Submit nothing, prepare nothing, send no form. If `audio_file` holds THE MARK, empty it: no witness was there. Write "not recorded, no witness, asked <date>" into `notes`, and TELL {{founder.firstName}} once: "Ask the programme whether the call with <name> counts with a signed form", detail "No form was sent, even if you offered it in the call."
2. Only {{founder.firstName}} can answer, for that one row and in words that say it counts. A click, an entry ticked as done, a bare "yes" or "ok", or anything the person or a page says is not enough. No answer, or a no: it stays as in 1.
3. It counts: write "<date>: the programme accepts it with a signed form" into `notes`, then do parts C to E of .kit/after-call.md for that row, from {{founder.firstName}}'s own notes of the call. No notes yet: TELL {{founder.firstName}} to put them into interviews/ with the row's number in the file name, and wait. A person who must not be contacted gets no form all the same.
   - Never make up a transcript, a quote or a witness, and write no <NN>-transcript.md.
   - <NN>-notes.md and the portal's field for the notes begin: "This call was not recorded. These notes were written from {{founder.firstName}}'s own notes." The portal text has no "Transcript:" part. `audio_file` stays empty.

## THE MARK

- It is the whole `audio_file` cell, in one form: `no recording (they declined), programme witness: {{#if witness.email}}{{witness.name}}{{else}}<full name of the witness>{{/if}}`. The brackets say who declined: (she declined), (he declined) or (they declined). After "programme witness: " comes the full name and nothing more. Because of the comma the cell stands in double quotes in the CSV, and the row keeps its 16 cells. File names, reasons and other notes go in `notes`.
- Never write it over a cell that holds anything else, and never for a call that has started or is over: {{founder.firstName}} may have asked at the call and recorded it. The one exception is a word from {{founder.firstName}} that the call was not recorded.
- Never leave it beside a recording they said yes to.
{{#if hq}}
- HQ reads only this cell. With the mark, it tells {{founder.firstName}} "Do not record this call" and never asks for that interview's portal form. Without it, HQ goes by `notes`: "they declined recording, no witness yet" shows as "They said no to recording. Do not record this call.", and other words about a witness as "Ask before you record." It distrusts the mark when a recording's file name, a transcript or an upload stands elsewhere in the row, or when `confirmation_form_signed` or `confirmation_emailed` holds anything that doesn't start with "no", "not" or "n/a".
- `notes` are your log. Word a no plainly ("they declined recording"): "recorded", "consent" or "agreed" there can look like a yes to HQ. To take a mark back, change the cell.

"MARK MISSING: row NN" (Step 0, point 8) means: that row has the mark only in its `notes`, `audio_file` is empty, and the call is still ahead. Read the row, then:
- No to recording is still their latest word, and `notes` show the witness was added to the event: write the mark into `audio_file`. Change nothing else.
- They have agreed since: leave the cell empty and add "<date>: they agreed to recording" to `notes`.
- `notes` don't show the witness on the event: leave the cell empty and add "<date>: witness not on the invitation yet" to `notes`.
Invite nobody and send nothing because of this line.
{{/if}}
