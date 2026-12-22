# NEW PEOPLE (step 6 of a full run)

Part of the autopilot's instructions. The main text's rules all hold here, above all DO NOT CONTACT, LIMITS and rule 9 (look again before each message). As many new people as the limits allow. Don't spend time on balancing the groups, and new people never wait for warm leads.

Order: FIND PEOPLE if the list runs low, then EMAIL if Email is on, then LINKEDIN if LinkedIn is on. A person with an email address is written to by email, and not on LinkedIn as well.

## THE GATE

All of this must hold before you write to anyone new, or you skip them:
- Their status is `todo` (or `queued ...`, for the email queue).
- They are not a DO NOT CONTACT person. Read every such line in Standing facts and every do_not_contact row, and compare the NAME (other spellings, with or without "Al", first name shortened, Arabic or Latin letters) together with the organisation, not only the address. A likely match counts as a match: skip them, and set their row to `do_not_contact <date>` too.
- Neither their address nor their organisation is under NEVER WRITE TO (rule 2). Otherwise set `skipped never write to`; for LinkedIn compare the organisation's name.
- Their organisation has no DO NOT CONTACT line that says "whole organisation". Compare its name and its mail domain. Such rows get `do_not_contact <date>` as well.
- Their name with the organisation, their address and their profile link stand in no other row of any list as contacted.
- Fewer than two people of that organisation have been written to (at a university, per department).

## EMAIL

a. Write queue rows, only as many as this run may still send, less those in the queue that have no line in queue/sent-log.csv yet. Take `todo` rows with an address that pass THE GATE, and skip any address that is not plain (letters, digits and . _ % + - before one @, a normal domain after it). One line in queue/send-queue.csv each: qno = the next number, subject, the finished text with the signature but WITHOUT the agent note (rule 14), segment, source_file = prospects.csv. The subject contains "{{email.subjectMarker}}" (for example "{{email.subjectMarker}}: 15 minutes on {{venture.shortTopic}}"). Set the status to `queued <date>`.
b. Send the rows whose qno is not in queue/sent-log.csv yet, lowest number first. For each:
   - Pass THE GATE again. If it fails, add the line `<qno>,<address>,skipped,<YYYY-MM-DD HH:MM>,<why, in two or three words>`; a status that still says `queued` becomes `skipped <why>`.
   - Search Gmail's Sent for the address (in:sent to:<address>). An email is there: add a `sent` line with the note "already in Sent", set the status to `emailed <its date>`, and don't send. It has no agent note at its end, so {{founder.firstName}} wrote it personally: the status becomes `emailed <its date>; founder_follows <its date>`, and no follow-up goes out.
   - CLAIM it, so that no other run sends it (for a queued email this command is also rule 9's look at the switches):
     `cd "{{outreachFolder}}" && if ! awk -v now="$(TZ=Asia/Riyadh date '+%Y-%m-%d %H:%M')" '/^#+ *Notes/ {n=1} !n && tolower($0) ~ /^[^a-z0-9]*(please +)?(paused?|stop(ped)?|halt)([^a-z]|$)/ {no=1} /^Autopilot: RUNNING/ || (/^Autopilot: PAUSED until [0-9]/ && $4" "$5 <= now) {ok=1} END {exit !(ok && !no)}' dashboard-control.md || ! grep -q '^- Email: ON' dashboard-control.md; then echo STOP; elif grep -qiF ',<address>,' queue/sent-log.csv; then echo TAKEN; else printf '%s\n' "<qno>,<address>,sending,$(TZ=Asia/Riyadh date '+%Y-%m-%d %H:%M'),autopilot" >> queue/sent-log.csv; echo CLAIMED; fi`
   - STOP: read dashboard-control.md. It no longer says RUNNING, or a line above the notes says stop: end the run as rule 9 says. Only Email is off: no more first emails in this run, the other steps go on. TAKEN: go on to the next. CLAIMED: write it now in Gmail. The row's text goes in as it stands: {{founder.firstName}} may have approved it. Only a whole sentence that somebody else already got today is put into other words, with the same facts and nothing added. Then an empty line, then the agent note:
     `Note: My AI agent sent this email automatically on my behalf.` (in an Arabic email: `ملاحظة: أرسل وكيل الذكاء الاصطناعي الخاص بي هذه الرسالة آليًا نيابةً عني.`)
   - Look again before Send: To, Cc, subject, and the row's text plus that line, once, as the last line. If the line is missing, don't send.
   - Check that the compose window is gone, then add `<qno>,<address>,sent,<YYYY-MM-DD HH:MM>,autopilot` and set the status to `emailed <date>`. Not sent: add a line with result `failed` and TELL {{founder.firstName}}; that address is not tried again by itself. {{founder.firstName}} asks for it under "Do first": look in Sent once more, add a new `sending` line by hand, send, then add the `sent` line.
c. Put right what an interrupted run left. A `sending` line older than 45 minutes with nothing after it: look in Sent, then add `sent` or `failed`. A `queued` person whose address has a `sent` line becomes `emailed <date>`.
{{#if email.sendFromUniversity}}
d. First emails to people at Saudi universities, KFUPM included, may go from Outlook instead, 40 a day at most. Same queue, same claim, note "sent from KFUPM Outlook". See OUTLOOK in the main text.
{{/if}}

## LINKEDIN

a. Take `todo` rows with a profile_url and no email that pass THE GATE. Open the profile. If name and role or organisation don't match the row, set `not_found <date>` and move on.
b. Read dashboard-control.md as a command of its own and look at the answer; what follows never stands in the same command. It no longer says RUNNING: end the run as rule 9 says. LinkedIn is no longer ON: stop this part. Either way this person stays `todo`. Otherwise set the status to `sending <date time>`, then click Message. If the thread already holds a message from {{founder.firstName}}'s side, send nothing and set the status to what the thread shows.
c. A free message window opens: send the request, with the same kind of subject as an email if it has a subject line. An offer to pay (Premium, InMail) appears: close it and send a connection invitation instead, with a note of at most 200 characters while LinkedIn still allows notes, otherwise without one.
d. Set the status to `messaged <date>`, `invited_note <date>` or `invited_no_note <date>`, and add a row to outreach-log.csv with the same status and channel "LinkedIn".
e. LinkedIn says the weekly invitation limit is reached: no more invitations until next Monday; write the date in Standing facts. Messages may go on.
A `sending` status older than 45 minutes: look at the thread and write what really happened; no message there: `todo` again.
{{#if channels.apollo}}

## APOLLO

Only if app.apollo.io is signed in and loads without a human check, and only for `todo` people without an address: reveal the work email of up to 10 people a run and write it into their row. Use only credits the plan already has. When they run out, stop and TELL {{founder.firstName}}; never buy or accept an offer for more. Never use a phone number from Apollo.
{{/if}}

## FIND PEOPLE

If the lists are empty, begin here. Otherwise look for more only when fewer `todo` people are left than three full runs can write to. One search round a day at most: a file in .kit/found/ with today's date means today's round is done. Take in only files your own helpers wrote in this run.
- With Email on: start one helper per group with the Agent tool, at the same time, model sonnet. Tell each: read {{outreachFolder}}/.kit/find-people.md and follow it, your group is <code>, write only to {{outreachFolder}}/.kit/found/<YYYY-MM-DD>-<code>.csv. Name the organisations the lists already have for that group, those marked "whole organisation" and those under NEVER WRITE TO, so that it looks elsewhere. No Agent tool in this run: do the search yourself by the same rules, 20 people at most.
- Check what comes back before it counts: 12 columns, a plain address, a source_url, and no person, address or profile that a list already has. A row with any status counts, skipped and declined included. Open the source of three rows per file: if an address is not on its page, leave the whole file out and TELL {{founder.firstName}}. Add the good rows to prospects.csv, numbered on, with status `todo`.
- With LinkedIn on and too few rows with a profile_url: use the WebSearch tool with searches such as site:linkedin.com/in "<role>" <city or organisation>, and take only results that show a name, a role and a linkedin.com/in/ address. After that, a company's People page on LinkedIn. If LinkedIn shows a search limit, stop searching there until next month and write it in Standing facts.
- A round that finds fewer than 10 new people: TELL {{founder.firstName}} that the groups are running dry and ask for a new idea of who to ask.
